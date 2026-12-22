import { test } from 'node:test'
import assert from 'node:assert/strict'
import { configure } from '../config.js'
import { cliArgs } from '../runner.js'
import { verdict } from '../pipeline.js'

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
  assert.ok(args.includes('workspace-write'))
  assert.ok(!args.some((s) => s.includes('bypass')))
})
