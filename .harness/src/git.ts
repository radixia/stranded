import { mkdirSync, mkdtempSync, realpathSync, rmdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, join } from 'node:path'
import { run, environment } from './process.js'

const job = (cwd: string, args: string[]) => ({
  cwd,
  env: { ...environment(), GIT_TERMINAL_PROMPT: '0' },
  // Hooks can live in the checkout an agent writes to, and Git runs outside the sandbox.
  argv: ['git', '-c', 'core.hooksPath=/dev/null', ...args],
})
export const git = (cwd: string, ...args: string[]) => run(job(cwd, args))
// Exact output, for paths and file contents where whitespace matters.
export const gitRaw = (cwd: string, ...args: string[]) => run(job(cwd, args), undefined, false)
export const head = (cwd: string) => git(cwd, 'rev-parse', '--verify', 'HEAD')
export async function clean(cwd: string, expected: string) {
  if ((await head(cwd)) !== expected || (await git(cwd, 'status', '--porcelain', '--untracked-files=all')))
    throw Error('Checkout changed since snapshot: ' + cwd)
}

export async function baseline(repo: string, branch: string) {
  if (realpathSync(await git(repo, 'rev-parse', '--show-toplevel')) !== realpathSync(repo))
    throw Error('Specify the repository root')
  if ((await git(repo, 'symbolic-ref', '--short', 'HEAD')) !== branch)
    throw Error('Expected branch ' + branch)
  const sha = await head(repo).catch(() => {
    throw Error('Target needs an initial commit. Use --repo PATH to select a committed repository.')
  })
  await clean(repo, sha)
  return sha
}

// Every run starts with brand new detached worktrees. Never reset, rebase or
// remove a user's branch or an existing directory.
export class Worktrees {
  private readonly paths: string[] = []
  readonly id: string
  readonly root: string
  constructor(readonly repo: string) {
    const parent = join(homedir(), '.codex', 'worktrees')
    mkdirSync(parent, { recursive: true })
    this.root = mkdtempSync(join(parent, 'stranded-'))
    this.id = basename(this.root)
  }
  async add(role: string, sha: string) {
    const parent = join(this.root, role)
    mkdirSync(parent)
    const path = join(parent, basename(this.repo))
    await git(this.repo, 'worktree', 'add', '--detach', path, sha)
    this.paths.push(path)
    return realpathSync(path)
  }
  async close() {
    for (const path of this.paths) {
      try {
        await git(this.repo, 'worktree', 'remove', '--force', path)
        rmdirSync(join(path, '..'))
      } catch {
        console.warn('Check temporary worktree:', path)
      }
    }
    try {
      rmdirSync(this.root)
    } catch {
      console.warn('Temporary directory retained:', this.root)
    }
  }
}

export async function snapshot(cwd: string, label: string) {
  await git(cwd, 'add', '--all')
  const changed = await git(cwd, 'diff', '--cached', '--name-only')
  if (changed) {
    if (/(^|\/)\.env(?:$|\.(?!example$))/m.test(changed))
      throw Error('Refusing to commit an environment file')
    await git(cwd, 'commit', '-m', label)
  }
  const sha = await head(cwd)
  await clean(cwd, sha)
  return sha
}

export async function promote(repo: string, branch: string, base: string, candidate: string) {
  if ((await baseline(repo, branch)) !== base) throw Error('Base moved during QA. Run again.')
  await git(repo, 'merge-base', '--is-ancestor', base, candidate)
  await git(repo, 'merge', '--ff-only', '--no-overwrite-ignore', candidate)
  if ((await head(repo)) !== candidate) throw Error('Unexpected HEAD after fast-forward')
}
