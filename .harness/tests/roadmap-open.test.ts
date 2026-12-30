// How many agents of each role work at once, and how many features are open at once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roadmap } from '../src/config.js'
import { Engine, Halt, type Worker } from '../src/roadmap/engine.js'
import { Limit } from '../src/roadmap/checkout.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import { render } from '../src/roadmap/cli.js'
import type { Recorded } from '../src/roadmap/state.js'
import { events, one, product, start, yes } from './roadmap-setup.js'

const names = (n: number) => Array.from({ length: n }, (_, i) => one('f' + i))
// Counts from the raw journal, not from the state under test.
function mostOpen(journal: Recorded[]) {
  const open = new Set<string>()
  let most = 0
  for (const e of journal) {
    if (e.type === 'step.started' && e.role === 'developer') open.add(e.features[0])
    if (e.type === 'landing.landed') for (const f of e.features) open.delete(f)
    if (e.type === 'feature.failed') open.delete(e.feature)
    most = Math.max(most, open.size)
  }
  return most
}
// Holds every call of a role until as many as expected are inside, so the test needs no clock.
function gather(expected: Record<string, number>) {
  const normal = simulatedWorker({ poor: 0 })
  const inside: Record<string, number> = { architect: 0, developer: 0, reviewer: 0 }
  const most = { ...inside }
  const waiting: Record<string, (() => void)[]> = { architect: [], developer: [], reviewer: [] }
  const met = new Set<string>()
  const worker: Worker = async (...args) => {
    const [role] = args
    most[role] = Math.max(most[role], ++inside[role])
    if (inside[role] >= (expected[role] ?? 1)) {
      met.add(role)
      for (const go of waiting[role].splice(0)) go()
    } else if (!met.has(role)) await new Promise<void>((go) => waiting[role].push(go))
    try {
      return await normal(...args)
    } finally {
      inside[role]--
    }
  }
  return { worker, most }
}

test('each role has its own number of agents', () => product(async (s) => {
  Object.assign(s.settings, { agents: { architect: 2, developer: 3, reviewer: 1 }, budgetUsd: undefined })
  const { worker, most } = gather({ architect: 2, developer: 3 })
  const r = await (await start(s, names(8), { worker })).run()
  assert.equal(r.landed, 8, r.detail)
  assert.deepEqual(most, { architect: 2, developer: 3, reviewer: 1 })
  assert.deepEqual(r.peakByRole, most)
  assert.match(render(r), /architect 2, developer 3, reviewer 1/)
}))

test('a feature stays open until it lands, and no more than the limit are open', () => product(async (s) => {
  Object.assign(s.settings, { agents: 16, openFeatures: 2, budgetUsd: undefined, batch: 1 })
  const engine = await start(s, names(7))
  const r = await engine.run()
  assert.equal(r.landed, 7, r.detail)
  assert.equal(mostOpen(events(s, r.run)), 2)
  assert.equal(r.peakOpenFeatures, 2)
}))

test('conflicting features land with a single one open at a time', () => product(async (s) => {
  Object.assign(s.settings, { openFeatures: 1, budgetUsd: undefined })
  const r = await (await start(s, ['shares-a', 'shares-b', 'shares-c'].map((id) => one(id)))).run()
  assert.equal(r.landed, 3, r.detail)
  assert.equal(r.returns, 0, 'each starts from what has landed, so nothing conflicts')
}))

test('features that were open before a stop go on after it, before any new one starts', () => product(async (s) => {
  Object.assign(s.settings, { openFeatures: 3, budgetUsd: undefined })
  const normal = simulatedWorker({ poor: 0 })
  let begun = 0
  let engine: Engine
  const stop: Worker = async (...args) => {
    if (args[0] === 'reviewer') {
      if (++begun === 3) engine.halt(new Halt('Stopped by the test'))
      // The first ones wait for the third, so all three are open when the run stops.
      while (begun < 3) await new Promise((r) => setTimeout(r, 5))
    }
    return normal(...args)
  }
  engine = await start(s, names(6), { worker: stop })
  const first = await engine.run()
  assert.equal(first.outcome, 'paused')
  const before = [...engine.state.open]
  assert.equal(before.length, 3)
  // The limit went down while three were open. They finish, and only then does another start.
  s.settings.openFeatures = 1
  const r = await Engine.resume(s.config, s.settings, first.run, s.runs, [], { worker: normal, approve: yes, backoffMs: 1 }).run()
  assert.equal(r.landed, 6, r.detail)
  const later = events(s, first.run)
  const from = later.findIndex((e) => e.type === 'run.resumed')
  const open = new Set(before)
  for (const e of later.slice(from)) {
    if (e.type === 'step.started' && e.role === 'developer' && !before.includes(e.features[0])) {
      assert.equal(open.size, 0, e.features[0] + ' started while others were open')
      open.add(e.features[0])
    }
    if (e.type === 'landing.landed') for (const f of e.features) open.delete(f)
  }
}))

test('a feature that fails gives its place to the next one', () => product(async (s) => {
  Object.assign(s.settings, { openFeatures: 1, attempts: 1, budgetUsd: undefined })
  const normal = simulatedWorker({ poor: 0 })
  const worker: Worker = (...args) => args[0] === 'developer' && args[4][0] === 'f0' ? Promise.resolve({ output: '' }) : normal(...args)
  const r = await (await start(s, names(3), { worker })).run()
  assert.equal(r.failed, 1)
  assert.equal(r.landed, 2)
}))

test('a limit with places held above its size lets nobody in before they are free', async () => {
  const limit = new Limit(1)
  const order: string[] = []
  const free: (() => void)[] = []
  const held = (name: string) => limit.run(async () => { await new Promise<void>((go) => free.push(go)); order.push(name) }, 0, true)
  const all = [held('a'), held('b'), limit.run(async () => void order.push('new'))]
  free[0]()
  await all[0]
  await new Promise((r) => setImmediate(r))
  assert.deepEqual(order, ['a'])
  free[1]()
  await Promise.all(all)
  assert.deepEqual(order, ['a', 'b', 'new'])
})

test('the settings take one number of agents or one for every role', () => {
  assert.equal(roadmap.parse({}).agents, 4)
  assert.equal(roadmap.parse({}).openFeatures, undefined)
  assert.deepEqual(roadmap.parse({ agents: { architect: 5, developer: 60, reviewer: 20 }, openFeatures: 20 }).agents, { architect: 5, developer: 60, reviewer: 20 })
  for (const bad of [{ agents: { developer: 3 } }, { agents: { architect: 0, developer: 1, reviewer: 1 } }, { openFeatures: 0 }])
    assert.throws(() => roadmap.parse(bad))
})
