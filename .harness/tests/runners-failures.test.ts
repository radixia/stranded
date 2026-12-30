// What a failed step still reports, with the real runners.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Spec } from '../src/config.js'
import { discard, StepError, temp } from '../src/process.js'
import { runStep } from '../src/runner.js'
import { withEnv, type Fault } from './model-server.js'
import { build, checkouts, claude, cloud, config, realWorker, served } from './runners-setup.js'

// Runs a step that must fail, and returns its error.
const failed = async (spec: Spec, cwd: string, prompt: string, settings: object = config, maxCost?: number) => {
  const error = await runStep(settings as typeof config, { label: 'a', spec, writable: true, maxCost, price }, cwd, prompt).then(
    () => assert.fail('the step should fail'), (reason: unknown) => reason)
  assert.ok(error instanceof StepError)
  return error
}
const price = { input: 3, output: 15 }
const after = (requests: number, fault: Fault) => (request: number) => (request > requests ? fault : undefined)
const many = JSON.stringify({ actions: Array.from({ length: 70 }, () => ({ action: 'list', path: '.' })) })

for (const where of ['strands', 'agentcore'] as const) {
  const spec = where === 'strands' ? claude : cloud
  test('a failed ' + where + ' step reports its usage and why it ended', () =>
    checkouts(['adds-1'], async (at) => {
      for (const [fault, prompt, message, kind, retryAfterMs, maxCost] of [
        [undefined, many, /Agent stopped: at the cost limit of \$0\.02 for one call/, 'stopped', undefined, 0.02],
        [undefined, many, /Agent stopped: limitTurns/, 'stopped', undefined],
        [{ kind: 'status', status: 401 }, build('adds-1'), /_error/, undefined, undefined],
        [{ kind: 'status', status: 429, retryAfter: 1800 }, build('adds-1'), /_error/, 'throttled', 1_800_000],
      ] as [Fault | undefined, string, RegExp, string | undefined, number | undefined, number?][])
        await served({ fault: fault && after(2, fault) }, async (server) => {
          const worker = where === 'agentcore' ? await realWorker(server.env) : undefined
          try {
            const error = await failed(spec, at('adds-1'), prompt, { ...config, agentcore: { ...config.agentcore, endpoint: worker?.endpoint } }, maxCost)
            assert.match(error.message, message)
            assert.equal(error.kind, kind)
            assert.equal(error.retryAfterMs, retryAfterMs)
            if (maxCost) {
              const spent = (usage: { inputTokens: number; outputTokens: number }) => (usage.inputTokens * price.input + usage.outputTokens * price.output) / 1e6
              const { usage } = error
              // The same prompt always costs the same per turn, or a little more as it grows.
              assert.ok(server.seen.length > 1 && server.seen.length < 60, server.seen.length + ' turns')
              assert.ok(spent(usage!) >= maxCost && spent(usage!) < maxCost * (1 + 2 / server.seen.length), '$' + spent(usage!))
            }
            assert.ok(error.usage!.inputTokens > 0 && error.usage!.outputTokens > 0)
          } finally {
            worker?.stop()
          }
        })
    }))
}

test('a failed command line agent reports its usage and why it ended, without a proxy password', async () => {
  const bin = temp()
  const cwd = temp()
  try {
    const usage = { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 2 }
    const envelope = { type: 'result', subtype: 'success', is_error: true, total_cost_usd: 0.25, usage }
    const spent = { inputTokens: 12, outputTokens: 5, costUsd: 0.25 }
    mkdirSync(join(bin, 'login'))
    const says = (cli: string, stdout: string, stderr: string, code: number) => {
      const file = join(bin, cli)
      const quote = (text: string) => "'" + text.replaceAll("'", "'\\''") + "'"
      writeFileSync(file, '#!/bin/sh\nprintf %s ' + quote(stdout) + '\nprintf %s ' + quote(stderr) + ' >&2\nexit ' + code + '\n')
      chmodSync(file, 0o700)
    }
    const headless = (cli: 'claude' | 'codex'): Spec => ({ runner: 'headless', cli, model: cli === 'claude' ? 'sonnet' : 'gpt-5.4' })
    const secret = 'pa55-w0rd'
    const env = {
      PATH: bin + ':' + process.env.PATH, HTTPS_PROXY: 'http://me:' + secret + '@127.0.0.1:9', CLAUDE_DEFAULT_DIR: join(bin, 'login'),
      CODEX_HOME: join(bin, 'login'), ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '',
    }
    await withEnv(env, async () => {
      // The CLI ends with 1 when it reports an error, and also when a limit was reached.
      for (const code of [0, 1]) {
        says('claude', JSON.stringify({ ...envelope, result: 'API Error: 529 Overloaded via http://me:' + secret + '@127.0.0.1:9' }), '', code)
        const busy = await failed(headless('claude'), cwd, 'x')
        assert.match(busy.message, /529 Overloaded/)
        assert.ok(!(busy.message + busy.stack).includes(secret))
        assert.deepEqual([busy.kind, busy.usage], ['throttled', spent])
        says('claude', JSON.stringify({ ...envelope, subtype: 'error_max_turns', is_error: code === 1 }), '', code)
        const turns = await failed(headless('claude'), cwd, 'x')
        assert.deepEqual([turns.message, turns.kind, turns.usage], ['Agent stopped: error_max_turns', 'stopped', spent])
        says('claude', JSON.stringify({ ...envelope, result: 'Not logged in' }), '', code)
        const login = await failed(headless('claude'), cwd, 'x')
        assert.deepEqual([login.message, login.kind, login.usage], ['claude\nNot logged in', undefined, spent])
      }
      // Echoes its options, which the real CLI does not, to show that the cap reaches it.
      const step = (cli: 'claude' | 'codex', maxCost?: number) =>
        runStep(config, { label: 'a', spec: headless(cli), writable: false, maxCost }, cwd, 'x')
      writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "$@"\n')
      assert.match((await step('claude', 0.5)).output, / --max-budget-usd 0\.5 x$/)
      assert.doesNotMatch((await step('claude')).output, /max-budget/)
      // Pictures are copied to where the agent may read, even from a folder that is hidden from it.
      const album = join(bin, 'album')
      mkdirSync(album)
      writeFileSync(join(album, 'a.png'), 'first')
      const looking = '#!/bin/sh\necho "$@"\nfor arg in "$@"; do last=$arg; done\ncat $(echo "$last" | sed -n "s/.*before you answer: //p")\n'
      for (const [cli, option] of [['claude', /^--add-dir=\S+\/pictures /], ['codex', / --image=\S+\/pictures\/1\.png /]] as const) {
        writeFileSync(join(bin, cli), looking, { mode: 0o755 })
        const { output } = await runStep(config, { label: 'a', spec: headless(cli), writable: false, images: [join(album, 'a.png')], hide: [album] }, cwd, 'x')
        assert.match(output, option)
        assert.match(output, /first$/)
      }
      writeFileSync(join(bin, 'claude'), '#!/bin/sh\necho "$@"\n')
      await assert.rejects(step('codex', 0.5), /maxCost works with/)
      // As printed by version 2.1.358 when a cap of $0.10 was reached.
      says('claude', JSON.stringify({
        type: 'result', subtype: 'error_max_budget_usd', is_error: true, total_cost_usd: 0.135, num_turns: 3,
        usage: { input_tokens: 20000, output_tokens: 2000 }, errors: ['Reached maximum budget ($0.1)'],
      }), '', 1)
      const capped = await failed(headless('claude'), cwd, 'x', config, 0.1)
      assert.deepEqual([capped.message, capped.kind, capped.usage],
        ['Agent stopped: error_max_budget_usd', 'stopped', { inputTokens: 20000, outputTokens: 2000, costUsd: 0.135 }])
      says('codex', '', 'ERROR: exceeded retry limit, last status: 429 Too Many Requests, try again in 12.5s', 1)
      const limited = await failed(headless('codex'), cwd, 'x')
      assert.deepEqual([limited.kind, limited.retryAfterMs, limited.usage], ['throttled', 12_500, undefined])
      // An answer can quote the address too, for example from a file or the environment.
      says('codex', 'The proxy is http://me:' + secret + '@127.0.0.1:9', '', 0)
      const { output } = await runStep(config, { label: 'a', spec: headless('codex'), writable: false }, cwd, 'x')
      assert.equal(output, 'The proxy is http://***@127.0.0.1:9')
      says('claude', JSON.stringify({ ...envelope, is_error: false, result: 'Uses ' + secret }), '', 0)
      assert.equal((await runStep(config, { label: 'a', spec: headless('claude'), writable: false }, cwd, 'x')).output, 'Uses ***')
    })
  } finally {
    discard(bin)
    discard(cwd)
  }
})
