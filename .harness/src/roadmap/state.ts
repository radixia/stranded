import type { Usage } from '../process.js'
export type { Usage }
import type { Feature } from './model.js'

// Where the cost of a call comes from: its runner, its tokens and a price, or only the `cost` in the settings.
export type Source = 'reported' | 'computed' | 'estimated'
export type Kind = 'checks' | 'evaluation' | 'review' | 'guard' | 'conflict'
export type StepRole = string
// The version of the journal format. Raise it when an older reader would misunderstand a new journal.
export const format = 3
// The role of runs of the product and of questions to its judge. They cost money and are no agents of this run.
export const evaluation = 'evaluation'
// One run of a scenario on one version, or the price of a question. Without `pass` it does not count.
export type Sample = { key: string; scenario?: string; critical?: boolean; pass?: boolean; reason?: string; observed?: string }
export type Tried = { evaluation: string; place: number; spent: number; lost: number; scenarios: Record<string, { good: number; runs: number; critical: boolean }>; bad: { scenario: string; reason: string; observed?: string }[] }
export type Verdict = { evaluation: string; key: string; pass: boolean; good: number; runs: number; low: number; high: number; detail: string }
// Everything that matters to a run is one of these facts. State is only ever derived from them.
// All places for agents, those only a developer can take if each role has its own, and the most open features.
type Capacity = { agents?: number; developers?: number; openFeatures?: number }
// The version of each role's file, by its SHA-256.
type Roles = { roles?: Record<string, string> }
export type Event =
  | { type: 'run.started'; v?: number; run: string; name: string; base: string; branch: string; merge: boolean; records?: string[]; features: Feature[] } & Capacity & Roles
  | { type: 'run.resumed'; cut: number; unpriced?: number } & Capacity & Roles
  | { type: 'base.checked'; ms: number }
  | { type: 'packages.prepared'; way: 'layers' | 'copies' | 'each'; reason?: string }
  | { type: 'step.started'; step: number; role: StepRole; route: string; features: string[]; cost?: number }
  | { type: 'step.finished'; step: number; ms: number; cost?: number; source?: Source; usage?: Usage; error?: string; sample?: Sample }
  | { type: 'spec.proposed'; feature: string; text: string; sha: string }
  | { type: 'spec.asked'; feature: string }
  | { type: 'spec.decided'; feature: string; sha: string; approved: boolean }
  | { type: 'work.recorded'; feature: string; revision: string; base: string }
  // It conflicts with what landed, and its developer resolves that next. Others that conflict there wait.
  | { type: 'work.resolving'; feature: string; files: string[] }
  // Tests that developers do not see: what each file holds, by its SHA-256, and what runs them.
  | { type: 'tests.sealed'; feature: string; role: string; check: string[]; files: Record<string, string> }
  // This commit has the tests that other agents wrote for it, with the number of test files of each role.
  | { type: 'tests.written'; feature: string; revision: string; files: Record<string, number> }
  // Pairs of page and mockup, by the hash of both pictures, that a reviewer accepted or left to the owner.
  | { type: 'screens.reviewed'; commit: string; pairs: string[]; unclear?: string; names?: string[] }
  // Whether one version of the product is good enough. It holds for every commit with the same files.
  | ({ type: 'evaluation.decided'; commit: string } & Verdict)
  // How often the judge agreed with a person, on examples that pass and on those that do not.
  | { type: 'judge.measured'; judge: string; agreed: number; total: number; ok: boolean }
  | { type: 'work.failed'; feature: string; kind: Kind; route: string; detail: string; patch?: string }
  | { type: 'feature.queued'; feature: string; revision: string; base: string; route: string }
  // One run of setup and the landing checks on one commit. Without a command, everything passed.
  | { type: 'landing.checked'; candidate: string; onto: string; features: string[]; ms: number; command?: string }
  // This command failed and then passed on the same commit.
  | { type: 'check.flaky'; commit: string; features: string[]; command: string; detail: string }
  // A candidate built on another one that did not land.
  | { type: 'landing.discarded'; candidate: string; onto: string; features: string[]; checked: boolean; reviewed: boolean }
  | { type: 'landing.split'; onto: string; features: string[]; kind: Kind; detail: string }
  | { type: 'landing.returned'; feature: string; onto: string; kind: Kind; detail: string; files?: string[] }
  | { type: 'landing.prepared'; candidate: string; onto: string; features: string[] }
  | { type: 'landing.landed'; candidate: string; onto: string; features: string[] }
  | { type: 'review.noted'; commit: string; features: string[]; notes: string[] }
  | { type: 'feature.failed'; feature: string; detail: string }
  | { type: 'feature.retried'; feature: string }
  | { type: 'run.finished'; outcome: 'complete' | 'incomplete' | 'paused'; detail: string; merged?: string }
export type Recorded = Event & { seq: number; at: number }

export type Status = 'waiting' | 'proposed' | 'approved' | 'queued' | 'landed' | 'failed' | 'rejected'
export type FeatureState = Feature & {
  status: Status
  text?: string
  sha?: string
  approved?: boolean
  // The last recorded commit still needs its checks.
  unchecked?: boolean
  route?: string
  revision?: string
  sealed?: Record<string, { check: string[]; files: Record<string, string> }>
  // The last commit that has the tests of other agents, and how many files each wrote.
  tested?: string
  testFiles?: Record<string, number>
  base?: string
  feedback?: string
  // Why reviewers refused it so far, oldest first.
  refusals?: string[]
  // Files this feature is resolving a conflict in. Others that conflict there wait for it.
  resolving?: string[]
  returns: number
  // Changes to protected files that a worker wanted, for a person to decide on.
  patch?: string
  failures: Record<string, number>
  attempts: number
  detail?: string
  // When it entered the queue, and the time it has spent there. It can enter more than once.
  queuedAt?: number
  queuedMs: number
  landedAt?: number
}
export type Score = {
  tries: number
  passes: number
  calls: number
  spent: number
  // The most expensive call so far, including failed ones.
  most: number
  // Finished calls with a measured cost, and those booked at the estimate. A refused call is neither.
  priced: number
  estimated: number
}
export type State = {
  run: string
  name: string
  base: string
  branch: string
  merge: boolean
  tip: string
  baseChecked: boolean
  features: Map<string, FeatureState>
  screens: Set<string>
  unclear: { commit: string; text: string; names: string[] }[]
  // What reviewers accepted but want the owner to know.
  notes: { features: string[]; note: string }[]
  // By version: everything it did so far, and what was decided. More runs add up, and none replaces another.
  tried: Record<string, Tried>
  verdicts: Record<string, Verdict>
  // Versions tried since the last one that landed, by evaluation.
  places: Record<string, number>
  evaluated: Map<string, Record<string, string>>
  // The version that is in place, by evaluation.
  current: Record<string, string>
  judges: Record<string, boolean>
  // Steps that were no agents of this run.
  runs: number
  queue: string[]
  prepared?: { candidate: string; onto: string; features: string[] }
  steps: number
  active: Map<number, { role: StepRole; route: string; features: string[]; cost?: number }>
  peak: number
  peaks: Record<StepRole, number>
  // Features between their first developer step and landing or failing.
  open: Set<string>
  peakOpen: number
  // Approved PRDs and ADRs. Empty if planning was skipped, and unknown in older runs.
  records?: string[]
  spent: number
  // Agent calls whose price nobody reported. Never shown as free.
  unpriced: number
  // The part of `spent` that nobody measured.
  estimated: { steps: number; usd: number }
  scores: Record<string, Score>
  landings: number
  splits: number
  returns: number
  // Commits with a recorded passing run of the landing checks.
  passed: Set<string>
  landingChecks: number
  discardedChecks: number
  discardedReviews: number
  flaky: Record<string, number>
  seq: number
  startedAt: number
  updatedAt: number
  // Time when at least one question was open and no agent was busy, plus the total question time.
  asked?: number
  humanMs: number
  downMs: number
  // Time with something in the queue, and agent time that went unused while features waited for others to land.
  queueMs: number
  capacity: Capacity
  idleMs: number
  outcome?: 'complete' | 'incomplete' | 'paused'
  detail?: string
  merged?: string
}

export function fold(events: Recorded[]) {
  if (events[0]?.type !== 'run.started') throw Error('The journal has no start')
  const state = {} as State
  for (const event of events) apply(state, event)
  return state
}

const score = (state: State, route: string) =>
  (state.scores[route] ??= { tries: 0, passes: 0, calls: 0, spent: 0, most: 0, priced: 0, estimated: 0 })

const leave = (f: FeatureState, at: number) => {
  f.queuedMs += at - (f.queuedAt ?? at)
  delete f.queuedAt
}
const agentsOf = (state: State) => [...state.active.values()].filter((s) => s.role !== evaluation)
// Account for the time since the previous event, while nothing changed.
function pass(state: State, ms: number) {
  if (state.queue.length) state.queueMs += ms
  const { agents = 0, developers, openFeatures = Infinity } = state.capacity
  const busy = agentsOf(state).filter((s) => developers === undefined || s.role === 'developer').length
  const free = Math.min((developers ?? agents) - busy, openFeatures - state.open.size)
  if (!ms || free <= 0) return
  let held = 0
  for (const f of state.features.values())
    if (f.status === 'approved' && !lost(state, f) && f.dependsOn.some((d) => state.features.get(d)!.status !== 'landed')) held++
  state.idleMs += ms * Math.min(free, held)
}

function sampled(state: State, name: string, { key, scenario, critical = false, pass, reason, observed }: Sample, cost: number) {
  const tried = (state.tried[key] ??= { evaluation: name, place: (state.places[name] = (state.places[name] ?? 0) + 1) - 1, spent: 0, lost: 0, scenarios: {}, bad: [] })
  // Runs that the service spoiled cost money too, but say nothing about the version.
  if (pass === undefined) tried.lost += cost
  else tried.spent += cost
  if (scenario === undefined || pass === undefined) return
  const tally = (tried.scenarios[scenario] ??= { good: 0, runs: 0, critical })
  tally.runs++
  if (pass) tally.good++
  else tried.bad.push({ scenario, reason: reason ?? '', observed })
}
// What landed is what later versions are compared with.
function settle(state: State, commit: string) {
  for (const [name, key] of Object.entries(state.evaluated.get(commit) ?? {})) {
    state.current[name] = key
    state.places[name] = 0
  }
}

export function apply(state: State, event: Recorded) {
  const feature = (name: string) => {
    const found = state.features.get(name)
    if (!found) throw Error('Journal names an unknown feature: ' + name)
    return found
  }
  const previous = state.updatedAt
  if (event.type !== 'run.started' && event.type !== 'run.resumed') pass(state, event.at - previous)
  state.updatedAt = event.at
  state.seq = event.seq
  switch (event.type) {
    case 'run.started':
      Object.assign(state, {
        run: event.run, name: event.name, base: event.base, branch: event.branch, merge: event.merge,
        tip: event.base, baseChecked: false, queue: [], steps: 0, active: new Map(), peak: 0, peaks: {}, open: new Set(), peakOpen: 0, records: event.records, spent: 0, unpriced: 0, estimated: { steps: 0, usd: 0 },
        scores: {}, landings: 0, splits: 0, returns: 0, startedAt: event.at, humanMs: 0, downMs: 0,
        passed: new Set(), landingChecks: 0, discardedChecks: 0, discardedReviews: 0, flaky: {}, queueMs: 0, idleMs: 0,
        capacity: { agents: event.agents, developers: event.developers, openFeatures: event.openFeatures },
        screens: new Set(), unclear: [], notes: [], tried: {}, verdicts: {}, places: {}, evaluated: new Map(), current: {}, judges: {}, runs: 0,
        features: new Map(event.features.map((f) => [f.id, { ...f, status: 'waiting', failures: {}, attempts: 0, returns: 0, queuedMs: 0 }])),
      })
      break
    case 'run.resumed':
      state.downMs += event.at - previous
      state.capacity = { agents: event.agents, developers: event.developers, openFeatures: event.openFeatures }
      for (const f of state.features.values()) if (f.queuedAt) f.queuedAt += event.at - previous
      // Calls that a crash cut off may have been billed.
      state.spent += event.cut
      state.estimated.steps += state.active.size - (event.unpriced ?? 0)
      state.estimated.usd += event.cut
      state.unpriced += event.unpriced ?? 0
      state.active.clear()
      delete state.asked
      delete state.outcome
      delete state.detail
      break
    case 'base.checked':
      state.baseChecked = true
      settle(state, state.base)
      break
    case 'step.started':
      state.steps = event.step
      state.active.set(event.step, event)
      if (event.role === evaluation) {
        state.runs++
        break
      }
      state.peak = Math.max(state.peak, agentsOf(state).length)
      state.peaks[event.role] = Math.max(state.peaks[event.role] ?? 0, [...state.active.values()].filter((s) => s.role === event.role).length)
      if (event.role === 'developer') for (const name of event.features) state.open.add(name)
      state.peakOpen = Math.max(state.peakOpen, state.open.size)
      break
    case 'step.finished': {
      const step = state.active.get(event.step)
      state.active.delete(event.step)
      state.spent += event.cost ?? 0
      if (event.cost === undefined) state.unpriced++
      if (event.sample && step) sampled(state, step.route, event.sample, event.cost ?? 0)
      if (step && event.cost !== undefined) {
        const s = score(state, step.role + ':' + step.route)
        s.most = Math.max(s.most, event.cost)
        // Journals from before this was recorded cannot tell, unless the runner gave the amount.
        const source = event.source ?? (event.usage?.costUsd === undefined ? 'estimated' : 'reported')
        if (source === 'estimated') {
          state.estimated.steps++
          state.estimated.usd += event.cost
          if (!event.error) s.estimated++
        } else if (!event.error || event.cost) s.priced++
        if (!event.error) {
          s.calls++
          s.spent += event.cost
        }
      }
      break
    }
    case 'spec.proposed':
      Object.assign(feature(event.feature), { status: 'proposed', text: event.text, sha: event.sha })
      break
    case 'spec.asked':
      state.asked = event.at
      break
    case 'spec.decided': {
      const f = feature(event.feature)
      if (f.sha !== event.sha) throw Error('Approval of ' + f.id + ' is for a different text')
      f.status = event.approved ? 'approved' : 'rejected'
      f.approved = event.approved
      if (state.asked) state.humanMs += event.at - state.asked
      delete state.asked
      break
    }
    case 'work.recorded':
      Object.assign(feature(event.feature), { revision: event.revision, base: event.base, unchecked: true })
      break
    case 'work.resolving':
      feature(event.feature).resolving = event.files
      break
    case 'screens.reviewed':
      for (const sha of event.pairs) state.screens.add(sha)
      if (event.unclear) state.unclear.push({ commit: event.commit, text: event.unclear, names: event.names ?? [] })
      break
    case 'evaluation.decided':
      state.verdicts[event.key] = event
      state.evaluated.set(event.commit, { ...state.evaluated.get(event.commit), [event.evaluation]: event.key })
      break
    case 'judge.measured':
      state.judges[event.judge] = event.ok
      break
    case 'tests.sealed': {
      const f = feature(event.feature)
      f.sealed = { ...f.sealed, [event.role]: { check: event.check, files: event.files } }
      break
    }
    case 'tests.written':
      Object.assign(feature(event.feature), { tested: event.revision, testFiles: event.files })
      break
    case 'work.failed': {
      const f = feature(event.feature)
      f.feedback = event.detail
      if (event.kind === 'review') (f.refusals ??= []).push(event.detail)
      f.patch = event.patch ?? f.patch
      f.unchecked = false
      f.attempts++
      f.failures[event.route] = (f.failures[event.route] ?? 0) + 1
      score(state, 'developer:' + event.route).tries++
      break
    }
    case 'feature.queued': {
      const f = feature(event.feature)
      if (f.status !== 'approved') throw Error(f.id + ' was queued while ' + f.status)
      Object.assign(f, { status: 'queued', revision: event.revision, base: event.base, route: event.route, unchecked: false, queuedAt: event.at })
      delete f.feedback
      // Whoever resolved a conflict lands next, before the files change again.
      if (f.resolving) state.queue.unshift(f.id)
      else state.queue.push(f.id)
      const s = score(state, 'developer:' + event.route)
      s.tries++
      s.passes++
      break
    }
    case 'landing.checked':
      state.landingChecks++
      if (!event.command) state.passed.add(event.candidate)
      break
    case 'check.flaky':
      state.flaky[event.command] = (state.flaky[event.command] ?? 0) + 1
      break
    case 'landing.discarded':
      if (event.checked) state.discardedChecks++
      if (event.reviewed) state.discardedReviews++
      break
    case 'landing.split':
      state.splits++
      break
    case 'landing.returned': {
      const f = feature(event.feature)
      Object.assign(f, { status: 'approved', resolving: event.files, feedback: event.detail })
      f.returns++
      leave(f, event.at)
      // A conflict is nobody's fault. Anything else means the route's result was not good enough.
      if (event.kind !== 'conflict' && f.route) {
        f.failures[f.route] = (f.failures[f.route] ?? 0) + 1
        score(state, 'developer:' + f.route).passes--
      }
      state.queue = state.queue.filter((name) => name !== f.id)
      state.returns++
      break
    }
    case 'landing.prepared':
      state.prepared = event
      break
    case 'landing.landed':
      if (event.onto !== state.tip) throw Error('Landing does not follow the previous one')
      for (const name of event.features) {
        const f = feature(name)
        if (f.status !== 'queued') throw Error(name + ' landed while ' + f.status)
        Object.assign(f, { status: 'landed', landedAt: event.at })
        leave(f, event.at)
        state.open.delete(name)
      }
      state.queue = state.queue.filter((name) => !event.features.includes(name))
      state.tip = event.candidate
      settle(state, event.candidate)
      state.landings++
      delete state.prepared
      break
    case 'review.noted':
      for (const note of event.notes)
        if (!state.notes.some((n) => n.note === note)) state.notes.push({ features: event.features, note })
      break
    case 'feature.failed': {
      const f = feature(event.feature)
      // It was built and reviewed before, so a retry starts with its checks and not with its developer.
      if (f.status === 'queued') {
        leave(f, event.at)
        f.unchecked = true
      }
      Object.assign(f, { status: 'failed', detail: event.detail })
      state.open.delete(event.feature)
      state.queue = state.queue.filter((name) => name !== event.feature)
      break
    }
    case 'feature.retried': {
      const f = feature(event.feature)
      const status = f.approved ? 'approved' : f.text ? 'proposed' : 'waiting'
      Object.assign(f, { status, failures: {}, attempts: 0, returns: 0, detail: undefined, refusals: undefined })
      break
    }
    case 'run.finished':
      Object.assign(state, { outcome: event.outcome, detail: event.detail, merged: event.merged })
      break
  }
}

// Features that cannot land without a person: failed, rejected, or waiting for one that is.
type Reach = { seq: number; ids: Set<string>; needed: Map<string, FeatureState[]> }
const cache = new WeakMap<State, Reach>()
export function lost(state: State, f: FeatureState) {
  let known = cache.get(state)
  if (known?.seq !== state.seq) {
    const features = [...state.features.values()]
    const needed = known?.needed ?? new Map<string, FeatureState[]>()
    if (!known) for (const x of features) for (const d of x.dependsOn) needed.set(d, [...(needed.get(d) ?? []), x])
    const ids = new Set<string>()
    const open = features.filter((x) => x.status === 'failed' || x.status === 'rejected')
    for (let x; (x = open.pop()); )
      if (!ids.has(x.id)) {
        ids.add(x.id)
        open.push(...(needed.get(x.id) ?? []))
      }
    cache.set(state, (known = { seq: state.seq, ids, needed }))
  }
  return known!.ids.has(f.id)
}
export const settled = (state: State) =>
  [...state.features.values()].every((f) => f.status === 'landed' || lost(state, f))

export type Priced = { name: string; cost?: number }
// Expected price of a passing result when starting at each route and climbing after a failure.
// Unknown pass rates start at one half, so the cheapest route goes first until it proves poor.
export function choose(state: { scores: Record<string, Omit<Score, 'most' | 'priced' | 'estimated'>> }, role: StepRole, routes: Priced[], failures: Record<string, number>, climbAfter: number) {
  let first = 0
  routes.forEach((r, i) => {
    if ((failures[r.name] ?? 0) >= climbAfter) first = Math.min(i + 1, routes.length - 1)
  })
  let best = routes.length - 1
  let expected = Infinity
  let next = 0
  for (let i = routes.length - 1; i >= first; i--) {
    const s = state.scores[role + ':' + routes[i].name]
    const pass = ((s?.passes ?? 0) + 1) / ((s?.tries ?? 0) + 2)
    const cost = s?.calls && s.spent ? s.spent / s.calls : (routes[i].cost ?? i + 1)
    const price = i === routes.length - 1 ? cost / pass : cost + (1 - pass) * next
    next = price
    if (price <= expected) {
      best = i
      expected = price
    }
  }
  return best
}

// The features of the longest chain of dependencies, first to last. They can only land one after the other.
export function longestChain(features: Feature[]) {
  const known = new Map(features.map((f) => [f.id, f]))
  const chains = new Map<string, string[]>()
  const chain = (id: string): string[] => {
    const found = chains.get(id)
    if (found) return found
    const before = known.get(id)!.dependsOn.map(chain).reduce((a, b) => (b.length > a.length ? b : a), [])
    chains.set(id, [...before, id])
    return chains.get(id)!
  }
  return features.map((f) => chain(f.id)).reduce((a, b) => (b.length > a.length ? b : a), [])
}

export function summary(state: State) {
  const features = [...state.features.values()]
  const count = (test: (f: FeatureState) => boolean) => features.filter(test).length
  const waits = features.filter((f) => f.status === 'landed').map((f) => f.queuedMs).sort((a, b) => a - b)
  const tests: Record<string, number> = {}
  for (const f of features.filter((f) => f.status === 'landed'))
    for (const [role, n] of [...Object.entries(f.testFiles ?? {}), ...Object.entries(f.sealed ?? {}).map(([role, s]) => [role, Object.keys(s.files).length] as const)])
      tests[role] = (tests[role] ?? 0) + n
  const quantile = (q: number) => waits[Math.ceil(q * waits.length) - 1] ?? 0
  const elapsedMs = state.updatedAt - state.startedAt - state.downMs
  return {
    run: state.run,
    name: state.name,
    branch: state.branch,
    base: state.base,
    tip: state.tip,
    outcome: state.outcome ?? 'running',
    detail: state.detail,
    merged: state.merged,
    total: features.length,
    landed: waits.length,
    failed: count((f) => f.status === 'failed'),
    rejected: count((f) => f.status === 'rejected'),
    blocked: count((f) => !['failed', 'rejected'].includes(f.status) && lost(state, f)),
    elapsedMs,
    humanMs: state.humanMs,
    agentSteps: state.steps - state.runs,
    // Runs of the product with its models, and what is known of the version in place.
    evaluationRuns: Object.values(state.tried).flatMap((t) => Object.values(t.scenarios)).reduce((sum, t) => sum + t.runs, 0),
    evaluations: Object.entries(state.current).map(([name, key]) => ({ name, ...state.verdicts[key], spentUsd: state.tried[key]?.spent ?? 0 })),
    refusedVersions: Object.values(state.verdicts).filter((v) => !v.pass).length,
    peakAgents: state.peak,
    peakByRole: state.peaks,
    peakOpenFeatures: state.peakOpen,
    records: state.records,
    // Test files of landed features that agents other than their developers wrote.
    testFiles: tests,
    unclearScreens: state.unclear,
    notes: state.notes,
    landings: state.landings,
    splits: state.splits,
    returns: state.returns,
    // Time that landed features spent in the queue, and the part of the run in which the queue was not empty.
    queue: { medianMs: quantile(0.5), p90Ms: quantile(0.9), maxMs: quantile(1), share: elapsedMs ? state.queueMs / elapsedMs : 0 },
    // Agent time, so two free agents count twice. Unknown in runs that did not record the number of agents.
    idleForDependenciesMs: state.capacity.agents === undefined ? null : state.idleMs,
    longestChain: longestChain(features),
    landingChecks: state.landingChecks,
    discardedChecks: state.discardedChecks,
    discardedReviews: state.discardedReviews,
    flakyChecks: state.flaky,
    spentUsd: Number(state.spent.toFixed(4)),
    unpricedSteps: state.unpriced,
    estimatedSteps: state.estimated.steps,
    estimatedUsd: Number(state.estimated.usd.toFixed(4)),
    costPerLandedUsd: state.unpriced || !waits.length ? null : Number((state.spent / waits.length).toFixed(4)),
    routes: state.scores,
    features: features.map((f) => ({
      id: f.id, patch: f.patch,
      title: f.title,
      status: lost(state, f) && !['failed', 'rejected'].includes(f.status) ? 'blocked' : f.status,
      attempts: f.attempts,
      returns: f.returns,
      detail:
        f.detail ??
        (f.status !== 'rejected' && lost(state, f)
          ? 'Waits for ' + f.dependsOn.filter((d) => lost(state, state.features.get(d)!)).join(', ')
          : undefined),
    })),
  }
}
export type Summary = ReturnType<typeof summary>
