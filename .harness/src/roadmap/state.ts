import type { Feature } from './model.js'

export type Usage = { inputTokens: number; outputTokens: number; costUsd?: number }
export type Kind = 'checks' | 'review' | 'guard' | 'conflict'
export type StepRole = 'architect' | 'developer' | 'reviewer'
// Everything that matters to a run is one of these facts. State is only ever derived from them.
export type Event =
  | { type: 'run.started'; run: string; name: string; base: string; branch: string; merge: boolean; features: Feature[] }
  | { type: 'run.resumed'; cut: number; unpriced?: number }
  | { type: 'base.checked'; ms: number }
  | { type: 'step.started'; step: number; role: StepRole; route: string; features: string[] }
  | { type: 'step.finished'; step: number; ms: number; cost?: number; usage?: Usage; error?: string }
  | { type: 'spec.proposed'; feature: string; text: string; sha: string }
  | { type: 'spec.asked'; feature: string }
  | { type: 'spec.decided'; feature: string; sha: string; approved: boolean }
  | { type: 'work.recorded'; feature: string; revision: string; base: string }
  | { type: 'work.failed'; feature: string; kind: Kind; route: string; detail: string; patch?: string }
  | { type: 'feature.queued'; feature: string; revision: string; base: string; route: string }
  | { type: 'landing.split'; onto: string; features: string[]; kind: Kind; detail: string }
  | { type: 'landing.returned'; feature: string; onto: string; kind: Kind; detail: string; files?: string[] }
  | { type: 'landing.prepared'; candidate: string; onto: string; features: string[] }
  | { type: 'landing.landed'; candidate: string; onto: string; features: string[] }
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
  base?: string
  onto?: string
  feedback?: string
  // Files this feature is resolving a conflict in. Others that conflict there wait for it.
  resolving?: string[]
  returns: number
  // Changes to protected files that a worker wanted, for a person to decide on.
  patch?: string
  failures: Record<string, number>
  attempts: number
  detail?: string
  landedAt?: number
}
export type Score = {
  tries: number
  passes: number
  calls: number
  spent: number
  // The most expensive call so far, including failed ones.
  most: number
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
  queue: string[]
  prepared?: { candidate: string; onto: string; features: string[] }
  steps: number
  active: Map<number, { role: StepRole; route: string; features: string[] }>
  peak: number
  spent: number
  // Agent calls whose price nobody reported. Never shown as free.
  unpriced: number
  scores: Record<string, Score>
  landings: number
  splits: number
  returns: number
  seq: number
  startedAt: number
  updatedAt: number
  // Time when at least one question was open and no agent was busy, plus the total question time.
  asked?: number
  humanMs: number
  downMs: number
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
  (state.scores[route] ??= { tries: 0, passes: 0, calls: 0, spent: 0, most: 0 })

export function apply(state: State, event: Recorded) {
  const feature = (name: string) => {
    const found = state.features.get(name)
    if (!found) throw Error('Journal names an unknown feature: ' + name)
    return found
  }
  const previous = state.updatedAt
  state.updatedAt = event.at
  state.seq = event.seq
  switch (event.type) {
    case 'run.started':
      Object.assign(state, {
        run: event.run, name: event.name, base: event.base, branch: event.branch, merge: event.merge,
        tip: event.base, baseChecked: false, queue: [], steps: 0, active: new Map(), peak: 0, spent: 0, unpriced: 0,
        scores: {}, landings: 0, splits: 0, returns: 0, startedAt: event.at, humanMs: 0, downMs: 0,
        features: new Map(event.features.map((f) => [f.id, { ...f, status: 'waiting', failures: {}, attempts: 0, returns: 0 }])),
      })
      break
    case 'run.resumed':
      state.downMs += event.at - previous
      // Calls that a crash cut off may have been billed.
      state.spent += event.cut
      state.unpriced += event.unpriced ?? 0
      state.active.clear()
      delete state.asked
      delete state.outcome
      delete state.detail
      break
    case 'base.checked':
      state.baseChecked = true
      break
    case 'step.started':
      state.steps = event.step
      state.active.set(event.step, event)
      state.peak = Math.max(state.peak, state.active.size)
      break
    case 'step.finished': {
      const step = state.active.get(event.step)
      state.active.delete(event.step)
      state.spent += event.cost ?? 0
      if (event.cost === undefined) state.unpriced++
      if (step && event.cost !== undefined) {
        const s = score(state, step.role + ':' + step.route)
        s.most = Math.max(s.most, event.cost)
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
    case 'work.failed': {
      const f = feature(event.feature)
      f.feedback = event.detail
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
      Object.assign(f, { status: 'queued', revision: event.revision, base: event.base, route: event.route, unchecked: false })
      delete f.feedback
      delete f.onto
      // Whoever resolved a conflict lands next, before the files change again.
      if (f.resolving) state.queue.unshift(f.id)
      else state.queue.push(f.id)
      const s = score(state, 'developer:' + event.route)
      s.tries++
      s.passes++
      break
    }
    case 'landing.split':
      state.splits++
      break
    case 'landing.returned': {
      const f = feature(event.feature)
      Object.assign(f, { status: 'approved', onto: event.onto, resolving: event.files, feedback: event.detail })
      f.returns++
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
      }
      state.queue = state.queue.filter((name) => !event.features.includes(name))
      state.tip = event.candidate
      state.landings++
      delete state.prepared
      break
    case 'feature.failed':
      Object.assign(feature(event.feature), { status: 'failed', detail: event.detail })
      state.queue = state.queue.filter((name) => name !== event.feature)
      break
    case 'feature.retried': {
      const f = feature(event.feature)
      const status = f.approved ? 'approved' : f.text ? 'proposed' : 'waiting'
      Object.assign(f, { status, failures: {}, attempts: 0, returns: 0, detail: undefined })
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
export function choose(state: { scores: Record<string, Omit<Score, 'most'>> }, role: StepRole, routes: Priced[], failures: Record<string, number>, climbAfter: number) {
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

export function summary(state: State) {
  const features = [...state.features.values()]
  const count = (test: (f: FeatureState) => boolean) => features.filter(test).length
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
    landed: count((f) => f.status === 'landed'),
    failed: count((f) => f.status === 'failed'),
    rejected: count((f) => f.status === 'rejected'),
    blocked: count((f) => !['failed', 'rejected'].includes(f.status) && lost(state, f)),
    elapsedMs: state.updatedAt - state.startedAt - state.downMs,
    humanMs: state.humanMs,
    agentSteps: state.steps,
    peakAgents: state.peak,
    landings: state.landings,
    splits: state.splits,
    returns: state.returns,
    spentUsd: Number(state.spent.toFixed(4)),
    unpricedSteps: state.unpriced,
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
