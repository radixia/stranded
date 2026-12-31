// Installed packages, once for each set of dependencies instead of once for each checkout. See ADR-0009.
import { createHash } from 'node:crypto'
import { chmodSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { discard, isolated, layered } from '../process.js'
import { g, size, type Checkouts } from './checkout.js'

export type Sharing = { share: boolean; inputs?: string[] }
// What an installation depends on. `inputs` adds to these.
const manifests = [
  'package.json', 'package-lock.json', 'npm-shrinkwrap.json', 'pnpm-lock.yaml', 'pnpm-workspace.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb',
  'bunfig.toml', '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnpmfile.cjs', '.node-version', '.nvmrc', '.tool-versions',
  'patches/**', '.yarn/patches/**', '.yarn/plugins/**', '.yarn/releases/**', '*.tgz',
].map((name) => '**/' + name)
// Scripts of the project itself, and packages copied from its own folders. Both can depend on any file.
const local = '"(preinstall|install|postinstall|prepublish|preprepare|prepare|postprepare)"[[:space:]]*:|"(file|portal):|"injected"[[:space:]]*:[[:space:]]*true'
const list = (text: string) => text.split('\0').filter(Boolean)

type Shared = { store: string; folders: { base: string; at: string }[]; copies: { base: string; at: string }[] }
type Base = Shared | { reason: string }
export type Prepared = { way: 'layers' | 'copies' | 'each'; reason?: string }

// Overlay mounts leave an empty folder that not even its owner can open.
export async function unlayer(home: string) {
  const root = join(home, '.layers')
  if (!existsSync(root)) return
  for (const layer of readdirSync(root, { withFileTypes: true }))
    if (layer.isDirectory())
      for (const i of readdirSync(join(root, layer.name))) {
        const work = join(root, layer.name, i, 'work/work')
        if (lstatSync(work, { throwIfNoEntry: false })?.isDirectory()) chmodSync(work, 0o700)
      }
  await rm(root, { recursive: true, force: true })
}

export async function forget(cwd: string) {
  layered.delete(cwd)
  await unlayer(dirname(cwd))
}

// Bases that no checkout uses and that stay anyway, because the next feature may have the same dependencies.
const SPARE = 3

export class Packages {
  private readonly bases = new Map<string, Promise<Base>>()
  // Bases that a checkout is about to use.
  private readonly busy = new Map<Base, number>()
  private way?: Promise<'layers' | 'copies'>
  private count = 0
  constructor(
    private readonly checkouts: Checkouts,
    private readonly setup: string[][],
    private readonly sharing: Sharing,
    private readonly hide: () => string[],
    private readonly prepared: (event: Prepared) => void = () => {},
    // For tests: do as on a machine without overlay mounts.
    private readonly without = process.platform !== 'linux',
  ) {}

  // Runs setup, or gives the checkout the packages that setup installed for the same dependencies. `commit` is what
  // the checkout has, in a repository that can make another one of it. Whatever was in the folders before is gone.
  async install(cwd: string, commit?: string) {
    const old = layered.get(cwd)
    await forget(cwd)
    this.checkouts.cloned.delete(cwd)
    const base = commit && this.sharing.share && this.setup.length ? await this.base(commit) : undefined
    if (!base || 'reason' in base) {
      for (const argv of this.setup) await isolated(cwd, argv, true, this.hide())
      return
    }
    this.busy.set(base, (this.busy.get(base) ?? 0) + 1)
    try {
      await this.fill(cwd, base, (old?.folders ?? []).map((f) => f.at))
    } finally {
      this.busy.set(base, this.busy.get(base)! - 1)
    }
  }
  private async fill(cwd: string, { store, folders, copies }: Shared, old: string[]) {
    const way = await (this.way ??= this.probe())
    const targets = [...new Set([...folders.map((f) => f.at), ...copies.map((f) => f.at), ...old])]
    // In the sandbox, because a worker may have left links in these places.
    const inside = (script: string, args: string[]) => isolated(cwd, ['sh', '-ec', script, 'packages', ...args], true, this.hide().filter((path) => !this.root().startsWith(path)))
    await inside('for at; do rm -rf -- "$at"; done', targets)
    const copy = way === 'copies' ? [...folders, ...copies] : copies
    const flags = process.platform === 'darwin' ? '-cRp' : '-a --reflink=auto'
    if (copy.length)
      await inside('while [ $# -gt 0 ]; do mkdir -p -- "$(dirname -- "$2")"; cp ' + flags + ' -- "$1" "$2"; shift 2; done', copy.flatMap(({ base, at }) => [base, at]))
    if (process.platform === 'darwin') this.checkouts.cloned.set(cwd, await size(store))
    if (way === 'copies') return
    await inside('for at; do mkdir -p -- "$at"; done', folders.map((f) => f.at))
    this.cover(cwd, folders)
  }
  private root = () => join(realpathSync(this.checkouts.root), 'packages')
  private cover(cwd: string, folders: { base: string; at: string }[]) {
    const home = dirname(cwd)
    for (const i of folders.keys()) for (const part of ['upper', 'work']) mkdirSync(join(home, '.layers/kept', String(i), part), { recursive: true })
    layered.set(cwd, { home, folders })
  }

  private async base(commit: string) {
    const key = await this.key(commit)
    const known = this.bases.get(key)
    if (known) return known
    const made = this.make(key, commit)
    this.bases.set(key, made)
    // A failure can pass by itself, so the next one tries again.
    made.then(() => this.tidy(), () => this.bases.delete(key))
    return made
  }
  private async tidy() {
    const used = [...layered.values()].flatMap((l) => l.folders.map((f) => f.base))
    const spare: [string, string][] = []
    for (const [key, made] of [...this.bases]) {
      const base = await made.catch(() => undefined)
      if (base && !('reason' in base)) spare.push([key, base.store])
    }
    for (const [key, store] of spare.slice(0, -SPARE)) {
      const base = await this.bases.get(key)
      // Nothing may be awaited between this look and the removal from the list.
      if (!base || this.busy.get(base) || used.concat([...layered.values()].flatMap((l) => l.folders.map((f) => f.base))).some((path) => path.startsWith(store + '/'))) continue
      this.bases.delete(key)
      this.checkouts.apart -= await size(store)
      await rm(store, { recursive: true, force: true }).catch(() => {})
    }
  }
  // The same key means the same packages: it covers every file that an installation reads.
  private async key(commit: string) {
    const { repo } = this.checkouts
    const none = await g(repo, 'hash-object', '-t', 'tree', '/dev/null')
    const files = list(await g(repo, 'diff', '--raw', '--no-abbrev', '--no-renames', '-z', none, commit, '--',
      ...[...manifests, ...(this.sharing.inputs ?? [])].map((path) => ':(top,glob)' + path)))
    return createHash('sha256').update(JSON.stringify([files, this.setup, process.version, process.platform, process.arch])).digest('hex').slice(0, 32)
  }
  private async make(key: string, commit: string): Promise<Base> {
    const each = (reason: string): Base => {
      this.prepared({ way: 'each', reason })
      return { reason }
    }
    const { repo } = this.checkouts
    if (!this.sharing.inputs) {
      const found = await g(repo, 'grep', '-lE', local, commit, '--', ':(top,glob)**/package.json').catch(() => '')
      if (found) return each(found.split('\n')[0].slice(commit.length + 1) + ' has install scripts or packages of the project itself, which may read other files. List those in roadmap.packages.inputs, or give an empty list')
    }
    // From a checkout that no worker has touched.
    return this.checkouts.use('packages', commit, async (cwd) => {
      for (const argv of this.setup) await isolated(cwd, argv, true, this.hide())
      // The branch comes first, so that the space at the start of an entry is not trimmed.
      const entries = list(await g(cwd, 'status', '--porcelain=v1', '--branch', '-z', '--no-renames', '--ignored=traditional', '--untracked-files=normal')).slice(1)
      const made = entries.map((entry) => ({ state: entry.slice(0, 2), path: entry.slice(3).replace(/\/$/, '') }))
      const changed = made.find((m) => !['??', '!!'].includes(m.state))
      if (changed) return each('setup changes ' + changed.path + ', which is in Git')
      const installed = ({ path }: { path: string }) => /(?:^|\/)node_modules$/.test(path) && lstatSync(join(cwd, path)).isDirectory()
      const folders = made.filter(installed)
      const others = made.filter((m) => !installed(m))
      if (!folders.length) return each('setup makes no node_modules folder')
      if (others.length && !this.sharing.inputs)
        return each('setup also makes ' + others[0].path + ', which may depend on other files. List those in roadmap.packages.inputs, or give an empty list')
      const store = join(this.root(), key + '-' + ++this.count)
      mkdirSync(store, { recursive: true })
      const real = realpathSync(cwd)
      const keep = ({ path: at }: { path: string }, i: number, name: string) => {
        // An install script could have put a link in place of a folder.
        if (!(realpathSync(dirname(join(cwd, at))) + '/').startsWith(real + '/')) throw Error('Setup made a link of a folder: ' + at)
        const base = join(store, name + i)
        renameSync(join(cwd, at), base)
        return { base, at }
      }
      const base = { store, folders: folders.map((f, i) => keep(f, i, 'f')), copies: others.map((f, i) => keep(f, i, 'o')) }
      this.checkouts.apart += await size(store)
      this.prepared({ way: await (this.way ??= this.probe()) })
      return base
    })
  }

  // Whether a private layer works here: it needs user namespaces and a disk that can hold one.
  private async probe(): Promise<'layers' | 'copies'> {
    const home = join(realpathSync(this.checkouts.root), 'probe')
    const [cwd, base] = [join(home, 'checkout'), join(home, 'base')]
    // These have a meaning in the options of a mount.
    if (this.without || /[,:\\"]/.test(this.root())) return 'copies'
    try {
      for (const path of [join(cwd, 'at'), base]) mkdirSync(path, { recursive: true })
      writeFileSync(join(base, 'file'), 'base')
      this.cover(cwd, [{ base, at: 'at' }])
      await isolated(cwd, ['sh', '-ec', 'test "$(cat at/file)" = base; echo changed > at/file; echo new > at/new; rm at/new'])
      await isolated(cwd, ['grep', '-q', 'changed', 'at/file'], false)
      return readFileSync(join(base, 'file'), 'utf8') === 'base' ? 'layers' : 'copies'
    } catch {
      return 'copies'
    } finally {
      layered.delete(cwd)
      await unlayer(home).catch(() => {})
      discard(home)
    }
  }
}
