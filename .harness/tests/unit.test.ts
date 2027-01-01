import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolve } from 'node:path'
import { configure, dir } from '../src/config.js'
import { cliArgs } from '../src/runner.js'
import { verdict } from '../src/pipeline.js'
import { problems } from '../src/process.js'
import { fsTool } from '../src/strands-coder.js'

test('external targets keep the harness root and load product-specific gates', () => {
  const root = resolve(import.meta.dirname, '..')
  const target = resolve(root, 'tests')
  const config = configure(['--repo', target, '--config', resolve(root, 'examples/npm-workspaces.yaml')])
  assert.equal(dir, root)
  assert.equal(fsTool, resolve(root, 'tools/fs.sh'))
  assert.equal(configure([]).repo, resolve(root, '..'))
  assert.equal(config.repo, target)
  assert.equal(config.profile, 'product')
  assert.equal(config.merge, false)
  assert.deepEqual(config.gates.backend.commands.at(-1), ['npm', 'run', 'test:backend'])
  assert.deepEqual(config.gates.ui.commands.at(-1), ['npm', 'run', 'test:ui'])
  assert.deepEqual(config.gates.verifier.commands.at(-1), ['npm', 'run', 'test:e2e'])
  assert.equal(config.gates.verifier.maxRetries, 0)
})

test('only an unambiguous exact QA decision for the reviewed commit passes', () => {
  const sha = 'a'.repeat(40)
  const pass = JSON.stringify({ verdict: 'pass', commit: sha })
  assert.equal(verdict(pass, sha), true)
  for (const raw of [
    '{"verdict":"fail","verdict":"pass","commit":"' + sha + '"}',
    'Not VERIFICATION_PASSED',
    'Tests failed. ' + pass,
    pass + ' error',
    '{"verdict":"pass"}',
    JSON.stringify({ verdict: 'pass', commit: sha, error: 'failed' }),
    JSON.stringify({ verdict: 'fail', commit: sha }),
  ])
    assert.equal(verdict(raw, sha), false)
  assert.equal(verdict(pass, 'b'.repeat(40)), false)
})

test('a long test log keeps the test that failed', () => {
  const entry = (state: string, n: number, more = '') => '# Subtest: case ' + n + '\n' + state + ' ' + n + ' - case ' + n + '\n  ---\n  duration_ms: 1\n' + more + '  ...\n'
  const bad = entry('not ok', 31, "  error: 'expected 2'\n")
  const many = (from: number) => Array.from({ length: 30 }, (_, i) => entry('ok', from + i)).join('')
  assert.equal(problems('TAP version 13\n' + many(1) + bad + many(32) + '# fail 1\n', 2000), 'TAP version 13\n' + bad + '# fail 1\n')
  assert.equal(problems(many(1), 1e6), many(1))
})

test('coherent role profiles and validated overrides', () => {
  const defaults = configure([])
  assert.equal(defaults.merge, false)
  assert.equal(defaults.nodes.verifier.provider, 'anthropic')
  assert.equal(defaults.nodes.architect.runner, 'herdr')
  const fast = configure(['--profile', 'fast']).nodes.verifier
  assert.deepEqual(cliArgs(fast, 'prompt', false), ['agy', '--model', 'gemini-3-flash', '-p', 'prompt'])
  assert.equal(fast.runner, 'headless')
  for (const spec of Object.values(configure(['--profile', 'pure_strands']).nodes)) {
    assert.equal(spec.runner, 'strands')
    assert.ok(spec.provider)
  }
  assert.equal(configure(['--ui-cli', 'strands', '--ui-model', 'gpt-5.4']).nodes.ui.provider, 'openai')
  assert.equal(configure(['--qa-runner', 'headless']).nodes.verifier.cli, 'claude')
  assert.equal(configure(['--runner', 'strands']).nodes.architect.provider, 'anthropic')
  assert.throws(() => configure(['--ui-runner', 'bogus']))
  assert.throws(() => configure(['--profile', 'missing']))
  assert.throws(() => configure(['--ui-cli', 'strands', '--ui-provider', 'anthropic']))
  const args = cliArgs(defaults.nodes.ui, 'test', true)
  assert.ok(args.includes(process.platform === 'darwin' ? 'danger-full-access' : 'workspace-write'))
  assert.ok(!args.some((s) => s.includes('bypass')))
})
