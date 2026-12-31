import { chmodSync, copyFileSync, lstatSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { dirname, join } from 'node:path'
import { z } from 'zod'
import { git } from '../git.js'
import { discard, fenced, run, temp } from '../process.js'
import { Limit } from '../roadmap/checkout.js'
import { canary, fileOf, readResults, type Results } from './results.js'

const command = z.array(z.string().min(1)).min(1)
const globs = z.array(z.string().regex(/^[^:!/][^\0\n]*$/, 'use a glob from the repository root'))
export const settings = z.strictObject({
  // Code the features are about. Everything matched by `tests` or `config` is excluded from it.
  product: globs.min(1),
  // Tests with their helpers, fixtures and snapshots.
  tests: globs.min(1),
  // Whatever decides how tests are installed and run: manifests, lock files, runner and compiler settings.
  config: globs.default([]),
  setup: z.array(command).default([]),
  // {results} is replaced with the path the report must be written to, {node-reporter} with a reporter
  // for `node --test` that writes the jest format and names each test's file.
  // {file} is replaced with one test file. Each runs on its own, so that an endless loop costs only its file.
  run: command.refine((c) => ['{results}', '{file}'].every((part) => c.some((arg) => arg.includes(part))),
    'the run command needs {results} and {file}'),
  format: z.enum(['jest', 'junit']),
  // The files the runner starts from, a part of `tests`.
  files: globs.min(1),
  // Added to the end of each of those. It must hold a failing test named stranded-canary.
  canary: z.string().refine((text) => text.includes(canary), 'name the failing test ' + canary).optional(),
  repeats: z.number().int().min(2).max(10).default(2),
  setupMinutes: z.number().positive().max(240).default(15),
  fileMinutes: z.number().positive().max(240).default(2),
  // Changes whose first line matches are not features, for example releases and dependency updates.
  skip: z.array(z.string()).default([]),
  // Single changes to leave out, by commit, such as one that only reformats every file.
  omit: z.array(z.string().regex(/^[0-9a-f]{7,40}$/)).default([]),
  // Commands a combined change must pass in a rehearsal, such as a build.
  rehearsal: z.array(command).min(1).default([['true']]),
  // Added lines that show a public name. The first line of the match goes into the draft specification.
  interface: z.string()
    .default('^\\s*export\\s+(?:(?:declare|abstract|async|default)\\s+)*(?:function|class|interface|type|const|enum)\\b.*'),
})
export type Settings = z.infer<typeof settings>
export type Sealed = {
  start: string
  end: string
  settings: Settings
  files: { path: string; content: string; executable: boolean; runs: boolean }[]
  hidden: string[]
  regression: string[]
}

// Files that change what a test command does merely by being there.
const always = [
  'node_modules/**', '.npmrc', '.pnpmfile.*', '.yarnrc*', 'bunfig.toml', '.env', '.env.*',
  'vitest.config.*', 'vitest.workspace.*', 'vite.config.*', 'jest.config.*', '.mocharc.*', '.babelrc*', 'babel.config.*',
  'conftest.py', 'pytest.ini', 'tox.ini', 'sitecustomize.py',
].map((name) => '**/' + name)
const spec = (kind: string) => (glob: string) => ':(top,' + kind + 'glob)' + glob
export const judging = (s: Settings) => [...s.tests, ...s.config, ...always].map(spec(''))
export const testing = (s: Settings) => s.tests.map(spec(''))
export const product = (s: Settings) => [
  ...s.product.map(spec('')), ...[...s.tests, ...s.config, ...always].map(spec('exclude,')),
]
const list = async (cwd: string, specs: string[]) =>
  (await git(cwd, 'ls-files', '-z', '--', ...specs)).split('\0').filter(Boolean)

// A plain copy of one commit, without its repository: no history, hooks or settings come along.
async function plain<T>(repo: string, rev: string, action: (cwd: string) => Promise<T>) {
  const root = temp('stranded-replay-')
  const cwd = join(root, 'repo')
  try {
    await git(root, 'clone', '--quiet', '--shared', '--no-checkout', realpathSync(repo), cwd)
    await git(cwd, 'checkout', '--quiet', '--detach', rev)
    return await action(cwd)
  } finally {
    discard(root)
  }
}

export const collect = (repo: string, rev: string, s: Settings) =>
  plain(repo, rev, async (cwd) => {
    const started = new Set(await list(cwd, s.files.map(spec(''))))
    return (await list(cwd, judging(s))).map((path): Sealed['files'][number] => {
      const file = lstatSync(join(cwd, path))
      if (!file.isFile()) throw Error('A sealed file must be a regular file: ' + path)
      const content = readFileSync(join(cwd, path)).toString('base64')
      return { path, content, executable: !!(file.mode & 0o100), runs: started.has(path) }
    })
  })

// The result may hold a link where a directory belongs. Never write through it.
function put(cwd: string, path: string, content: Buffer, executable: boolean) {
  let parent = cwd
  for (const part of dirname(path).split('/')) {
    parent = join(parent, part)
    const found = lstatSync(parent, { throwIfNoEntry: false })
    if (found && !found.isDirectory()) rmSync(parent)
    if (!found?.isDirectory()) mkdirSync(parent)
  }
  const target = join(cwd, path)
  rmSync(target, { recursive: true, force: true })
  writeFileSync(target, content, { flag: 'wx' })
  if (executable) chmodSync(target, 0o755)
}

async function step(cwd: string, scratch: string, argv: string[], minutes: number, hide: string[], online: boolean) {
  const job = fenced(cwd, scratch, argv)
  // The tested code runs next to the hidden tests, so it gets no network and cannot read the key.
  // It also gets an empty /tmp of its own: pnpm locks a fixed path there, and other files are not its business.
  job.argv.splice(job.argv.indexOf('--bind'), 0, '--tmpfs', '/tmp')
  job.argv.splice(
    job.argv.indexOf('--chdir'), 0,
    ...(online ? [] : ['--unshare-net']), ...hide.flatMap((file) => ['--ro-bind', '/dev/null', realpathSync(file)]),
  )
  await run(job, minutes * 60_000, 64 * 1024 * 1024)
}

export type Verdict = { results: Results; silent: number; stray?: string }
// Judge a commit in the sealed test environment. `silent` counts test files that ended without a report.
export async function judge(repo: string, rev: string, sealed: Pick<Sealed, 'settings' | 'files'>, hide: string[] = []): Promise<Verdict> {
  if (process.platform !== 'linux') throw Error('Replays are prepared and scored on Linux')
  const s = sealed.settings
  return plain(repo, rev, async (cwd) => {
    for (const path of await list(cwd, judging(s))) rmSync(join(cwd, path), { recursive: true, force: true })
    rmSync(join(cwd, '.git'), { recursive: true })
    for (const { path, content, executable, runs } of sealed.files) {
      const own = Buffer.from(content, 'base64')
      put(cwd, path, runs && s.canary ? Buffer.concat([own, Buffer.from('\n' + s.canary + '\n')]) : own, executable)
    }
    const within = async <T>(action: (scratch: string) => Promise<T>) => {
      const scratch = temp()
      try {
        return await action(scratch)
      } finally {
        discard(scratch)
      }
    }
    await within(async (scratch) => {
      for (const argv of s.setup) await step(cwd, scratch, argv, s.setupMinutes, hide, true)
    })
    const verdict: Verdict = { results: new Map(), silent: 0 }
    const limit = new Limit(Math.max(1, availableParallelism() - 1))
    const one = (file: string) => within(async (scratch) => {
      const results = join(scratch, 'results')
      const reporter = join(scratch, 'node-reporter.mjs')
      copyFileSync(join(import.meta.dirname, 'node-reporter.mjs'), reporter)
      const argv = s.run.map((arg) =>
        arg.replaceAll('{results}', results).replaceAll('{file}', file).replaceAll('{node-reporter}', reporter))
      // Failing tests make the command fail. Only the report says what passed.
      const problem = await step(cwd, scratch, argv, s.fileMinutes, hide, false).then(() => undefined, (error: Error) => error)
      if (/^bwrap\n(ENOENT|EACCES)|^bwrap\n1\nbwrap: /.test(problem?.message ?? '')) throw problem
      if (!lstatSync(results, { throwIfNoEntry: false })?.isFile()) return void verdict.silent++
      let found: Results
      try {
        found = readResults(results, s.format, cwd)
      } catch {
        return void verdict.silent++
      }
      // A file speaks for itself only.
      for (const [test, passed] of found) {
        if (fileOf(test) === file) verdict.results.set(test, passed)
        else verdict.stray ??= fileOf(test)
      }
    })
    const done = await Promise.allSettled(sealed.files.filter((f) => f.runs).map((f) => limit.run(() => one(f.path))))
    for (const end of done) if (end.status === 'rejected') throw end.reason
    return verdict
  })
}
