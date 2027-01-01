import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmdirSync, statSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { run, environment } from './process.js'

// Hooks and the file monitor can be scripts from the checkout. The controller runs Git outside the
// sandbox, so it must never start them. A recorded conflict resolution must not hide a new conflict.
const safe = ['core.hooksPath=/dev/null', 'core.fsmonitor=false', 'rerere.enabled=false']
const command = (cwd: string, args: string[]) => ({
  cwd,
  // A status check must not take the index lock while another run updates the same checkout.
  env: { ...environment(), GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' },
  argv: ['git', ...safe.flatMap((setting) => ['-c', setting]), ...args],
})
export const git = (cwd: string, ...args: string[]) => run(command(cwd, args))
// Exact output, for paths and file contents where whitespace matters.
export const gitRaw = (cwd: string, ...args: string[]) => run(command(cwd, args), undefined, undefined, { trim: false })
export const head = (cwd: string) => git(cwd, 'rev-parse', '--verify', 'HEAD')
export const contains = async (cwd: string, commit: string, ancestor: string) =>
  (await git(cwd, 'rev-list', '--count', ancestor, '^' + commit)) === '0'

async function unchanged(cwd: string, expected: string) {
  if ((await head(cwd)) !== expected || (await git(cwd, 'status', '--porcelain', '--untracked-files=all')))
    throw Error('Checkout changed since snapshot: ' + cwd)
}

// A repository inside the checkout has its own Git config. git add and git status would run the
// commands named there, outside the sandbox. Look for one without entering it.
export async function flat(cwd: string) {
  const list = async (...args: string[]) =>
    (await run(command(cwd, ['ls-files', '-z', ...args]), undefined, 512 * 1024 * 1024)).split('\0')
  const nested = (await list('--others', '--exclude-standard')).filter((path) => path.endsWith('/'))
  for (const entry of await list('--stage')) {
    const path = entry.slice(entry.indexOf('\t') + 1)
    if (entry.startsWith('160000 ') && existsSync(join(cwd, path, '.git'))) nested.push(path)
  }
  if (nested.length) throw Error('Refusing a Git repository inside the checkout: ' + nested.join(', '))
}

// For checkouts that agents and checks have written to.
export async function clean(cwd: string, expected: string) {
  await flat(cwd)
  await unchanged(cwd, expected)
}

// Filter and merge drivers come from the owner's Git config, which agents cannot write. One that runs
// a file from the checkout would still run an agent's version of it outside the sandbox.
async function trustedDrivers(repo: string) {
  for (const entry of (await git(repo, 'config', '--null', '--list')).split('\0')) {
    const [, name, value] =
      entry.match(/^(filter\..*\.(?:clean|smudge|process)|merge\..*\.driver)\n(.*)$/s) ?? []
    const file = value
      ?.split(/[\s'"=;|&<>()]+/)
      .find((word) => /[./]/.test(word) && statSync(join(repo, word), { throwIfNoEntry: false })?.isFile())
    if (file) throw Error('Git setting ' + name + ' runs ' + file + ' from the checkout. Move it outside.')
  }
}

export async function baseline(repo: string, branch: string) {
  if (realpathSync(await git(repo, 'rev-parse', '--show-toplevel')) !== realpathSync(repo))
    throw Error('Specify the repository root')
  if ((await git(repo, 'symbolic-ref', '--short', 'HEAD')) !== branch)
    throw Error('Expected branch ' + branch)
  const sha = await head(repo).catch(() => {
    throw Error('Target needs an initial commit. Use --repo PATH to select a committed repository.')
  })
  await trustedDrivers(repo)
  await unchanged(repo, sha)
  return sha
}

// The SQLite in Node 22 works but prints an "experimental" warning, which would alarm users on every run.
function sqlite() {
  const { emitWarning } = process
  process.emitWarning = () => {}
  try {
    return process.getBuiltinModule('node:sqlite')
  } finally {
    process.emitWarning = emitWarning
  }
}

// Take a lock file now or return nothing. The operating system releases it when the process ends.
export function hold(path: string) {
  const db = new (sqlite().DatabaseSync)(path)
  try {
    db.exec('BEGIN IMMEDIATE')
    return () => db.close()
  } catch (error) {
    db.close()
    const busy = 5
    if (((error as { errcode?: number }).errcode ?? 0) % 256 !== busy) throw error
  }
}

// Let one process at a time run an action on a repository. SQLite asks the operating system for the
// lock, which ends with its holder: nothing goes stale, and waiters never have to break a lock.
// Never delete the lock file. A holder would keep the old file while the next process locks a new one.
// When nesting, take 'land' first, then 'checkout' or 'worktrees'.
export async function locked<T>(
  repo: string,
  name: string,
  action: () => Promise<T>,
  patience = 6 * 3_600_000,
): Promise<T> {
  if (!/^[a-z0-9-]+$/i.test(name)) throw Error('Invalid lock name: ' + name)
  const folder = join(resolve(repo, await git(repo, 'rev-parse', '--git-common-dir')), 'stranded')
  mkdirSync(folder, { recursive: true })
  const path = join(folder, name + '.lock')
  const started = Date.now()
  let release = hold(path)
  for (let announced = false; !release; release = hold(path)) {
    const waited = Date.now() - started
    if (waited > patience)
      throw Error('Another run still holds ' + path + ' after ' + Math.round(waited / 1000) + ' seconds')
    if (waited > 5000 && !announced) {
      console.log('Waiting for another run:', name)
      announced = true
    }
    await sleep(50 + Math.random() * 150)
  }
  try {
    return await action()
  } finally {
    release()
  }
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
    // Git can fail when two processes register worktrees at once. Only that part takes turns.
    await locked(this.repo, 'worktrees', () =>
      git(this.repo, 'worktree', 'add', '--detach', '--no-checkout', path, sha),
    )
    this.paths.push(path)
    await git(path, 'reset', '--hard', '--quiet')
    return realpathSync(path)
  }
  async close() {
    for (const path of this.paths) {
      try {
        await rm(path, { recursive: true, force: true })
        await locked(this.repo, 'worktrees', () => git(this.repo, 'worktree', 'remove', '--force', path))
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
  await flat(cwd)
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

// Create a branch, or move it from the commit it is known to point at.
export const point = (repo: string, branch: string, commit: string, previous = '') =>
  git(repo, 'update-ref', 'refs/heads/' + branch, commit, previous)

// Merge a commit into a detached checkout. Paths in `take` always end up as they are in that commit,
// even where Git could blend both versions. Any other conflict stops the merge and is reported.
export async function combine(cwd: string, commit: string, message: string, take: string[] = []) {
  const error = await git(cwd, 'merge', '--no-ff', '--no-commit', commit).then(
    () => undefined,
    (reason: Error) => reason,
  )
  const unmerged = (await git(cwd, 'diff', '--cached', '--name-only', '--diff-filter=U')).split('\n')
  const conflicts = unmerged.filter((path) => path && !take.includes(path))
  if (conflicts.length) throw Error('Conflict in ' + conflicts.join(', '))
  if (error && !unmerged[0]) throw error
  if (take.length) await git(cwd, 'checkout', commit, '--', ...take)
  await git(cwd, 'commit', '-m', message)
  return head(cwd)
}

export async function promote(repo: string, branch: string, base: string, candidate: string) {
  await locked(repo, 'checkout', async () => {
    if ((await baseline(repo, branch)) !== base) throw Error('Base moved before the fast-forward')
    if (!(await contains(repo, candidate, base))) throw Error('The new commit does not contain ' + base)
    await git(repo, 'merge', '--ff-only', '--no-overwrite-ignore', candidate)
    if ((await head(repo)) !== candidate) throw Error('Unexpected HEAD after fast-forward')
  })
}
