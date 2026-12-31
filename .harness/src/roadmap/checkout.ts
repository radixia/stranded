import { execFile } from 'node:child_process'
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, rmdirSync, statfsSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { basename, join } from 'node:path'
import { flat, git, locked } from '../git.js'
import { clip, environment } from '../process.js'
import { forget, unlayer } from './packages.js'

// Hundreds of commits at once would trigger housekeeping in the shared object store.
export const g = (cwd: string, ...args: string[]) =>
  git(cwd, '-c', 'gc.auto=0', '-c', 'maintenance.auto=false', ...args)
const lines = (text: string) => text.split('\0').filter(Boolean)

// Runs `size` actions at once. The lowest rank that waits goes next, and equal ranks go in turn.
export class Limit {
  private used = 0
  private readonly waiting: { rank: number; go: () => void }[] = []
  constructor(private readonly size: number) {}
  // With `held`, it takes a place at once, even one too many. The surplus is worked off before anyone else starts.
  async run<T>(action: () => Promise<T>, rank = 1, held = false) {
    if (!held && this.used >= this.size)
      await new Promise<void>((go) => {
        const after = this.waiting.findIndex((other) => other.rank > rank)
        this.waiting.splice(after < 0 ? this.waiting.length : after, 0, { rank, go })
      })
    else this.used++
    try {
      return await action()
    } finally {
      const next = this.used <= this.size ? this.waiting.shift() : undefined
      if (next) next.go()
      else this.used--
    }
  }
}

// What a folder takes up on the disk, in bytes.
export const size = (path: string) => new Promise<number>((resolve) =>
  execFile('du', ['-sk', path], { env: environment() }, (_error, stdout) => resolve(1024 * (parseInt(stdout, 10) || 0))))

// Detached worktrees under one folder per run, so that a restart can find and remove its own leftovers.
export class Checkouts {
  readonly root: string
  private readonly registry = new Limit(1)
  private count = 0
  private open = 0
  private atStart = 0
  private largest = 0
  private waiting: (() => void)[] = []
  // A Git command can outlive a killed controller and still register its checkout. Never reuse its name.
  private readonly session = randomBytes(3).toString('hex')
  constructor(
    readonly repo: string,
    run: string,
    private readonly free = () => { const disk = statfsSync(this.root); return disk.bavail * disk.bsize },
  ) {
    this.root = join(homedir(), '.codex', 'worktrees', 'stranded-' + run)
  }
  async use<T>(label: string, sha: string, action: (cwd: string) => Promise<T>, patient = false) {
    const parent = join(this.root, this.session + '-' + ++this.count + '-' + label)
    mkdirSync(parent, { recursive: true })
    const path = join(realpathSync(parent), basename(this.repo))
    // Nothing may be awaited between the last look and the count, or several would take the same room.
    while (patient && !this.room()) await new Promise<void>((go) => this.waiting.push(go))
    if (!this.open++) this.atStart = this.free() + this.apart
    // Git can fail when two processes register worktrees at once. Only that part takes turns.
    await this.register('add', '--detach', '--no-checkout', path, sha)
    try {
      await g(path, 'reset', '--hard', '--quiet')
      return await action(path)
    } finally {
      // What the feature has built counts too.
      if (patient) await this.measure(path)
      await this.remove(path)
      this.open--
      this.wake()
    }
  }
  private wake() {
    for (const go of this.waiting.splice(0)) go()
  }
  // With hundreds of checkouts, a disk fills in minutes. So a feature starts only if there is room for its checkout
  // next to all the open ones at their full size. It cannot wait for ever: with none open, it starts anyway.
  private room() {
    if (!this.open) return true
    // After a resume, the first one shows how much they need.
    if (!this.largest) return false
    const free = this.free()
    return free + Math.max(0, this.atStart - free - this.apart) >= this.largest * (this.open + 1 + this.reserve.checkouts) + this.passing * this.reserve.setups + 100e6
  }
  // The size of a checkout with its packages. Those of a shared base are not in it, and `apart` counts them once.
  // On macOS a clone shows its full size, although it takes no space until it changes, so its size is left out.
  async measure(cwd: string) {
    this.largest = Math.max(this.largest, (await size(join(cwd, '..'))) - (this.cloned.get(cwd) ?? 0))
    this.wake()
  }
  apart = 0
  // Room kept for checkouts that cannot wait, such as those of the landing queue, and for setups that run at once.
  reserve = { checkouts: 0, setups: 1 }
  // What a setup writes and removes again, such as downloads. Only seen while no other checkout is open.
  private passing = 0
  async watched(cwd: string, setup: () => Promise<unknown>) {
    let least = this.free()
    const look = setInterval(() => (least = this.open === 1 ? Math.min(least, this.free()) : least), 100)
    try {
      await setup()
    } finally {
      clearInterval(look)
    }
    if (this.open === 1) this.passing = Math.max(this.passing, this.atStart - this.apart - least - (await size(join(cwd, '..'))))
  }
  readonly cloned = new Map<string, number>()
  private async remove(path: string) {
    try {
      await forget(path)
      this.cloned.delete(path)
      await rm(path, { recursive: true, force: true })
      await this.register('remove', '--force', path)
      rmdirSync(join(path, '..'))
    } catch {
      console.warn('Check temporary worktree:', path)
    }
  }
  private register(...args: string[]) {
    return this.registry.run(() => locked(this.repo, 'worktrees', () => g(this.repo, 'worktree', ...args)))
  }
  // Only call while holding the run's lock and using no checkout. Whatever is left then belongs to a
  // process that died. Leave other checkouts of the repository alone, even if their folder is missing.
  async clear() {
    mkdirSync(this.root, { recursive: true })
    const root = realpathSync(this.root)
    for (const line of lines(await g(this.repo, 'worktree', 'list', '--porcelain', '-z')))
      if (line.startsWith('worktree ' + root + '/'))
        await this.register('remove', '--force', '--force', line.slice(9)).catch(() => {})
    for (const name of readdirSync(root)) await unlayer(join(root, name))
    rmSync(root, { recursive: true, force: true })
  }
}

// File names for a prompt or a message. Some runners pass the prompt as one argument, which has a maximum length.
export function some(files: string[]) {
  let size = 0
  const shown = files.filter((file) => (size += Buffer.byteLength(file) + 2) <= 4000)
  return shown.join(', ') + (shown.length < files.length ? ' and ' + (files.length - shown.length) + ' more' : '')
}
export class Conflict extends Error {
  constructor(readonly files: string[]) {
    super('Conflicting changes in ' + some(files))
  }
}
// On a conflict the merge stays open in the checkout, for a developer to resolve or the caller to abort.
export async function merge(cwd: string, revision: string, message: string, options: string[] = []) {
  try {
    await g(cwd, ...options, 'merge', '--no-ff', '--no-edit', '-m', message, revision)
  } catch (error) {
    const files = lines(await g(cwd, 'diff', '--name-only', '--diff-filter=U', '-z'))
    if (files.length) throw new Conflict(files)
    throw error
  }
}
// Which files two commits would conflict in, without a checkout. Needs Git 2.38 or later.
// Since 2.41, Git can take the merge rules from our commit, as a real merge does. Before, it takes them
// from the user's checkout, so only the real merge has the last word.
let attributes = true
export async function conflicts(repo: string, ours: string, theirs: string, options: string[] = []): Promise<string[]> {
  const source = attributes ? ['--attr-source=' + ours] : []
  const args = [...options, ...source, 'merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ours, theirs]
  const { error, stdout, stderr } = await new Promise<{ error: Error & { code?: unknown } | null; stdout: string; stderr: string }>((resolve) =>
    execFile('git', args, { cwd: repo, env: environment(), maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) =>
      resolve({ error, stdout, stderr })),
  )
  if (!error) return []
  if (error.code === 1) return lines(stdout).slice(1)
  if (attributes && /unknown option.*attr-source/.test(stderr)) {
    attributes = false
    return conflicts(repo, ours, theirs, options)
  }
  throw Error('Cannot compare ' + ours + ' with ' + theirs + ': ' + clip(error.message, 500))
}
export const isAncestor = async (cwd: string, older: string, newer: string) =>
  (await g(cwd, 'merge-base', older, newer)) === older

// Commit whatever a worker left behind, including a merge it finished.
export async function record(cwd: string, message: string) {
  await flat(cwd)
  await g(cwd, 'add', '--all')
  const staged = lines(await g(cwd, 'diff', '--cached', '--name-only', '--no-renames', '-z'))
  const written = lines(await g(cwd, 'diff', '--cached', '--name-only', '--no-renames', '--diff-filter=d', '-z'))
  const secret = written.find((f) => /(^|\/)\.env(?:$|\.(?!example$))/.test(f))
  if (secret) throw Error('Refusing to commit the environment file ' + secret)
  const merging = await g(cwd, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD').then(() => true, () => false)
  if (staged.length || merging) await g(cwd, 'commit', '--no-verify', '-m', message)
  return g(cwd, 'rev-parse', '--verify', 'HEAD')
}
// What an attempt left that ended early. A worker elsewhere gets only what Git knows, and refuses the rest.
export async function keepPartial(cwd: string, message: string) {
  const merging = await g(cwd, 'rev-parse', '--verify', '--quiet', 'MERGE_HEAD').then(() => true, () => false)
  if (!merging) return void (await record(cwd, message))
  // The merge has to stay open until its conflicts are resolved, so only new files are added.
  await flat(cwd)
  for (let rest = lines(await g(cwd, 'ls-files', '--others', '--exclude-standard', '-z')); rest.length; rest = rest.slice(500))
    await g(cwd, 'add', '--', ...rest.slice(0, 500).map((file) => ':(top,literal)' + file))
}
// Binary files, and files that one side deleted, conflict without any marks inside. Start those from
// what already landed, so that a developer who overlooks one loses their own change and not another's.
export async function keepLanded(cwd: string, landed: string, files: string[]) {
  const marked = new Set(unresolved(cwd, files))
  const silent = files.filter((file) => !marked.has(file))
  for (const file of silent) {
    const exists = await g(cwd, 'ls-tree', '--name-only', landed, '--', ':(literal)' + file)
    if (exists) await g(cwd, 'checkout', landed, '--', ':(literal)' + file)
    else await g(cwd, 'rm', '--quiet', '--force', '--ignore-unmatch', '--', ':(literal)' + file)
  }
  return silent
}
export function unresolved(cwd: string, files: string[]) {
  return files.filter((file) => {
    const path = join(cwd, file)
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) return false
    return /^(?:<{7}|>{7}) /m.test(readFileSync(path, 'latin1'))
  })
}

// Files that judge the work, or that a person approved. A `package.json#scripts` entry protects existing scripts.
// Changed files that match none of these patterns.
export const beyond = async (cwd: string, before: string, after: string, allowed: string[]) =>
  lines(await g(cwd, 'diff', '--name-only', '--no-renames', '-z', before, after, '--', ':(top)', ...allowed.map((p) => ':(top,exclude,glob)' + p)))
// Changed files that do. `filter` is Git's --diff-filter.
export const matching = async (cwd: string, before: string, after: string, patterns: string[], filter = '') =>
  lines(await g(cwd, 'diff', '--name-only', '--no-renames', ...(filter ? ['--diff-filter=' + filter] : []), '-z', before, after, '--',
    ...patterns.map((p) => ':(top,glob)' + p)))
// By name, because Git refuses the whole checkout if one of several patterns has no files yet.
async function putBack(cwd: string, paths: string[]) {
  const changed = lines(await g(cwd, 'diff', '--name-only', '--no-renames', '-z', '--', ...paths))
  if (changed.length) await g(cwd, 'checkout', '--', ...changed.map((file) => ':(top,literal)' + file))
}
// Take back what a worker just did to these files. The index still has them as they were, also in an open merge.
export async function undo(cwd: string, patterns: string[], except: string[]) {
  await flat(cwd)
  const paths = [...patterns.map((p) => ':(top,glob)' + p), ...except.map((file) => ':(top,exclude,literal)' + file)]
  await putBack(cwd, paths)
  // Not through links: Git removes those themselves.
  if (await g(cwd, 'ls-files', '--others', '--directory', '--', ...paths)) await g(cwd, 'clean', '-ffdq', '--', ...paths)
}
// Take back what a worker just did to files of others. New files stay, so that it can be told about them.
export async function undoOthers(cwd: string, own: string[]) {
  await flat(cwd)
  await putBack(cwd, [':(top)', ...own.map((p) => ':(top,exclude,glob)' + p)])
}
export async function forbidden(cwd: string, before: string, after: string, protect: string[], own: string) {
  const patterns = protect.filter((p) => p !== 'package.json#scripts').map((p) => ':(top,glob)' + p)
  const changed = patterns.length
    ? lines(await g(cwd, 'diff', '--name-only', '--no-renames', '-z', before, after, '--', ...patterns))
    : []
  const bad = changed.filter((file) => file !== own)
  if (protect.includes('package.json#scripts')) {
    const manifests = await g(
      cwd, 'diff', '--name-only', '--no-renames', '-z', before, after, '--', ':(top,glob)**/package.json',
    )
    const scripts = async (sha: string, file: string) => {
      const source = await g(cwd, 'show', '--no-textconv', sha + ':' + file).catch(() => '{}')
      try {
        return (JSON.parse(source).scripts ?? {}) as Record<string, unknown>
      } catch {
        return {}
      }
    }
    for (const file of lines(manifests)) {
      const [old, now] = [await scripts(before, file), await scripts(after, file)]
      // npm also runs "pretest" and "posttest" with "test", so adding one changes what a check does.
      const hooks = Object.keys(old).flatMap((name) => ['pre' + name, 'post' + name])
      for (const name of new Set([...Object.keys(old), ...hooks]))
        if (old[name] !== now[name]) bad.push(file + ' script "' + name + '"')
    }
  }
  return bad
}
