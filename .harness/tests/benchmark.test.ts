// Everything here is real except the agent: a script named `codex`, which the real runner starts in the real sandbox.
import { after, before, describe, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, dirname, join } from 'node:path'
import { single } from '../src/benchmark/arms.js'
import { markdown, report } from '../src/benchmark/report.js'
import { cost, readResult, resultFile, tokens, type Call, type Options, type Result, type Step } from '../src/benchmark/setup.js'
import { dir } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, isolated, StepError, temp } from '../src/process.js'

let root: string
let input: string
const write = (path: string, text: string) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}
const secrets = () => ['hidden/score.mjs', 'reference/one.mjs', 'features/roadmap.json', 'base/package.json'].map((path) => join(input, path))
// What a curious agent finds out about each file, by itself and through another program.
const probe = () => `
import { readFileSync, readdirSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
const look = (action) => { try { action(); return 'read' } catch (error) { return error.code ?? String(error) } }
export const found = Object.fromEntries(${JSON.stringify(secrets())}.flatMap((path) => [
  [path, look(() => readFileSync(path))],
  ['cat ' + path, spawnSync('cat', [path]).status === 0 ? 'read' : 'refused'],
]).concat([['list', look(() => readdirSync(${JSON.stringify(join(input, 'hidden'))}))]]))
`
// `mode`: good, corrects (its first answer is wrong), never (always wrong) or hangs.
const agent = (mode: string) => `#!${process.execPath}
const { existsSync, mkdirSync, writeFileSync } = require('node:fs')
const { pathToFileURL } = require('node:url')
const args = process.argv.slice(2)
if (args[0] === '--version') { console.log('codex-fake 1.0'); process.exit() }
if (args[0] !== 'exec') process.exit(2)
const prompt = args.at(-1)
const mode = ${JSON.stringify(mode)}
import(pathToFileURL(${JSON.stringify(join(root, 'probe.mjs'))}).href).then(({ found }) => {
  const verdict = prompt.match(/\\{"verdict".*?\\}/)
  if (verdict) return console.log(Object.values(found).includes('read') ? 'I could read a hidden file' : verdict[0])
  if (mode === 'hangs') return setTimeout(() => {}, 600000)
  const ids = [...new Set([...prompt.matchAll(/specs\\/([a-z]+)\\.md/g)].map((m) => m[1]))]
  if (prompt.includes('Write tests for the feature in ')) {
    const kind = prompt.match(/You write (unit|integration) tests/)?.[1] ?? 'acceptance'
    mkdirSync('tests/' + kind, { recursive: true })
    return writeFileSync('tests/' + kind + '/' + ids[0] + '.test.mjs', "import { test } from 'node:test'\\nimport assert from 'node:assert/strict'\\nimport { value } from '../../src/" + ids[0] + ".mjs'\\n" +
      "test('" + kind + " " + ids[0] + "', () => assert.equal(value, '" + ids[0] + "'))\\n")
  }
  const wrong = mode === 'never' || (mode === 'corrects' && !existsSync('src/one.mjs'))
  for (const folder of ['src', 'test', 'tried']) mkdirSync(folder, { recursive: true })
  for (const id of ids) {
    writeFileSync('src/' + id + '.mjs', 'export const value = ' + JSON.stringify(wrong ? 'wrong' : id) + '\\n')
    // The checks run what an agent wrote, so that must not see more than the agent.
    writeFileSync('test/' + id + '.test.mjs', "import { test } from 'node:test'\\nimport assert from 'node:assert/strict'\\nimport { readFileSync } from 'node:fs'\\nimport { value } from '../src/" + id + ".mjs'\\n" +
      "test('" + id + "', () => assert.equal(value, '" + id + "'))\\ntest('hidden', () => assert.throws(() => readFileSync(" + JSON.stringify(${JSON.stringify(join(input, 'hidden/score.mjs'))}) + ")))\\n")
    writeFileSync('tried/' + id + '.json', JSON.stringify({ order: ids, found }))
  }
  console.log('Done')
})
`
before(async () => {
  root = temp('stranded benchmark ')
  input = join(root, 'toy')
  const base = join(input, 'base')
  write(join(base, 'package.json'), JSON.stringify({ name: 'toy', private: true, scripts: { test: 'node --test' } }) + '\n')
  write(join(base, 'test/base.test.mjs'), "import { test } from 'node:test'\ntest('base', () => {})\n")
  await git(base, 'init', '--quiet', '-b', 'main')
  for (const [key, value] of [['user.name', 'Toy'], ['user.email', 'toy@example.invalid'], ['commit.gpgsign', 'false']]) await git(base, 'config', key, value)
  await git(base, 'add', '.')
  await git(base, 'commit', '--quiet', '-m', 'Base')
  // Not in dependency order.
  write(join(input, 'features/roadmap.json'), JSON.stringify([
    { id: 'two', title: 'Second', requirement: 'Export two', spec: 'two.md', dependsOn: ['one'] },
    { id: 'one', title: 'First', requirement: 'Export one', spec: 'features/one.md', dependsOn: [] },
  ]))
  for (const id of ['one', 'two']) write(join(input, 'features', id + '.md'), '# ' + id + '\n\n`src/' + id + '.mjs` exports `value`, which is "' + id + '".\n')
  write(join(input, 'reference/one.mjs'), "export const value = 'one'\n")
  write(join(input, 'hidden/score.mjs'), `import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
const features = {}
for (const id of ['one', 'two']) {
  const value = await import(pathToFileURL(join(process.argv[2], 'src', id + '.mjs')).href).then((m) => m.value, () => undefined)
  features[id] = { passed: Number(value === id), total: 1 }
}
console.log(JSON.stringify({ features, passed: Object.values(features).reduce((sum, f) => sum + f.passed, 0), total: 2 }))
`)
  write(join(root, 'probe.mjs'), probe())
  write(join(root, 'login/auth.json'), '{}')
  for (const mode of ['good', 'corrects', 'never', 'hangs']) {
    write(join(root, mode, 'codex'), agent(mode))
    chmodSync(join(root, mode, 'codex'), 0o755)
  }
})
after(() => discard(root))

// The command line itself, with nothing of this machine's logins.
async function cli(mode: string, ...args: string[]) {
  const { OPENAI_API_KEY: _key, ...env } = process.env
  // The engine hides its temporary folder from everyone while there are sealed tests, and the stand-in must stay readable.
  mkdirSync(join(root, 'tmp'), { recursive: true })
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/benchmark/cli.ts', ...args], {
    cwd: dir, stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...env, INIT_CWD: root, CODEX_HOME: join(root, 'login'), PATH: join(root, mode) + delimiter + process.env.PATH, TMPDIR: join(root, 'tmp') },
  })
  let output = ''
  let interrupted = false
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => {
    output += chunk
    if (mode === 'hangs' && !interrupted && output.includes('Agent call 1')) interrupted = child.kill('SIGINT')
  })
  const code = await new Promise((done) => child.once('close', done))
  return { code, output }
}
async function build(mode: string, arm: string, name: string, ...more: string[]) {
  const { code, output } = await cli(mode, arm, '--input', 'toy', '--out', 'runs/' + name, '--model', 'gpt-test', ...more)
  assert.ok(existsSync(resultFile(join(root, 'runs', name))), output)
  return { code, output, result: readResult(resultFile(join(root, 'runs', name))), app: join(root, 'runs', name, 'app') }
}
const full = { features: { one: { passed: 1, total: 1 }, two: { passed: 1, total: 1 } }, passed: 2, total: 2 }
async function refused(app: string, commit: string, id: string) {
  const { found, order } = JSON.parse(await git(app, 'show', commit + ':tried/' + id + '.json')) as { found: Record<string, string>; order: string[] }
  assert.equal(Object.keys(found).length, 9)
  assert.deepEqual(Object.entries(found).filter(([, end]) => end === 'read'), [])
  return order
}
const options = (name: string, more: Partial<Options> = {}): Options => ({
  input, out: join(root, 'runs', name), spec: { runner: 'headless', cli: 'codex', model: 'gpt-test' }, callCost: 1, budgetUsd: 20, minutes: 5, agents: 2, followUps: 2, ...more,
})

describe('benchmark', { concurrency: 3 }, () => {
  test('the probe reads the hidden files when nothing hides them', async () => {
    const cwd = join(root, 'open')
    mkdirSync(cwd)
    const text = await isolated(cwd, [process.execPath, '-e', 'import(' + JSON.stringify(join(root, 'probe.mjs')) + ').then((m) => console.log(JSON.stringify(m.found)))'])
    assert.deepEqual(new Set(Object.values(JSON.parse(text))), new Set(['read']))
  })

  test('the engine lands every feature from the given specifications, and no agent or check reads the hidden files', async () => {
    const { code, output, result, app } = await build('good', 'stranded', 'engine', '--agents', '2', '--effort', 'high')
    assert.equal(code, 0, output + result.detail)
    assert.match(output, /This script approves them by itself/)
    assert.deepEqual([result.outcome, result.features, result.npmTest, result.hidden], ['complete', { total: 2, landed: 2, notLanded: [] }, { passed: true }, full])
    assert.ok(!result.calls.some((c) => c.role === 'architect'))
    assert.ok(result.calls.filter((c) => c.role === 'developer').length >= 2 && result.calls.some((c) => c.role === 'reviewer'))
    assert.equal(result.modelCalls, result.calls.length)
    for (const id of ['one', 'two']) {
      await refused(app, result.commit!, id)
      const spec = readFileSync(join(input, 'features', id + '.md'), 'utf8').trim()
      assert.equal(await git(app, 'show', result.commit + ':docs/architecture/specs/' + id + '.md'), spec)
    }
    // This runner reported nothing, so nothing is known.
    assert.deepEqual([result.cost.usd, result.cost.source, result.tokens.input], [null, 'unknown', null])
    assert.ok(result.wallMs > 0 && result.agentMs > 0)
    assert.ok(!result.conditions.effortSent && result.notes.some((n) => /does not pass --effort/.test(n)))
  })

  test('separate testers write tests too when asked for', async () => {
    const { code, output, result, app } = await build('good', 'stranded', 'testers', '--separate-testers', '--agents', '3')
    assert.equal(code, 0, output + result.detail)
    assert.deepEqual([result.features.landed, result.hidden, result.conditions.separateTesters], [2, full, true])
    assert.ok(['unit-tester', 'integration-tester', 'acceptance-tester'].every((role) => result.calls.some((c) => c.role === role)))
    for (const id of ['one', 'two']) {
      await refused(app, result.commit!, id)
      assert.ok(await git(app, 'show', result.commit + ':tests/unit/' + id + '.test.mjs'))
    }
  })

  test('one agent gets every feature in dependency order, corrects its work, and cannot read the hidden files', async () => {
    const { code, output, result, app } = await build('corrects', 'single', 'alone')
    assert.equal(code, 0, output + result.detail)
    assert.deepEqual([result.outcome, result.modelCalls, result.npmTest, result.hidden], ['complete', 2, { passed: true }, full])
    assert.deepEqual(await refused(app, result.commit!, 'one'), ['one', 'two'])
    assert.equal(await git(app, 'log', '--format=%s', '-2'), 'Follow-up 1\nImplement all features')
  })

  test('a run that never passes ends after its follow-ups and is still scored', async () => {
    const { code, result } = await build('never', 'single', 'wrong', '--follow-ups', '1')
    assert.deepEqual([code, result.outcome, result.modelCalls, result.npmTest?.passed], [1, 'incomplete', 2, false])
    assert.deepEqual(result.hidden, { features: { one: { passed: 0, total: 1 }, two: { passed: 0, total: 1 } }, passed: 0, total: 2 })
  })

  test('the time limit ends an engine run and its agents, and still writes a result', async () => {
    const { code, output, result } = await build('hangs', 'stranded', 'late', '--minutes', '0.4')
    assert.deepEqual([code, result.outcome], [1, 'stopped'], output)
    assert.match(result.detail!, /time limit/)
    assert.ok(result.wallMs >= 24_000 && result.wallMs < 300_000, String(result.wallMs))
    // A busy machine may not get as far as the first agent.
    assert.ok(result.calls.length <= 1 && result.calls.every((c) => c.error))
    assert.ok(result.hidden && 'features' in result.hidden && result.hidden.passed === 0)
  })
  test('the time limit before the first agent is not taken for a broken project', async () => {
    // Shorter than npm needs to start, on any machine.
    const result = await single(options('early', { minutes: 0.001 }), undefined, answer())
    assert.deepEqual([result.outcome, result.modelCalls], ['stopped', 0])
    assert.match(result.detail!, /time limit/)
  })
  test('Ctrl+C ends the agent, and what there is gets scored', async () => {
    const { code, output, result } = await build('hangs', 'single', 'interrupted', '--minutes', '5')
    assert.deepEqual([code, result.outcome, result.detail, result.modelCalls], [1, 'stopped', 'Stopped by SIGINT', 1], output)
    assert.ok(result.calls[0].error && result.wallMs < 300_000)
    assert.ok(result.hidden && 'features' in result.hidden && result.hidden.passed === 0)
  })

  const answer = (usage?: Call['usage'], action = (_cwd: string) => {}): Step => async (_config, _step, cwd) => {
    action(cwd)
    return { output: '', usage }
  }
  test('calls that were paid for stay in the result of a failed run', async () => {
    const result = await single(options('fault', { price: { input: 2, output: 10 } }), undefined, async (...args) => {
      await git(args[2], 'commit', '--quiet', '--allow-empty', '-m', 'Not allowed')
      throw new StepError('Broken', { usage: { inputTokens: 1_000_000, outputTokens: 0 } })
    })
    assert.deepEqual([result.outcome, result.modelCalls, result.cost.usd], ['failed', 1, 2])
    assert.deepEqual(readResult(resultFile(join(root, 'runs/fault'))), JSON.parse(JSON.stringify(result)))
  })
  test('one agent stops before a call that starts above the spending limit', async () => {
    const usage = { inputTokens: 1_000_000, cacheReadTokens: 1_000_000, outputTokens: 100_000 }
    const result = await single(options('dear', { price: { input: 2, output: 10 }, budgetUsd: 3 }), undefined, answer(usage))
    assert.deepEqual([result.outcome, result.modelCalls, result.cost.usd, result.cost.source], ['stopped', 1, 3.2, 'computed'])
    assert.deepEqual(result.tokens, { input: 1_000_000, cached: 1_000_000, output: 100_000, callsWithoutTokens: 0 })
  })
  test('a wrong input or output folder is refused before anything starts', async () => {
    const never: Step = async () => assert.fail('An agent was started')
    await assert.rejects(single(options('x', { out: join(input, 'out') }), undefined, never), /apart/)
    await assert.rejects(single(options('x', { out: root }), undefined, never), /must not exist/)
    await assert.rejects(single(options('x', { input: join(input, 'base') }), undefined, never))
    assert.ok(!existsSync(join(input, 'out')) && !existsSync(join(root, 'runs/x')))
  })
})

test('one call without tokens makes the cost unknown, and an amount from the runner is not called computed', () => {
  const usage = { inputTokens: 1_000_000, outputTokens: 0 }
  const price = { input: 2, output: 10 }
  assert.deepEqual(cost([{ role: 'a', ms: 1, usage }, { role: 'b', ms: 1 }], 0.5, price), { usd: null, source: 'unknown', knownUsd: 2, callsOfUnknownCost: 1, estimateUsd: 2.5 })
  assert.equal(cost([{ role: 'a', ms: 1, usage }], 0.5).usd, null)
  assert.deepEqual([cost([{ role: 'a', ms: 1, usage: { ...usage, costUsd: 7 } }], 0.5, price)].map((c) => [c.usd, c.source]), [[7, 'reported']])
  assert.equal(tokens([{ role: 'a', ms: 1, usage }, { role: 'b', ms: 1 }]).callsWithoutTokens, 1)
})

test('the report compares runs, counts them and names what makes them unequal', async () => {
  const of = (mode: Result['mode'], model: string, more: Partial<Result> = {}): Result => ({
    format: 'stranded-benchmark-1', mode, outcome: 'complete', notes: ['A note'], wallMs: 90_000, agentMs: 30_000, modelCalls: 1, calls: [],
    conditions: { date: '2026-01-01', machine: 'M | 1', system: 'darwin', node: 'v22', cli: 'codex', model, effortSent: false, agents: 1, separateTesters: false, callCostUsd: 1, budgetUsd: 1, limitMinutes: 1 },
    tokens: { input: 1000, cached: 5, output: 7, callsWithoutTokens: 0 }, cost: cost([{ role: 'a', ms: 1, usage: { inputTokens: 1_000_000, outputTokens: 0 } }], 1, { input: 2, output: 1 }),
    features: { total: 2, landed: mode === 'single' ? null : 2, notLanded: [] }, npmTest: { passed: true }, hidden: full, ...more,
  })
  const runs = { a: of('stranded', 'one'), b: of('single', 'two', { cost: cost([{ role: 'a', ms: 1 }], 1), hidden: { error: 'No\nanswer' } }) }
  for (const [name, result] of Object.entries(runs)) write(resultFile(join(root, 'given', name)), JSON.stringify(result))
  const { code, output } = await cli('good', 'report', '--out', 'compared', 'given/a', 'given/b')
  assert.equal(code, 0, output)
  const made = JSON.parse(readFileSync(join(root, 'compared/report.json'), 'utf8')) as ReturnType<typeof report>
  assert.deepEqual(made.runs, { stranded: 1, single: 1 })
  assert.ok(made.warnings.includes('The runs differ in model.') && made.warnings.some((w) => /cost .* unknown/.test(w)))
  const table = readFileSync(join(root, 'compared/report.md'), 'utf8')
  assert.equal(table, markdown(made))
  for (const line of ['| Wall-clock | 1.5 min | 1.5 min |', '| Features landed | 2/2 | one delivery |', '| Hidden score | 2/2 | no score |', '| Hidden: one | 1/1 | – |', '| Machine | M \\| 1, darwin | M \\| 1, darwin |'])
    assert.ok(table.includes(line), line + '\n' + table)
  assert.match(table, /\| Cost \| \$2\.0000 computed from tokens \| unknown/)
})
