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
const failed = async (spec: Spec, cwd: string, prompt: string, settings: object = config, maxTokens?: number) => {
  const error = await runStep(settings as typeof config, { label: 'a', spec, writable: true, maxTokens }, cwd, prompt).then(
    () => assert.fail('the step should fail'), (reason: unknown) => reason)
  assert.ok(error instanceof StepError)
  return error
}
const after = (requests: number, fault: Fault) => (request: number) => (request > requests ? fault : undefined)
const many = JSON.stringify({ actions: Array.from({ length: 70 }, () => ({ action: 'list', path: '.' })) })

for (const where of ['strands', 'agentcore'] as const) {
  const spec = where === 'strands' ? claude : cloud
  test('a failed ' + where + ' step reports its usage and why it ended', () =>
    checkouts(['adds-1'], async (at) => {
      for (const [fault, prompt, message, kind, retryAfterMs, maxTokens] of [
        [undefined, many, /Agent stopped: limitTotalTokens/, 'stopped', undefined, 1],
        [undefined, many, /Agent stopped: limitTurns/, 'stopped', undefined],
        [{ kind: 'status', status: 401 }, build('adds-1'), /_error/, undefined, undefined],
        [{ kind: 'status', status: 429, retryAfter: 1800 }, build('adds-1'), /_error/, 'throttled', 1_800_000],
      ] as [Fault | undefined, string, RegExp, string | undefined, number | undefined, number?][])
        await served({ fault: fault && after(2, fault) }, async (server) => {
          const worker = where === 'agentcore' ? await realWorker(server.env) : undefined
          try {
            const error = await failed(spec, at('adds-1'), prompt, { ...config, agentcore: { ...config.agentcore, endpoint: worker?.endpoint } }, maxTokens)
            assert.match(error.message, message)
            assert.equal(error.kind, kind)
            assert.equal(error.retryAfterMs, retryAfterMs)
            if (maxTokens) assert.equal(server.seen.length, 1, 'the first call passes the limit, and there is no second')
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
