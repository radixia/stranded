// Tests that the developer of a feature must not see. They never enter the product's repository while anyone
// still builds: every Git object there can be read from every checkout. Their authors and the checks that use
// them work in repositories of their own, in folders that the sandbox of everyone else hides.
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { createHash, randomBytes } from 'node:crypto'
import { head } from '../git.js'
import { g } from './checkout.js'
import { forget, unlayer } from './packages.js'

// Paths and the SHA-256 of what is in them.
export type Files = Record<string, string>
const digest = (path: string) => createHash('sha256').update(readFileSync(path)).digest('hex')

export class Sealed {
  private readonly work: string
  private readonly store: string
  constructor(private readonly repo: string, run: string, private readonly folder: string) {
    this.work = join(homedir(), '.codex', 'worktrees', 'stranded-' + run + '-sealed')
    this.store = join(folder, 'sealed')
  }
  // Folders that no agent and no check may read, apart from its own checkout. The journal is in one of them.
  hidden() {
    for (const path of [this.work, this.store]) mkdirSync(path, { recursive: true })
    return [realpathSync(this.work), realpathSync(this.folder)]
  }
  async clear() {
    if (existsSync(this.work)) for (const name of readdirSync(this.work)) await unlayer(join(this.work, name))
    rmSync(this.work, { recursive: true, force: true })
  }

  // A repository with this one commit and none of the others.
  async use<T>(label: string, sha: string, action: (cwd: string) => Promise<T>) {
    const parent = join(this.work, label + '-' + randomBytes(6).toString('hex'))
    mkdirSync(join(parent, basename(this.repo)), { recursive: true })
    const path = realpathSync(join(parent, basename(this.repo)))
    try {
      await g(path, 'init', '--quiet', '--template=')
      for (const [key, value] of [['user.name', 'Stranded'], ['user.email', 'stranded@localhost'], ['commit.gpgSign', 'false']])
        await g(path, 'config', key, value)
      await g(path, '-c', 'protocol.version=2', 'fetch', '--quiet', '--no-tags', '--depth=1', this.repo, sha)
      await g(path, 'checkout', '--quiet', '--detach', sha)
      return await action(path)
    } finally {
      await forget(path).catch(() => {})
      await rm(parent, { recursive: true, force: true }).catch(() => console.warn('Check temporary checkout:', path))
    }
  }

  // Take these files out of a checkout.
  keep(cwd: string, paths: string[]): Files {
    mkdirSync(this.store, { recursive: true })
    return Object.fromEntries(paths.map((path) => {
      const file = join(cwd, path)
      const sha = digest(file)
      copyFileSync(file, join(this.store, sha))
      return [path, sha]
    }))
  }
  // Commit them in a checkout. Only Git writes there, which never follows a link that a developer left.
  async place(cwd: string, files: Files, message: string) {
    for (const [path, sha] of Object.entries(files)) {
      const file = join(this.store, sha)
      if (!existsSync(file) || digest(file) !== sha) throw Error('A test kept from the developers is missing or was changed: ' + file)
      const blob = await g(cwd, 'hash-object', '-w', '--no-filters', '--', file)
      await g(cwd, 'update-index', '--add', '--cacheinfo', '100644,' + blob + ',' + path)
      await g(cwd, 'checkout-index', '--force', '--', path)
    }
    if (await g(cwd, 'diff', '--cached', '--name-only')) await g(cwd, 'commit', '--no-verify', '--quiet', '-m', message)
    return head(cwd)
  }
  read(sha: string) {
    const text = readFileSync(join(this.store, sha))
    if (createHash('sha256').update(text).digest('hex') !== sha) throw Error('A file kept from the developers was changed: ' + join(this.store, sha))
    return text.toString('utf8')
  }
  // The lines of these files, to keep them out of messages.
  lines = (files: Files) => Object.values(files).flatMap((sha) => readFileSync(join(this.store, sha), 'utf8').split('\n'))
}

// Why a file cannot be a test, if so.
export function odd(cwd: string, path: string) {
  const stat = lstatSync(join(cwd, path), { throwIfNoEntry: false })
  return !stat?.isFile() ? 'not an ordinary file' : stat.size > 1_000_000 ? 'larger than 1 MB' : undefined
}
// The name keeps the hidden tests of two features apart, which cannot see each other.
export const named = (path: string, feature: string) =>
  path.split('/').includes(feature) || basename(path).startsWith(feature + '.') || basename(dirname(path)) === feature

// What a check printed, without any line of the tests. Tools like to quote the line that failed.
export function withoutLines(text: string, source: string[]) {
  const bare = (line: string) => line.replace(/\x1b\[[\d;]*m/g, '').trim()
  const known = new Set(source.map(bare).filter((line) => /\w/.test(line)))
  const long = [...known].filter((line) => line.length >= 8)
  const lines = text.split('\n')
  return lines.filter((raw, i) => {
    const line = bare(raw)
    // A shortened text can hold a part of a line on either side of the cut.
    const cut = [lines[i - 1], lines[i + 1]].some((next) => next !== undefined && /^\[\d+ characters left out\]$/.test(next))
    return !cut && !known.has(line) && !long.some((secret) => line.includes(secret))
  }).join('\n')
}
