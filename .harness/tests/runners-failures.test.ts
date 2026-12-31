// What a failed step still reports, with the real runners.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Spec } from '../src/config.js'
import { discard, priced, StepError, temp, type Usage } from '../src/process.js'
import { cliArgs, codexResult, runStep } from '../src/runner.js'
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
        [undefined, many, /Agent stopped: at the cost limit of \$0\.01 for one call/, 'stopped', undefined, 0.01],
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
              const spent = (usage: Usage) => priced(usage, price)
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
      // Events come on stdout, whatever the exit code.
      for (const code of [0, 1]) {
        says('codex', lines(started, { type: 'turn.failed', error: { message: '429 Too Many Requests via ' + env.HTTPS_PROXY + ', try again in 3s' } }), 'noise', code)
        const refused = await failed(headless('codex'), cwd, 'x')
        assert.match(refused.message, /^codex\n429 Too Many/)
        assert.ok(!(refused.message + refused.stack).includes(secret))
        assert.deepEqual([refused.kind, refused.retryAfterMs, refused.usage], ['throttled', 3000, undefined])
      }
      says('codex', lines(started, completed), 'broke at the end', 1)
      const late = await failed(headless('codex'), cwd, 'x')
      assert.match(late.message, /broke at the end/)
      assert.deepEqual([late.kind, late.usage], [undefined, tokens])
      says('codex', lines(started, said('Uses ' + secret), completed), '', 0)
      assert.deepEqual(await step('codex'), { output: 'Uses ***', usage: tokens })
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

const lines = (...events: object[]) => events.map((event) => JSON.stringify(event)).join('\n')
const started = { type: 'turn.started' }
const said = (text: string) => ({ type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text } })
const completed = {
  type: 'turn.completed',
  usage: { input_tokens: 1000, cached_input_tokens: 600, cache_write_input_tokens: 100, output_tokens: 50, reasoning_output_tokens: 40 },
}
const tokens = { inputTokens: 300, outputTokens: 50, cacheReadTokens: 600, cacheWriteTokens: 100 }

test('codex events give the last message and the tokens, each counted once', () => {
  // As printed by version 0.172.0. The item of type error is a warning.
  const real = lines({ type: 'thread.started', thread_id: 'x' }, started, { type: 'item.completed', item: { id: 'item_0', type: 'error', message: 'Exceeded skills context budget.' } },
    said('ok'), { type: 'turn.completed', usage: { input_tokens: 24733, cached_input_tokens: 13824, cache_write_input_tokens: 0, output_tokens: 5, reasoning_output_tokens: 0 } })
  assert.deepEqual(codexResult(real), { output: 'ok', usage: { inputTokens: 10909, outputTokens: 5, cacheReadTokens: 13824, cacheWriteTokens: 0 } })
  assert.equal(priced(tokens, price).toFixed(6), '0.002205')
  // A connection that came back, a broken line and two turns.
  assert.deepEqual(codexResult(lines(started, said('first'), completed, started, { type: 'error', message: 'Reconnecting... 1/5' }) + '\n{"type":"it\n' + lines(said(' last\n'), completed)),
    { output: 'last', usage: { inputTokens: 600, outputTokens: 100, cacheReadTokens: 1200, cacheWriteTokens: 200 } })
  // Unknown is not free.
  for (const usage of [undefined, 'new shape', { input_tokens: 0, cached_input_tokens: 0, output_tokens: 0 }])
    assert.deepEqual(codexResult(lines(started, said('a'), { type: 'turn.completed', usage })), { output: 'a', usage: undefined })
  for (const [events, message, kind] of [
    [[started, completed, started, { type: 'turn.failed', error: { message: "You've hit your usage limit." } }], /hit your usage limit/, 'throttled'],
    [[started, completed, started, { type: 'error', message: 'no such model' }], /no such model/, undefined],
    [[started, completed, started, said('half')], /before its turn was complete/, undefined],
  ] as const)
    assert.throws(() => codexResult(lines(...events)), (error: unknown) => {
      assert.ok(error instanceof StepError)
      assert.match(error.message, message)
      assert.deepEqual([error.kind, error.usage], [kind, tokens])
      return true
    })
  // Anything else is the answer itself, also when it quotes events.
  for (const text of ['# Plan', '{"verdict":"pass"}', 'null', '', 'See:\n' + real]) assert.deepEqual(codexResult(text), { output: text })
})

test('only headless codex is asked for events', () => {
  const args = (runner: 'headless' | 'herdr') => cliArgs({ runner, cli: 'codex', model: 'gpt-5.4' }, 'x', false)
  assert.deepEqual(args('headless'), ['codex', 'exec', '--json', '--ephemeral', '--model', 'gpt-5.4', '--sandbox', process.platform === 'darwin' ? 'danger-full-access' : 'read-only', 'x'])
  assert.deepEqual(args('herdr'), ['codex', '--model', 'gpt-5.4', '--sandbox', process.platform === 'darwin' ? 'danger-full-access' : 'read-only', 'x'])
})
