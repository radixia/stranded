// What an agent sends again on every turn comes from the provider's cache, and the cost counts it right.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { priced } from '../src/process.js'
import { runStep } from '../src/runner.js'
import { build, checkouts, cloud, config, models, realWorker, served } from './runners-setup.js'

const price = { input: 3, output: 15 }
for (const spec of [...models, cloud])
  test('an agent on ' + spec.runner + ' with ' + spec.provider + ' costs what the provider bills', () =>
    checkouts(['adds-1'], (at) => served({}, async (server) => {
      const worker = spec.runner === 'agentcore' ? await realWorker(server.env) : undefined
      try {
        const settings = { ...config, agentcore: { ...config.agentcore, endpoint: worker?.endpoint } }
        const { usage } = await runStep(settings as typeof config, { label: 'a', spec, writable: true, price }, at('adds-1'), build('adds-1'))
        const sum = (key: 'fresh' | 'cached' | 'written' | 'output') => server.seen.reduce((n, s) => n + (s.usage?.[key] ?? 0), 0)
        assert.ok(server.seen.length > 1)
        if (spec.provider === 'openai') {
          // OpenAI caches by itself and has the cached tokens in its total.
          assert.deepEqual(usage, { inputTokens: sum('fresh') + sum('cached'), outputTokens: sum('output') })
          return
        }
        assert.ok(sum('cached') > 0 && sum('written') > 0, 'every request asks for the cache')
        const billed = (sum('fresh') + 1.25 * sum('written') + 0.1 * sum('cached')) * 3 + sum('output') * 15
        assert.ok(Math.abs(priced(usage!, price) - billed / 1e6) < 1e-9)
        assert.ok(priced(usage!, price) < ((sum('fresh') + sum('written') + sum('cached')) * 3 + sum('output') * 15) / 1e6)
      } finally {
        worker?.stop()
      }
    })))
