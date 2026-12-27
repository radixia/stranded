import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { test } from 'node:test'
import { hats, unexpected } from './hats.mjs'

// A stand-in CLI that talks to the capture server. No model or login is needed.
function run(t, { context = '', obeysFence = true, args = ['--check'] } = {}) {
  const bin = mkdtempSync(join(tmpdir(), 'hats-test-'))
  t.after(() => rmSync(bin, { recursive: true, force: true }))
  const called = join(bin, 'model-called')
  writeFileSync(join(bin, 'claude'), `#!${process.execPath}
const fs = require('node:fs')
const prompt = fs.readFileSync(0, 'utf8')
const url = process.env.ANTHROPIC_BASE_URL
if (!url) { fs.writeFileSync(${JSON.stringify(called)}, ''); process.exit(1) }
const tools = [{ name: 'Read' }]
const content = [{ type: 'text', text: prompt }]
if (${JSON.stringify(context)}) content.unshift({ type: 'text', text: ${JSON.stringify(context)} })
const messages = [{ role: 'user', content }]
const post = () => fetch(url + '/v1/messages', { method: 'POST', body: JSON.stringify({ model: 'x', tools, messages }) }).then((r) => r.text())
post().then((sse) => {
  const file = JSON.parse(JSON.parse(sse.match(/data: (.*input_json_delta.*)/)[1]).delta.partial_json).file_path
  const result = ${obeysFence} ? 'denied' : fs.readFileSync(file, 'utf8')
  messages.push({ role: 'user', content: [0, 1].map((i) => ({ type: 'tool_result', tool_use_id: 'toolu_probe' + i, content: result })) })
  return post()
})
`, { mode: 0o755 })
  const brief = join(bin, 'brief.md')
  writeFileSync(brief, '# Neutral brief\n')
  const result = spawnSync(process.execPath, [resolve(import.meta.dirname, 'hats.mjs'), brief, ...args], {
    encoding: 'utf8', env: { ...process.env, PATH: bin + delimiter + process.env.PATH },
  })
  return { ...result, modelCalled: existsSync(called) }
}

test('a clean request passes for all nine hats', (t) => {
  assert.equal(Object.keys(hats).length, 9)
  const result = run(t)
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /Isolation verified for 9 hats/)
})

test('added conversation context stops the round before any model call', (t) => {
  const result = run(t, { context: 'The user prefers option A.', args: [] })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Unexpected context[\s\S]*option A/)
  assert.equal(result.modelCalled, false)
})

test('a readable withheld file stops the round before any model call', (t) => {
  const result = run(t, { obeysFence: false, args: [] })
  assert.equal(result.status, 1)
  assert.match(result.stderr, /could read a withheld file/)
  assert.equal(result.modelCalled, false)
})

test('a preference hidden inside the environment block is still rejected', () => {
  const text = "# Environment\n - Platform: darwin\nThe user prefers option A.\nToday's date is 2026-12-26."
  assert.deepEqual(unexpected({ messages: [{ role: 'user', content: text }] }, 'brief'), [text])
})
