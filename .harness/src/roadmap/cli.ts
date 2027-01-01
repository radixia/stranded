import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface, type Interface } from 'node:readline'
import { setTimeout as sleep } from 'node:timers/promises'
import { configure, dir, roadmap, roadmapSettings, type Config, type Settings } from '../config.js'
import { git } from '../git.js'
import { discard, temp } from '../process.js'
import { approvedRecords, needsTerminal, skip } from '../planning.js'
import { isCore } from '../roles.js'
import { compare, renderComparison } from './compare.js'
import { Engine, Halt, type Deps, type Worker } from './engine.js'
import { readJournal } from './journal.js'
import { plain, readRoadmap } from './model.js'
import { demoFeatures, demoRepository, simulatedWorker } from './simulate.js'
import { fold, longestChain, summary, type FeatureState, type Recorded, type State, type Summary } from './state.js'

export const usage = `stranded roadmap run FILE [--merge] [--repo PATH] [--profile NAME] [--skip-planning]
stranded roadmap resume [RUN] [--retry FEATURE]
stranded roadmap status [RUN] [--json]
stranded roadmap compare RUN BASELINE [--json]     Cost and landed share of two runs of the same roadmap
stranded roadmap demo [FEATURES] [--agents N] [--open N]     Simulated agents, no model calls`

const runs = join(dir, '.runs')
const file = (run: string, folder = runs) => join(folder, run, 'journal.jsonl')
const time = (ms: number) => {
  const s = Math.round(ms / 1000)
  return s < 90 ? s + ' s' : s < 5400 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h'
}

// A crash before the first event leaves a journal without one, and nothing to continue.
const begun = (path: string) => readFileSync(path).includes('\n')
export function latest(open: boolean, folder = runs) {
  const at = (run: string) => file(run, folder)
  const all = existsSync(folder) ? readdirSync(folder).filter((r) => existsSync(at(r)) && begun(at(r))) : []
  all.sort((a, b) => statSync(at(b)).mtimeMs - statSync(at(a)).mtimeMs)
  const found = open ? all.find((r) => fold(readJournal(at(r)).events).outcome !== 'complete') : all[0]
  if (!found) throw Error(open ? 'No unfinished roadmap run' : 'No roadmap run yet')
  return found
}

const chainLine = (chain: string[], total: number) =>
  'Longest chain of dependencies: ' + chain.length + ' of ' + total + ' features' +
  (chain.length > 1 ? ', which can only land one after the other: ' + (chain.length > 8 ? [...chain.slice(0, 4), '…', ...chain.slice(-3)] : chain).join(' → ') : '')

// Why a feature failed, on one line. The last problem starts on a line of its own.
const why = (detail: string) => {
  const [first, ...rest] = plain(detail).split('\n').map((line) => line.trim()).filter(Boolean)
  return (first?.endsWith(':') ? [first, rest.slice(0, 3).join(' / ')].join(' ') : first ?? '').slice(0, 300)
}

export function render(s: Summary) {
  const left = s.total - s.landed - s.failed - s.rejected - s.blocked
  const lines = [
    s.name + ' (' + s.run + '): ' + s.outcome + (s.detail ? '. ' + plain(s.detail) : ''),
    s.landed + ' of ' + s.total + ' landed' +
      [[left, 'to do'], [s.failed, 'failed'], [s.rejected, 'rejected'], [s.blocked, 'blocked']]
        .filter(([n]) => n).map(([n, what]) => ', ' + n + ' ' + what).join(''),
    'Time ' + time(s.elapsedMs) + ', of which waiting for people ' + time(s.humanMs) + '. Peak ' + s.peakAgents +
      ' agents (' + Object.entries(s.peakByRole).map(([role, n]) => role + ' ' + n).join(', ') +
      ') and ' + s.peakOpenFeatures + ' open features. ' + s.agentSteps + ' agent steps. ' + (s.agentSteps && s.unpricedSteps === s.agentSteps ? 'Cost unknown'
        : 'Cost $' + s.spentUsd.toFixed(2) +
          (s.estimatedSteps ? ', of which $' + s.estimatedUsd.toFixed(2) + ' for ' + s.estimatedSteps + ' steps is only your estimate' : '') + (s.unpricedSteps ? ' plus ' + s.unpricedSteps + ' steps of unknown cost' : '')),
    ...(s.landed
      ? [
          'Cost per landed feature ' + (s.costPerLandedUsd === null ? 'unknown' : '$' + s.costPerLandedUsd.toFixed(2)),
          'Time in the landing queue: median ' + time(s.queue.medianMs) + ', 90% within ' + time(s.queue.p90Ms) + ', longest ' +
            time(s.queue.maxMs) + '. Something was waiting to land for ' + Math.round(s.queue.share * 100) + '% of the run',
        ]
      : []),
    ...(s.landingChecks
      ? [
          s.landingChecks + ' landing checks, ' + s.discardedChecks + ' discarded because an earlier candidate failed' +
            (s.discardedReviews ? ', with ' + s.discardedReviews + ' paid reviews' : ''),
        ]
      : []),
    ...(s.idleForDependenciesMs ? ['Free agents while features waited for others to land: ' + time(s.idleForDependenciesMs) + ' of agent time'] : []),
    chainLine(s.longestChain, s.total),
    ...(Object.keys(s.testFiles).length ? ['Test files written by separate agents: ' + Object.entries(s.testFiles).map(([role, n]) => role + ' ' + n).join(', ')] : []),
    ...s.evaluations.map((e) => 'Evaluation ' + e.name + ': ' + plain(e.detail).split('\n')[0]),
    ...(s.evaluationRuns ? [s.evaluationRuns + ' runs of the product with its models' + (s.refusedVersions ? '. ' + s.refusedVersions + ' versions were not good enough' : '')] : []),
    ...(s.records ? [s.records.length ? 'Approved records: ' + s.records.map((path) => path.match(/(?:PRD|ADR)-\d+/)?.[0] ?? path).join(', ')
      : 'Built without approved PRDs or ADRs, because planning was skipped'] : []),
    'Branch ' + s.branch + ' at ' + s.tip.slice(0, 12) + (s.merged ? ', merged' : ''),
  ]
  for (const f of s.features)
    if (['failed', 'rejected', 'blocked'].includes(f.status))
      lines.push('  ' + f.status + '  ' + f.id + (f.detail ? '  ' + why(f.detail) : ''))
  const flaky = Object.entries(s.flakyChecks)
  if (flaky.length)
    lines.push('Unreliable checks, which failed and then passed on the same commit:', ...flaky.map(([command, n]) => '  ' + n + ' × ' + plain(command).split('\n')[0].slice(0, 160)))
  const patches = s.features.filter((f) => f.patch)
  if (patches.length) lines.push('Refused changes to protected files, for you to decide on:', ...patches.map((f) => '  ' + f.patch))
  if (s.notes.length)
    lines.push('Notes of reviewers, which did not stop anything:', ...s.notes.map((n) => '  ' + n.features.slice(0, 3).join(', ') + ': ' + plain(n.note).replace(/\s+/g, ' ').slice(0, 300)))
  if (s.unclearScreens.length)
    lines.push('Pages that may differ from their mockups, for you to decide on:', ...s.unclearScreens.flatMap((u) => ['  ' + plain(u.text).split('\n')[0].slice(0, 300), '    ' + u.names.join(', ') + ', in screens/' + u.commit + ' in the folder of the run']))
  return lines.join('\n')
}

// Reads answers line by line, and holds progress messages back while a question is open.
export class Console {
  constructor(private readonly input: NodeJS.ReadableStream = process.stdin) {}
  private readonly lines: string[] = []
  private readonly held: string[] = []
  private reader?: Interface
  private closed = false
  private asking?: () => void
  log(text: string) {
    if (this.asking) this.held.push(text)
    else console.log(text)
  }
  approve = async (f: FeatureState) => {
    if (!this.reader) {
      this.reader = createInterface({ input: this.input })
      this.reader.on('line', (line) => (this.lines.push(line), this.asking?.()))
      this.reader.on('close', () => ((this.closed = true), this.asking?.()))
    }
    // Lines that arrived earlier answer a text nobody had seen. Let the terminal deliver them, then drop them.
    await sleep(100)
    this.lines.length = 0
    console.log('\n--- ' + f.id + ': ' + f.title + '\n' + f.text + '\n---')
    process.stdout.write('Approve this specification? [y/N] ')
    while (!this.lines.length && !this.closed) await new Promise<void>((r) => (this.asking = r))
    this.asking = undefined
    const answer = this.lines.shift()
    process.stdout.write('\n')
    for (const text of this.held.splice(0)) console.log(text)
    // Closing the input is not an answer.
    return answer === undefined ? undefined : answer.trim().toLowerCase() === 'y'
  }
  close = () => this.reader?.close()
}

function progress(log: (text: string) => void) {
  return (event: Recorded, state: State) => {
    const landed = [...state.features.values()].filter((f) => f.status === 'landed').length
    if (event.type === 'run.started') log('Run ' + event.run + ' on branch ' + event.branch)
    if (event.type === 'packages.prepared')
      log(event.way === 'each' ? 'Every checkout installs its own packages: ' + plain(event.reason ?? '') : 'Packages installed once, ' + (event.way === 'layers' ? 'with a private layer for every checkout' : 'and copied to every checkout'))
    if (event.type === 'base.checked') log('Checks pass on the starting commit (' + time(event.ms) + ')')
    if (event.type === 'tests.sealed') log('· ' + event.feature + ': ' + event.role + ' wrote ' + Object.keys(event.files).length + ' files that its developer does not see')
    if (event.type === 'evaluation.decided') log((event.pass ? '· ' : '↻ ') + 'evaluation ' + event.evaluation + ': ' + plain(event.detail).split('\n')[0])
    if (event.type === 'judge.measured') log('· the judge ' + event.judge + ' agrees with ' + event.agreed + ' of ' + event.total + ' verdicts of a person')
    if (event.type === 'work.failed') log('↻ ' + event.feature + ': ' + event.kind + ' failed on ' + event.route)
    if (event.type === 'feature.queued') log('· ' + event.feature + ' is ready to land')
    if (event.type === 'landing.split') log('÷ ' + event.features.length + ' features fail together (' + event.kind + '). Trying them in halves')
    if (event.type === 'check.flaky') log('? ' + plain(event.command).split('\n')[0].slice(0, 160) + ' failed and then passed on the same commit (' + event.features.join(', ') + ')')
    if (event.type === 'landing.discarded') log('× ' + event.features.join(', ') + ' will be checked again, because an earlier candidate failed')
    if (event.type === 'landing.returned') log('← ' + event.feature + ' goes back to its developer: ' + event.kind)
    if (event.type === 'landing.landed' && event.features.length) log('✓ ' + event.features.join(', ') + '  [' + landed + '/' + state.features.size + ']')
    if (event.type === 'feature.failed') log('✗ ' + event.feature + ': ' + why(event.detail))
  }
}

async function drive(engine: Engine, screen: Console, lasting = true) {
  const stop = () => {
    // A second interrupt ends the process at once. The journal makes that safe too.
    process.once('SIGINT', () => process.exit(130))
    screen.log('Stopping. Recorded work is kept, and resume continues from there. Press Ctrl+C again to stop now.')
    engine.halt(new Halt('Stopped by the user'))
    screen.close()
  }
  process.once('SIGINT', stop)
  try {
    const result = await engine.run()
    console.log('\n' + render(result))
    if (result.outcome !== 'complete') {
      if (lasting) console.log('Continue with: stranded roadmap resume ' + result.run)
      process.exitCode = 1
    }
    return result
  } finally {
    process.off('SIGINT', stop)
    screen.close()
  }
}

export async function roadmapMain(args: string[], worker: (config: Config, settings: Settings) => Worker) {
  const [command, ...given] = args
  if (!command || args.includes('--help')) return console.log(usage)
  const take = (flag: string, value = true) => {
    const found: string[] = []
    for (let i; (i = given.indexOf(flag)) >= 0; ) found.push(given.splice(i, value ? 2 : 1)[1] ?? '')
    return found
  }
  const retry = take('--retry')
  const json = take('--json', false).length > 0
  const agents = Number(take('--agents')[0] ?? 0)
  const open = Number(take('--open')[0] ?? 0)
  const skipped = command === 'run' && take(skip, false).length > 0
  const screen = new Console()
  const deps = (config: Config, settings: Settings): Deps => ({
    worker: worker(config, settings), watch: progress((text) => screen.log(text)),
    // Without a terminal, resume goes on with what is approved and pauses at the first question.
    approve: process.stdin.isTTY ? screen.approve : async () => undefined,
  })
  if (command === 'status') {
    const state = summary(fold(readJournal(file(given[0] ?? latest(false))).events))
    return console.log(json ? JSON.stringify(state, null, 2) : render(state))
  }
  if (command === 'compare') {
    if (given.length !== 2) throw Error('Usage: stranded roadmap compare RUN BASELINE [--json]')
    const [run, baseline] = given.map((name) => {
      if (!existsSync(file(name))) throw Error('Unknown run ' + name)
      return readJournal(file(name)).events
    })
    const result = compare(run, baseline)
    return console.log(json ? JSON.stringify(result, null, 2) : plain(renderComparison(result)))
  }
  if (command === 'demo') {
    const repo = temp('stranded-demo-')
    try {
      await demoRepository(repo)
      const count = Number(given[0] ?? 8)
      if (!Number.isInteger(count) || count < 1 || count > 1000) throw Error('Give a number of features from 1 to 1000')
      const config = { ...configure(['--repo', repo]), setup: [] }
      const sample = roadmapSettings({ ...config, roadmap: roadmap.parse({ testCheck: false }) })
      const settings = {
        ...sample, roles: Object.fromEntries(Object.entries(sample.roles).filter(([id]) => isCore(id)).map(([id, r]) => [id, { ...r, agents: undefined, writes: undefined }])), agents: agents || count, openFeatures: open || undefined, checks: 4,
        developer: [['npm', 'test']], landing: [['npm', 'test']],
      }
      const cheap = { runner: 'headless' as const, cli: 'claude' as const, model: 'simulated' }
      settings.routes = {
        architect: [{ ...cheap, name: 'cheap', cost: 0.01 }],
        developer: [{ ...cheap, name: 'cheap', cost: 0.01 }, { ...cheap, name: 'strong', cost: 0.1 }],
        reviewer: [{ ...cheap, name: 'strong', cost: 0.02 }],
      }
      console.log('Sample project, simulated agents and invented prices. The checks, sandbox and Git are real.')
      const engine = await Engine.start(config, settings, 'Demo', demoFeatures(count), runs, {
        worker: simulatedWorker({ ms: 1500 }), approve: async () => true, watch: progress(console.log),
      })
      await drive(engine, screen, false)
      console.log('\n' + (await git(repo, 'log', '--oneline', '--first-parent', '-12', engine.state.branch)))
    } finally {
      discard(repo)
    }
    return
  }
  const config = configure(given)
  const settings = roadmapSettings(config)
  if (['run', 'resume'].includes(command) && settings.budgetUsd === undefined)
    throw Error('Set a spending limit first: budgetUsd, and a cost for every route, in the roadmap section of harness.yaml')
  if (command === 'run') {
    if (!config.requirement) throw Error(usage)
    const path = resolve(process.env.INIT_CWD || process.cwd(), config.requirement)
    const plan = readRoadmap(readFileSync(path, 'utf8'))
    console.log(chainLine(longestChain(plan.features), plan.features.length))
    if (!Object.values(settings.roles).some((r) => r.steps[0] === 'test'))
      console.log('Every developer writes the tests of their own feature, because testCheck is false or no role that writes tests is turned on')
    await drive(await Engine.start(config, settings, plan.name, plan.features, runs, deps(config, settings),
      async (base) => {
        const records = skipped ? [] : await approvedRecords(config.repo, base, plan)
        needsTerminal('Approving a specification')
        return records
      }), screen)
  } else if (command === 'resume') {
    const run = config.requirement || latest(true)
    if (!existsSync(file(run))) throw Error('Unknown run ' + run)
    await drive(Engine.resume(config, settings, run, runs, retry, deps(config, settings)), screen)
  } else throw Error(usage)
}
