// One run of the product on one scenario, and what the runs so far say about a version.
import { randomBytes, randomInt } from 'node:crypto'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { clip, discard, fenced, run, temp } from '../process.js'
import { allowed, criticalRuns, decide, grade, interval, question, short, verdictOf, violation, type Evaluation, type Scenario, type Tally } from './evaluations.js'
import type { Relay } from './relay.js'
import type { State, Tried } from './state.js'

// What a run or a question came to. Without a value it does not count, because the service failed and not the product.
export type Paid<T> = { cost: number; guessed: boolean; value?: T; why?: string }
export async function ask(relay: Relay, model: string, limit: number, text: string, input: unknown, output: string): Promise<Paid<boolean>> {
  const session = relay.session(limit)
  let value: boolean | undefined
  let why: string | undefined
  try {
    value = verdictOf(await session.ask(model, question(text, input, output, randomBytes(8).toString('hex'))))
  } catch (error) {
    why = (error as Error).message
  }
  await session.end()
  const { spent, guessed, calls, refused } = session.seen
  const fault = calls.find((c) => c.fault)?.fault
  // Refused by the relay, or by the service for what was in the question. Trying again would change nothing.
  if (value === undefined && !fault) return { cost: spent, guessed: guessed > 0, value: false, why: refused[0] ?? why }
  return { cost: spent, guessed: guessed > 0, value: fault ? undefined : value, why: fault ?? why }
}

export type Seen = { pass: boolean; reason?: string; observed?: string }
// The product gets the input, the address of the relay and nothing else. It cannot write to its checkout, so no
// run can leave anything to the next one.
export async function attempt(cwd: string, e: Evaluation, scenario: Scenario, relay: Relay, hide: string[]) {
  const scratch = temp()
  const session = relay.session(e.maxCost, scenario.tools)
  let output = ''
  let crash: string | undefined
  let late = false
  const stop = new AbortController()
  const begin = Date.now()
  // Its own time. How long the models take says nothing about the product.
  const clock = setInterval(() => {
    if (Date.now() - begin - session.waited() < e.timeout * 1000) return
    late = true
    stop.abort()
  }, 200)
  try {
    const file = join(scratch, 'scenario.json')
    writeFileSync(file, JSON.stringify(scenario.input ?? null))
    const job = fenced(cwd, scratch, e.run, false, hide)
    const near = [job.env.NO_PROXY ?? job.env.no_proxy, '127.0.0.1', 'localhost'].filter(Boolean).join(',')
    Object.assign(job.env, session.env, { SCENARIO_FILE: file, NO_PROXY: near, no_proxy: near })
    output = await run(job, e.timeout * 1000 + 7_200_000, undefined, {
      signal: stop.signal,
      // What it wrote before it failed counts too.
      failed: (message, { stdout }) => { output = stdout.trim(); return Error(message) },
    })
  } catch (error) {
    crash = late ? 'it took more than ' + e.timeout + ' seconds, without the time that the models took' : (error as Error).message
  } finally {
    clearInterval(clock)
    await session.end()
    discard(scratch)
  }
  const { spent, guessed, calls, tools, refused, broken } = session.seen
  const paid = { cost: spent, guessed: guessed > 0 }
  const fault = calls.find((c) => c.fault)?.fault
  // What may never happen counts, whatever failed later.
  const wrong = broken ?? violation(scenario, output, tools)
  let judged: Paid<boolean> | undefined
  const result: Paid<Seen> = await (async () => {
    if (wrong) return { ...paid, value: { pass: false, reason: wrong } }
    // The service failed during this run. It does not count, whatever came out.
    if (fault) return { ...paid, why: fault }
    if (crash !== undefined)
      return { ...paid, value: { pass: false, reason: 'it ended with an error' + (refused.length ? ', after this was refused: ' + refused[0] : '') + ': ' + clip(crash, 600) } }
    const value = await grade(scenario, output, tools, async (text, input, answer) => {
      judged = await ask(relay, e.judge!.model, e.maxCost - spent, text, input, answer)
      paid.cost += judged.cost
      paid.guessed ||= judged.guessed
      return !!judged.value
    })
    if (judged && judged.value === undefined) return { ...paid, why: judged.why }
    if (judged?.why) value.reason = 'the judge could not be asked: ' + judged.why
    return { ...paid, value }
  })()
  if (result.value && !result.value.pass)
    result.value.observed = (crash === undefined ? 'its output was ' + short(output || '(empty)') : 'it ended with an error: ' + clip(crash, 300)) +
      '. ' + (tools.length ? 'It called ' + tools.slice(0, 5).map((t) => t.tool + ' with ' + short(t.args)).join('; ') : 'It called no tool')
  return { ...result, record: { scenario, output, error: crash, tools, refused, calls, judged, result: result.value, uncounted: result.why } }
}

const sum = (tallies: Tally[]): Tally => tallies.reduce((a, b) => ({ good: a.good + b.good, runs: a.runs + b.runs }), { good: 0, runs: 0 })
const rated = (tried?: Tried) => Object.entries(tried?.scenarios ?? {}).filter(([, t]) => !t.critical)
export const total = (tried?: Tried) => sum(rated(tried).map(([, t]) => t))

// What is known by now, or the scenarios to run next. The critical ones go first. The others are drawn at random,
// because that is what makes the confidence true.
export function conclude(e: Evaluation, state: State, key: string): { pass: boolean } | { next: () => Scenario[] } {
  const tried = state.tried[key]
  if (Object.values(tried?.scenarios ?? {}).some((t) => t.critical && t.good < t.runs)) return { pass: false }
  const needed = criticalRuns(e, placeOf(state, e, key))
  const open = e.scenarios.filter((s) => s.critical).flatMap((s) => Array.from({ length: Math.max(0, needed - (tried?.scenarios[s.id]?.runs ?? 0)) }, () => s))
  if (open.length) return { next: () => open }
  const others = e.scenarios.filter((s) => !s.critical)
  if (!others.length) return { pass: true }
  const old = rated(state.tried[state.current[e.name]])
  const now = Object.fromEntries(rated(tried))
  const both = old.filter(([id]) => now[id])
  const verdict = decide(e, total(tried), placeOf(state, e, key), both.length ? { old: sum(both.map(([, t]) => t)), now: sum(both.map(([id]) => now[id])) } : undefined)
  if (verdict) return { pass: verdict === 'pass' }
  return { next: () => Array.from({ length: 256 }, () => others[randomInt(others.length)]) }
}
const placeOf = (state: State, e: Evaluation, key: string) => state.tried[key]?.place ?? state.places[e.name] ?? 0

const percent = (rate: number) => Math.round(rate * 1000) / 10 + '%'
// For developers, unless `raw`. They learn what was observed in a scenario they cannot see, and not what was expected.
export function explain(e: Evaluation, state: State, key: string, pass: boolean, raw = false) {
  const tried = state.tried[key]
  const { good, runs } = total(tried)
  const [low, high] = interval(good, runs, allowed(e.confidence, placeOf(state, e, key)))
  const critical = Object.values(tried?.scenarios ?? {}).filter((t) => t.critical)
  const lines = [
    [
      runs ? good + ' of ' + runs + ' runs were right, ' + percent(good / runs) + '. The true rate is between ' + percent(low) + ' and ' + percent(high) + ', and more than ' + percent(e.threshold) + ' is needed' : '',
      critical.length ? sum(critical).good + ' of ' + sum(critical).runs + ' runs of critical scenarios were right, and all have to be' : '',
    ].filter(Boolean).join('. ') + '.',
  ]
  const old = state.current[e.name]
  if (!pass && old && old !== key) {
    const before = total(state.tried[old])
    if (before.runs) lines.push('The version in place had ' + percent(before.good / before.runs) + ', and a loss of up to ' + percent(e.margin) + ' is accepted.')
  }
  if (!pass) {
    // One example for each scenario, critical ones first.
    const seen = new Map((tried?.bad ?? []).map((b) => [b.scenario, b]))
    const known = new Map(e.scenarios.map((s) => [s.id, s]))
    const bad = [...seen.values()].sort((a, b) => Number(!!known.get(b.scenario)?.critical) - Number(!!known.get(a.scenario)?.critical))
    for (const { scenario, reason, observed } of bad.slice(0, 6)) {
      const { hidden, critical } = known.get(scenario) ?? {}
      lines.push('- ' + (critical ? 'Critical: ' : '') + (hidden && !raw ? 'in a scenario for ' + hidden + ' that you cannot see, ' + observed : scenario + ': ' + reason))
    }
  }
  return { good, runs, low, high, detail: clip(lines.join('\n'), 3000) }
}
