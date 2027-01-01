// What a run can cost at most, when a runner stops each call at `maxCost`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { roadmap, roadmapSettings, type Route } from '../src/config.js'
import { StepError } from '../src/process.js'
import { Engine, type Deps, type Worker } from '../src/roadmap/engine.js'
import { render } from '../src/roadmap/cli.js'
import type { Journal } from '../src/roadmap/journal.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import { but, events, one, product, start, yes, type Setup } from './roadmap-setup.js'

const paid = (costUsd: number) => ({ inputTokens: 1, outputTokens: 1, costUsd })
const cap = (s: Setup, maxCost?: number, cost = 1) => {
  for (const list of Object.values(s.settings.routes)) for (const route of list) Object.assign(route, { cost, maxCost })
}
const many = (count: number) => Array.from({ length: count }, (_, i) => one('f' + i))
const nobody = () => new Promise<undefined>((r) => setTimeout(r, 20_000, undefined).unref())
// A runner that enforces the cap as the real ones do: the agent stops after the turn that crosses it.
const turn = 0.25
const bill = (route: Route, wants: number) => (route.maxCost === undefined ? wants : Math.min(wants, route.maxCost + turn))

for (const maxCost of [undefined, 1])
  test('prices that rise while 18 calls are in flight, ' + (maxCost ? 'with a cap' : 'without one'), { timeout: 60_000 }, () => product(async (s) => {
    Object.assign(s.settings, { budgetUsd: 20, agents: 200 })
    // With a cap, a low estimate does no harm.
    cap(s, maxCost, maxCost ? 0.1 : 1)
    let calls = 0, billed = 0, dear = 0
    let open: () => void
    // After 15 calls at $0.10, exactly 18 that reserve $1 fit under $20. They end only once all have started,
    // and a moment later, in which any that should not start would.
    const all = new Promise<void>((r) => (open = r))
    const worker: Worker = async (_role, route) => {
      const cheap = ++calls <= 15
      if (!cheap && ++dear === 18) setTimeout(open, 1500)
      if (!cheap) await all
      const cost = cheap ? 0.1 : bill(route, 3)
      billed += cost
      if (cost < 3 && !cheap) throw new StepError('Agent stopped: at the cost limit', { usage: paid(cost), kind: 'stopped' })
      return { output: '# Spec', usage: paid(cost) }
    }
    const r = await (await start(s, many(60), { worker, approve: nobody })).run()
    assert.equal(r.outcome, 'paused')
    assert.equal(dear, 18)
    assert.equal(r.spentUsd, Number(billed.toFixed(4)), 'everything billed is booked')
    // The last call started with everything reserved under the limit, so only the last turns can be on top.
    if (maxCost) assert.ok(billed > 20 && billed <= 20 + dear * turn, '$' + billed)
    else assert.equal(r.spentUsd, 55.5)
  }))

for (const maxCost of [undefined, 3])
  test('calls that fail without a cost are booked at what they reserved, ' + (maxCost ? 'with a cap' : 'without one'), () => product(async (s) => {
    // Without a cap, only a finished call shows the real price, so nothing may overlap.
    Object.assign(s.settings, { budgetUsd: 30, agents: maxCost ? 8 : 1, faults: 20 })
    cap(s, maxCost)
    let calls = 0
    const worker: Worker = async () => {
      if (++calls % 2 === 0) throw Error('the answer broke off')
      return { output: '# Spec', usage: paid(3) }
    }
    const r = await (await start(s, many(20), { worker, approve: nobody })).run()
    assert.equal(r.outcome, 'paused')
    assert.equal(calls, 10)
    assert.equal(r.spentUsd, 3 * calls)
    assert.equal(r.estimatedUsd, 15, 'and the report calls it an estimate')
  }))

test('calls cut off by six crashes are booked at the cap', () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 36, agents: 2 })
  cap(s, 3)
  let run = '', calls = 0
  for (let life = 1; life <= 6; life++) {
    let open: () => void
    const both = new Promise<void>((r) => (open = r))
    const deps: Partial<Deps> = {
      worker: () => {
        if (++calls === 2 * life) open()
        return new Promise(() => {})
      },
    }
    const engine = run ? resume(s, run, deps) : await start(s, many(4), deps)
    run = engine.state.run
    void engine.run()
    await both
    // The step is on record before its worker starts. As after a crash, there is never an answer.
    ;(engine as unknown as { journal: Journal }).journal.close()
  }
  const last = resume(s, run, { worker: async () => assert.fail('nothing is left to spend') })
  assert.equal(last.state.spent, 36)
  assert.equal((await last.run()).outcome, 'paused')
}))
const resume = (s: Setup, run: string, deps: Partial<Deps>) =>
  Engine.resume(s.config, s.settings, run, s.runs, [], { worker: simulatedWorker({ poor: 0 }), approve: yes, backoffMs: 1, ...deps })

test('a refused call costs nothing, whatever the cap', () => product(async (s) => {
  s.settings.budgetUsd = 100
  cap(s, 50)
  let calls = 0
  const worker = but('architect', async (...args) => {
    if (++calls <= 3) throw new StepError('529', { usage: { inputTokens: 0, outputTokens: 0 }, kind: 'throttled' })
    return args[5](args[0], args[1], args[2], args[3], args[4])
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(events(s, r.run).filter((e) => e.type === 'step.finished' && e.cost === 0).length, 3)
}))

test('a developer that always reaches its cap costs a limited number of attempts', () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 1000, attempts: 2 })
  cap(s, 1)
  let calls = 0
  const worker = but('developer', async () => {
    calls++
    throw stopped()
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.deepEqual([r.outcome, r.failed, calls], ['incomplete', 1, 2])
  assert.deepEqual(events(s, r.run).flatMap((e) => (e.type === 'step.finished' && e.error ? [e.cost] : [])), [1.25, 1.25])
}))
const stopped = () => new StepError('Agent stopped: at the cost limit', { usage: paid(1 + turn), kind: 'stopped' })

for (const what of ['feature', 'combined change'])
  test('a review of a ' + what + ' that reaches its cap sets one feature aside, and a retry does not build it again', { timeout: 60_000 }, () => product(async (s) => {
    Object.assign(s.settings, { budgetUsd: 1000 })
    cap(s, 1)
    let low = true, developers = 0
    const normal = simulatedWorker({ poor: 0 })
    const worker: Worker = async (role, route, cwd, prompt, features, ...rest) => {
      if (role === 'developer' && features[0] === 'a') developers++
      if (low && role === 'reviewer' && features.includes('a') && prompt.startsWith('Review this ' + what)) throw stopped()
      return normal(role, route, cwd, prompt, features, ...rest)
    }
    const r = await (await start(s, [one('a'), one('b')], { worker })).run()
    assert.deepEqual([r.outcome, r.landed, r.failed, r.returns, developers], ['incomplete', 1, 1, 0, 1], r.detail)
    assert.match(render(r), /failed  a  Set aside with its work kept.*--retry.*No verdict from reviewer.*at the cost limit/)
    low = false
    const again = await Engine.resume(s.config, s.settings, r.run, s.runs, ['a'], { worker, approve: yes, backoffMs: 1 }).run()
    assert.deepEqual([again.outcome, again.landed, developers], ['complete', 2, 1], again.detail)
  }))
test('a landing review that always reaches its cap is tried on smaller groups, then ends', { timeout: 60_000 }, () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 1000, attempts: 2, lanes: 1 })
  cap(s, 1)
  let calls = 0
  const worker = but('reviewer', async (role, route, cwd, prompt, features, normal) => {
    if (!prompt.includes('Review this combined change')) return normal(role, route, cwd, prompt, features)
    // The first one waits for the other two features, so that they are certain to be combined next.
    if (!calls++) while (engine.state.queue.length < 3) await new Promise((r) => setTimeout(r, 20))
    throw stopped()
  })
  const engine: Engine = await start(s, many(3), { worker })
  const r = await engine.run()
  assert.deepEqual([r.outcome, r.failed, r.returns], ['incomplete', 3, 0])
  assert.ok(events(s, r.run).some((e) => e.type === 'landing.split'))
  assert.ok(calls <= 5, calls + ' reviews')
}))
test('maxCost is refused wherever nothing would enforce it', () => product(async (s) => {
  const check = (route: object) =>
    roadmapSettings({ ...s.config, roadmap: roadmap.parse({ routes: { reviewer: [{ maxCost: 2, ...route }] } }) })
  const strands = { runner: 'strands', cli: 'strands', provider: 'anthropic', model: 'claude-sonnet-4-6' }
  const price = { input: 3, output: 15 }
  assert.equal(check({ ...strands, price }).routes.reviewer[0].maxCost, 2)
  assert.equal(check({ runner: 'headless', cli: 'claude', model: 'sonnet' }).routes.reviewer[0].maxCost, 2)
  const codex = { runner: 'headless', cli: 'codex', model: 'gpt-5.4', price }
  assert.deepEqual(check({ ...codex, maxCost: undefined }).routes.reviewer[0].price, price, 'a price alone is fine')
  assert.throws(() => check(strands), /roadmap reviewer: maxCost needs a price/)
  for (const route of [
    codex, { runner: 'headless', cli: 'agy', model: 'gemini-3-flash', price },
    { runner: 'herdr', cli: 'claude', model: 'opus', price },
  ]) assert.throws(() => check(route), /maxCost works with strands, agentcore and headless claude only/)
  assert.throws(() => check({ ...strands, price, cost: 3 }), /cost is above maxCost/)
  assert.throws(() => check({ ...strands, price, maxCost: 0 }))
}))
