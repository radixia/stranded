// Pi and models from Ollama. The server stands in for Ollama and the script for Pi: its output has the form that
// Pi 1.12.0 wrote when it ran against the same server.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { checkCap, checkSpec, configure, type Spec } from '../src/config.js'
import { discard, StepError, temp } from '../src/process.js'
import { cliArgs, piResult, runStep } from '../src/runner.js'
import { withEnv } from './model-server.js'
import { ollama } from './ollama-server.js'

const pi: Spec = { runner: 'headless', cli: 'pi', provider: 'ollama', model: 'gpt-oss:20b' }
const strands: Spec = { ...pi, runner: 'strands', cli: 'strands' }
const said = (stopReason: string, more: object = {}, cost = 0.01) => JSON.stringify({ type: 'message_end', message: {
  role: 'assistant', content: [{ type: 'thinking', thinking: 'hm' }, { type: 'text', text: 'done' }], stopReason,
  usage: { input: 10, output: 5, cacheRead: 2, cacheWrite: 1, totalTokens: 18, cost: { total: cost } }, ...more,
} })
const user = JSON.stringify({ type: 'message_end', message: { role: 'user', content: 'x' } })

test('strands works with a model from Ollama, at no cost and without the key for OpenAI', async () => {
  const cwd = temp()
  try {
    await ollama(() => ({ name: 'workspace_file', input: { action: 'write', path: 'out.txt', content: 'hi' } }), (url, asked) =>
      withEnv({ OPENAI_API_KEY: 'sk-secret' }, async () => {
        const { output, usage } = await runStep({ accounts: {}, session: 's', ollama: { url } }, { label: 'a', spec: strands, writable: true }, cwd, 'Write out.txt')
        assert.match(output, /^done: /)
        assert.equal(readFileSync(join(cwd, 'out.txt'), 'utf8'), 'hi')
        assert.deepEqual(usage, { inputTokens: 200, outputTokens: 20, costUsd: 0 })
        assert.deepEqual(asked.map(({ url, key, model }) => [url, key, model]), Array(2).fill(['/v1/chat/completions', 'Bearer ollama', 'gpt-oss:20b']))
      }))
  } finally {
    discard(cwd)
  }
})

test('pi gets its model, its login and an end of input, and nothing more', async () => {
  const [bin, cwd, login] = [temp(), temp(), temp()]
  try {
    writeFileSync(join(login, 'auth.json'), '{"a":1}')
    writeFileSync(join(login, 'settings.json'), '{}')
    // Like Pi, it reads its input to the end before it starts.
    writeFileSync(join(bin, 'pi'), `#!/bin/sh
cat > /dev/null
ls "$PI_CODING_AGENT_DIR" > seen
cat "$PI_CODING_AGENT_DIR"/*.json >> seen
echo "$NO_PROXY|$OPENAI_API_KEY|$ANTHROPIC_API_KEY" >> seen
echo '${said('stop')}'
`)
    chmodSync(join(bin, 'pi'), 0o700)
    const env = {
      PATH: bin + ':' + process.env.PATH, PI_CODING_AGENT_DIR: login, NO_PROXY: 'a.example', OPENAI_API_KEY: 'sk-o', ANTHROPIC_API_KEY: 'sk-a',
    }
    await withEnv(env, async () => {
      const step = (spec: Spec) => runStep({ accounts: {}, session: 's', ollama: { url: 'http://gpu.example:11434' } }, { label: 'a', spec, writable: true }, cwd, 'x')
      const seen = () => readFileSync(join(cwd, 'seen'), 'utf8').trim().split('\n')
      assert.deepEqual(await step(pi), { output: 'done', usage: { inputTokens: 13, outputTokens: 5, costUsd: 0.01 } })
      const [file, models, vars] = seen()
      assert.equal(file, 'models.json')
      const { baseUrl, models: list } = JSON.parse(models.slice(0, models.lastIndexOf('}') + 1)).providers.ollama
      assert.deepEqual([baseUrl, list], ['http://gpu.example:11434/v1', [{ id: 'gpt-oss:20b' }]])
      assert.equal((vars ?? models.slice(models.lastIndexOf('}') + 1)), 'a.example,gpu.example||')
      await step({ ...pi, provider: 'openai', model: 'gpt-5.4' })
      assert.deepEqual([seen()[0], seen().join('').includes('{"a":1}a.example|sk-o|')], ['auth.json', true])
    })
  } finally {
    for (const path of [bin, cwd, login]) discard(path)
  }
})

test('the cost of a pi step counts every request, also when it fails', () => {
  const spent = { inputTokens: 26, outputTokens: 10, costUsd: 0.02 }
  assert.deepEqual(piResult([user, said('toolUse'), said('stop')].join('\n')), { output: 'done', usage: spent })
  for (const [last, message, kind] of [
    [said('error', { errorMessage: '429 rate limit' }), /429/, 'throttled'], [said('error', { errorMessage: '404 no model' }), /404/, undefined],
    [said('length'), /Agent stopped: length/, 'stopped'], [said('toolUse') + '\n{"type":"message_end","mess', /toolUse/, undefined],
  ] as const)
    assert.throws(() => piResult([said('toolUse'), last].join('\n')), (error: unknown) => {
      assert.ok(error instanceof StepError)
      assert.match(error.message, message)
      assert.deepEqual([error.kind, error.usage], [kind, spent])
      return true
    })
  assert.throws(() => piResult(user), /without an answer/)
})

test('pi and Ollama are accepted only where they work', () => {
  assert.ok(checkSpec('a', pi) && checkSpec('a', strands) && checkSpec('a', { ...pi, runner: 'herdr' }))
  for (const [spec, message] of [
    [{ ...pi, provider: undefined }, /pi needs provider/], [{ ...pi, provider: 'bedrock' }, /pi needs provider/],
    [{ ...pi, provider: 'openai', model: 'claude-sonnet-5-5' }, /disagree/], [{ ...pi, planMode: true }, /plan mode/],
    [{ ...pi, cli: 'codex' }, /cli pi or runner strands/], [{ ...strands, runner: 'agentcore' }, /agentcore/],
  ] as const) assert.throws(() => checkSpec('a', spec), message)
  assert.throws(() => checkCap('a', { ...pi, maxCost: 1, price: { input: 1, output: 1 } }), /Nothing can stop pi/)
  const chosen = (...args: string[]) => configure(['--profile', 'pure_strands', ...args, 'x']).nodes.backend
  assert.deepEqual(chosen('--backend-cli', 'pi', '--backend-provider', 'ollama', '--backend-model', 'gpt-oss:20b'), { ...pi, customHarness: undefined })
  assert.equal(chosen('--backend-provider', 'ollama', '--backend-model', 'qwen3:8b').provider, 'ollama')
})

test('pi may not edit files in a review, and takes no code or settings from the checkout', () => {
  const headless = cliArgs(pi, '- look', false)
  assert.deepEqual(headless.slice(headless.indexOf('--exclude-tools')), ['--exclude-tools', 'edit,write', '--mode', 'json', '--', '- look'])
  for (const flag of ['--no-session', '--no-extensions', '--no-approve']) assert.ok(headless.includes(flag))
  assert.match(cliArgs(pi, 'the task', true, undefined, 'the role').at(-1)!, /^the role\n[^]*the task$/)
  const pane = cliArgs({ ...pi, runner: 'herdr', effort: 'high' }, 'x', true)
  assert.ok(!pane.includes('--mode') && !pane.includes('--exclude-tools') && pane.join(' ').includes('--thinking high'))
})
