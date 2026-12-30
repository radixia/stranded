import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Worker } from '../src/roadmap/engine.js'
import { compare, renderComparison } from '../src/roadmap/compare.js'
import type { Recorded } from '../src/roadmap/state.js'
import { but, events, one, product, start, type Setup } from './roadmap-setup.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'

const priced = (costUsd: number | undefined): Worker => {
  const normal = simulatedWorker({ poor: 0 })
  return async (...args) => ({ ...(await normal(...args)), usage: { inputTokens: 1, outputTokens: 1, costUsd } })
}
const run = async (s: Setup, worker: Worker, ids = ['a', 'b']) => {
  const r = await (await start(s, ids.map((id) => one(id)), { worker })).run()
  return events(s, r.run)
}

test('two runs of one roadmap are compared by cost per landed feature and landed share', () => product(async (s) => {
  const strong = await run(s, priced(1))
  const [exact, dearer] = [await run(s, priced(0.6)), await run(s, priced(0.61))]
  const good = compare(exact, strong)
  assert.deepEqual([good.problems, good.reached], [[], true])
  assert.ok(Math.abs(good.saving! - 0.4) < 1e-9)
  assert.match(renderComparison(good), /40\.0% lower\. Landed share: not lower\n.*: reached/)
  assert.equal(compare(dearer, strong).reached, false)
  assert.match(renderComparison(compare(strong, exact)), /66\.7% higher/)

  // Cheap, but one feature never lands.
  s.settings.attempts = 1
  const worse = await run(s, but('developer', async (role, route, cwd, prompt, features, normal) =>
    features[0] === 'b' ? { output: '', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01 } } : normal(role, route, cwd, prompt, features)))
  const result = compare(worse, strong.map((e) => (e.type === 'step.finished' ? { ...e, cost: e.cost! * 100 } : e)))
  assert.deepEqual([result.problems, result.passRateHolds, result.reached], [[], false, false])
  assert.ok(result.saving! > 0.4)
}))

test('runs that cannot be compared get no verdict', () => product(async (s) => {
  const strong = await run(s, priced(1))
  const why = (events: Recorded[]) => {
    const c = compare(events, strong)
    assert.deepEqual([c.saving, c.reached], [null, null])
    assert.match(renderComparison(c), /^No verdict:$/m)
    return c.problems.join()
  }
  assert.match(why(await run(s, priced(undefined))), /only your estimate/)
  assert.match(why(await run(s, priced(0.1), ['a', 'c'])), /same features/)
  assert.match(why(strong.slice(0, -1)), /has not finished/)
  assert.match(why(JSON.parse(JSON.stringify(strong).replaceAll(s.main, '0'.repeat(40)))), /different commits/)
  assert.match(why(strong.map((e) => (e.type === 'step.finished' ? { ...e, cost: undefined, source: undefined } : e))), /unknown cost/)
}))
