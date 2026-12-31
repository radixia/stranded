// What both sides of the comparison share: the same start, the same sandbox and the same measurements.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { cpus, homedir, release, totalmem } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { z } from 'zod'
import { checkSpec, dir, type Route, type Spec } from '../config.js'
import { git, head } from '../git.js'
import { clip, discard, environment, fenced, priced, redact, run, temp, unused, type Usage } from '../process.js'
import { readRoadmap, type Feature } from '../roadmap/model.js'
import { cliArgs, type runStep } from '../runner.js'

export type Options = {
  input: string
  out: string
  spec: Spec
  price?: Route['price']
  // A guess for one call, in USD. Only limits spending where a call does not report its tokens.
  callCost: number
  budgetUsd: number
  minutes: number
  agents: number
  // Runs the files of separate testers. Without it, developers write the tests of their own feature.
  testCheck?: string[]
  followUps: number
  hide?: string[]
}
export type Step = typeof runStep
export const minutes = 60_000

const count = z.number().int().min(0)
const part = z.object({ passed: count, total: count })
const scored = part.extend({ features: z.record(z.string(), part) })
export type Score = z.infer<typeof scored>
export type Call = { role: string; ms: number; usage?: Usage; error?: string }
export type Result = {
  format: 'stranded-benchmark-1'
  mode: 'stranded' | 'single'
  // 'running' stays in the file only if the process was killed.
  outcome: 'running' | 'complete' | 'incomplete' | 'stopped' | 'failed'
  detail?: string
  notes: string[]
  conditions: {
    date: string; machine: string; system: string; node: string; cli: string; cliVersion?: string; model: string
    effort?: string; effortSent: boolean; agents: number; separateTesters: boolean; followUps?: number
    price?: Route['price']; callCostUsd: number; budgetUsd: number; limitMinutes: number; start?: string; harness?: string
  }
  wallMs: number
  agentMs: number
  modelCalls: number
  calls: Call[]
  tokens: ReturnType<typeof tokens>
  cost: ReturnType<typeof cost>
  // `landed` is null for one agent, which delivers everything together. The hidden score tells there.
  features: { total: number; landed: number | null; notLanded: string[] }
  commit?: string
  npmTest?: { passed: boolean; detail?: string }
  hidden?: Score | { error: string }
}

export const tokens = (calls: Call[]) => {
  const known = calls.flatMap((c) => c.usage ?? [])
  const sum = (of: (u: Usage) => number) => (known.length ? known.reduce((total, u) => total + of(u), 0) : null)
  return {
    // Some runners cannot tell cached tokens apart. Those are in `input`.
    input: sum((u) => u.inputTokens), cached: sum((u) => (u.cacheReadTokens ?? 0) + (u.cacheWriteTokens ?? 0)),
    output: sum((u) => u.outputTokens), callsWithoutTokens: calls.length - known.length,
  }
}
export function cost(calls: Call[], callCost: number, price?: Route['price']) {
  let [measured, unknown, computed] = [0, 0, false]
  for (const { usage } of calls)
    if (usage?.costUsd !== undefined) measured += usage.costUsd
    else if (usage && unused(usage)) continue
    else if (usage && price) [measured, computed] = [measured + priced(usage, price), true]
    else unknown++
  const round = (usd: number) => Number(usd.toFixed(6))
  return {
    // One call of unknown cost makes the whole amount unknown.
    usd: unknown ? null : round(measured),
    source: unknown ? ('unknown' as const) : computed ? ('computed' as const) : ('reported' as const),
    knownUsd: round(measured), callsOfUnknownCost: unknown,
    // Never a measurement: the known part, and the guess for every other call.
    estimateUsd: round(measured + unknown * callCost),
  }
}

export const specs = 'docs/benchmark/specs'
const scorer = 'hidden/score.mjs'
export const approval = 'The specifications were written and accepted before the run. This script approves them by itself, and no person looks at them during it.'
const timeout = 'The headless runner ends every agent call after 15 minutes. Work in the checkout is kept, and the next call continues it.'
const list = z.array(z.strictObject({
  id: z.string(), title: z.string(), requirement: z.string().optional(), spec: z.string().optional(), dependsOn: z.array(z.string()).default([]),
}))
function readFeatures(input: string) {
  const folder = join(input, 'features')
  const given = list.parse(JSON.parse(readFileSync(join(folder, 'roadmap.json'), 'utf8')))
  const { features } = readRoadmap(JSON.stringify({
    name: 'Benchmark', features: given.map(({ id, title, dependsOn }) => ({ id, title, dependsOn, spec: specs + '/' + id + '.md' })),
  }))
  const texts = new Map(given.map(({ id, spec = id + '.md' }) => {
    // The text itself, or a file next to the roadmap.
    if (spec.includes('\n')) return [id, spec]
    const file = [join(folder, spec), join(input, spec)].find((path) => inside(path, input) && existsSync(path))
    if (!file) throw Error('No specification of ' + id + ' at ' + join(folder, spec))
    return [id, readFileSync(file, 'utf8')]
  }))
  return { features, texts }
}
// Everything a feature needs comes before it.
export function ordered(features: Feature[]) {
  const done = new Set<Feature>()
  const visit = (f: Feature) => {
    if (done.has(f)) return
    for (const d of f.dependsOn) visit(features.find((x) => x.id === d)!)
    done.add(f)
  }
  features.forEach(visit)
  return [...done]
}

const inside = (path: string, folder: string) => path === folder || path.startsWith(folder + '/')
export const resultFile = (out: string) => join(out, 'result.json')
export const isResult = (value: unknown): value is Result => (value as Result | null)?.format === 'stranded-benchmark-1'
export const readResult = (file: string) => {
  const value: unknown = JSON.parse(readFileSync(file, 'utf8'))
  if (!isResult(value)) throw Error('Not a result of this benchmark: ' + file)
  return value
}
export function save(out: string, result: Result) {
  writeFileSync(resultFile(out) + '.tmp', JSON.stringify(result, null, 2) + '\n')
  renameSync(resultFile(out) + '.tmp', resultFile(out))
}

// Creates the output folder. Everything after this ends with a result file.
export function begin(o: Options, mode: Result['mode']) {
  checkSpec(mode, o.spec)
  o = { ...o, input: realpathSync(o.input), out: resolve(o.out) }
  if (existsSync(o.out)) throw Error('--out must not exist yet: ' + o.out)
  mkdirSync(dirname(o.out), { recursive: true })
  o.out = join(realpathSync(dirname(o.out)), basename(o.out))
  if (inside(o.out, o.input) || inside(o.input, o.out)) throw Error('Keep the output folder and the input folder apart')
  const { features, texts } = readFeatures(o.input)
  // Otherwise nobody would notice before the money is spent.
  if (!existsSync(join(o.input, scorer))) throw Error('No ' + scorer + ' in ' + o.input)
  mkdirSync(o.out)
  const { spec } = o
  const args = (effort: Spec['effort']) => JSON.stringify(cliArgs({ ...spec, effort }, '', true))
  const result: Result = {
    format: 'stranded-benchmark-1', mode, outcome: 'running', notes: [approval, timeout],
    conditions: {
      date: new Date().toISOString(), machine: (cpus()[0]?.model ?? 'unknown') + ', ' + cpus().length + ' cores, ' + Math.round(totalmem() / 2 ** 30) + ' GB',
      system: process.platform + ' ' + release(), node: process.version, cli: spec.cli, model: spec.model,
      effort: spec.effort, effortSent: !!spec.effort && args(spec.effort) !== args(undefined),
      agents: mode === 'single' ? 1 : o.agents, separateTesters: mode === 'stranded' && !!o.testCheck, ...(mode === 'single' ? { followUps: o.followUps } : {}),
      price: o.price, callCostUsd: o.callCost, budgetUsd: o.budgetUsd, limitMinutes: o.minutes,
    },
    wallMs: 0, agentMs: 0, modelCalls: 0, calls: [], tokens: tokens([]), cost: cost([], o.callCost, o.price),
    features: { total: features.length, landed: mode === 'single' ? null : 0, notLanded: [] },
  }
  if (spec.effort && !result.conditions.effortSent) result.notes.push('The runner does not pass --effort on to ' + spec.cli + ', so its own default applied.')
  save(o.out, result)
  return { o, result, features, texts }
}

export async function prepare(o: Options, result: Result, features: Feature[], texts: Map<string, string>) {
  const app = join(o.out, 'app')
  const runs = join(o.out, 'runs')
  mkdirSync(runs)
  // Only main, and no way back to where it came from.
  await git(o.out, 'clone', '--quiet', '--no-hardlinks', '--no-tags', '--single-branch', '--branch', 'main', join(o.input, 'base'), app)
  await git(app, 'remote', 'remove', 'origin')
  for (const [key, value] of [['user.name', 'Benchmark'], ['user.email', 'benchmark@localhost'], ['commit.gpgsign', 'false']])
    await git(app, 'config', key, value)
  mkdirSync(join(app, specs), { recursive: true })
  for (const f of features) writeFileSync(join(app, f.spec!), texts.get(f.id)!)
  await git(app, 'add', '--force', '--', specs)
  await git(app, 'commit', '--quiet', '-m', 'docs: specifications of the benchmark')
  result.conditions.start = await git(o.input + '/base', 'rev-parse', 'main')
  result.conditions.harness = await head(dir).catch(() => undefined)
  result.conditions.cliVersion = await run({ argv: [o.spec.cli, '--version'], cwd: o.out, env: environment() }, 10_000).then((text) => text.slice(0, 100), () => undefined)
  return { app, runs, hide: await hidden(o, runs), setup: existsSync(join(app, 'package-lock.json')) ? [['npm', 'ci', '--ignore-scripts', '--no-audit', '--no-fund']] : [] }
}
// The whole input folder, with any repository that could hold its files, and the results of other runs.
async function hidden(o: Options, runs: string) {
  const common = await Promise.all([o.input, join(o.input, 'base')].map((cwd) => git(cwd, 'rev-parse', '--path-format=absolute', '--git-common-dir').catch(() => '')))
  const others = readdirSync(dirname(o.out)).map((name) => join(dirname(o.out), name)).filter((path) => {
    try {
      return path !== o.out && !!readResult(resultFile(path))
    } catch {
      return false
    }
  })
  // Checkouts that a killed run left behind can hold the same features. Those of this run do not exist yet.
  const trees = join(homedir(), '.codex/worktrees')
  const left = existsSync(trees) ? readdirSync(trees).filter((name) => name.startsWith('stranded-')).map((name) => join(trees, name)) : []
  return [...new Set([o.input, runs, ...common.filter(Boolean), ...others, ...left, ...(o.hide ?? [])])]
}

// A clean copy of one commit, with its packages. Nothing that an agent left uncommitted counts.
async function copy<T>(app: string, commit: string, action: (cwd: string) => Promise<T>) {
  const root = temp('stranded-benchmark-')
  const cwd = join(root, 'app')
  try {
    await git(root, 'clone', '--quiet', '--no-hardlinks', '--no-checkout', app, cwd)
    await git(cwd, 'checkout', '--quiet', '--detach', commit)
    return await action(cwd)
  } finally {
    discard(root)
  }
}
// The same as `isolated`, with a time limit of its own.
export async function sandboxed(cwd: string, argv: string[], hide: string[], timeout = 15 * minutes) {
  const scratch = temp()
  try {
    return await run(fenced(cwd, scratch, argv, true, hide), Math.max(1, timeout))
  } finally {
    discard(scratch)
  }
}
export const problem = (error: unknown) => clip(redact(error instanceof Error ? error.message : String(error)), 2000)
export const npmTest = (app: string, commit: string, setup: string[][], hide: string[], until = Infinity) =>
  copy(app, commit, async (cwd): Promise<{ passed: boolean; detail?: string }> => {
    try {
      for (const argv of [...setup, ['npm', 'test']]) await sandboxed(cwd, argv, hide, Math.min(15 * minutes, until - Date.now()))
      return { passed: true }
    } catch (error) {
      return { passed: false, detail: problem(error) }
    }
  })
// Only after the build, so nothing about it can reach an agent.
export const hiddenScore = (app: string, commit: string, setup: string[][], input: string, features: Feature[]) =>
  copy(app, commit, async (cwd): Promise<Score | { error: string }> => {
    try {
      for (const argv of setup) await sandboxed(cwd, argv, [])
      const text = await sandboxed(cwd, [process.execPath, join(input, scorer), cwd], [])
      let value: unknown
      try {
        value = JSON.parse(text)
      } catch {
        value = JSON.parse(text.split('\n').at(-1)!)
      }
      const score = scored.parse(value)
      const missing = features.filter((f) => !Object.hasOwn(score.features, f.id))
      if (missing.length) throw Error('The score says nothing about ' + missing.map((f) => f.id).join(', '))
      return score
    } catch (error) {
      return { error: problem(error) }
    }
  })
