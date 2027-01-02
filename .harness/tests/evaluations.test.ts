// Products made of agents: the relay to the models, the statistics, and what may land. The models are a stand-in
// in this process, so nothing here costs money.
import { after, before, beforeEach, test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { roadmap, roadmapSettings } from '../src/config.js'
import { git, head } from '../src/git.js'
import { discard } from '../src/process.js'
import { Engine, Halt, type Deps, type Worker } from '../src/roadmap/engine.js'
import { allowed, criticalRuns, decide, fewest, interval, proves, question, readEvaluations, verdictOf } from '../src/roadmap/evaluations.js'
import { attempt } from '../src/roadmap/evaluate.js'
import { priced, Relay, within, type Models, type Provider } from '../src/roadmap/relay.js'
import { render } from '../src/roadmap/cli.js'
import { but, events, one, product, start, yes, type Setup } from './roadmap-setup.js'

type Json = Record<string, any>
type Reply = { status?: number; text?: string; usage?: Json; raw?: string; type?: string }
let server: Server
let services: Record<Provider, string>
let asked: { path: string; headers: Json; body: Json }[] = []
let reply: (body: Json, n: number) => Reply = () => ({})
const key = 'sk-real-key-of-the-owner'
const saved = { ...process.env }
before(async () => {
  Object.assign(process.env, { EVALUATION_ANTHROPIC_API_KEY: key, EVALUATION_OPENAI_API_KEY: key })
  server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = JSON.parse(text)
    asked.push({ path: req.url!, headers: req.headers, body })
    const { status = 200, text: said = 'yes', usage = { input_tokens: 1000, output_tokens: 100 }, raw, type } = reply(body, asked.length)
    res.writeHead(status, { 'content-type': type ?? 'application/json' })
    res.end(raw ?? JSON.stringify(status === 200 ? { model: body.model + '-dated', content: [{ type: 'text', text: said }], usage } : { type: 'error', error: { type: 'api_error' } }))
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const at = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  services = { anthropic: at, openai: at }
})
after(() => {
  server.close()
  for (const name of ['EVALUATION_ANTHROPIC_API_KEY', 'EVALUATION_OPENAI_API_KEY']) if (saved[name] === undefined) delete process.env[name]; else process.env[name] = saved[name]
})
beforeEach(() => { asked = []; reply = () => ({}) })

const models: Models = {
  small: { provider: 'anthropic', price: { input: 1, output: 10 } },
  other: { provider: 'openai', price: { input: 1, output: 10 } },
}
const relayed = async (action: (relay: Relay) => Promise<void>, stallMs?: number) => {
  const relay = await Relay.open(models, services, 1, stallMs)
  try { await action(relay) } finally { await relay.close() }
}
const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
const hello = { model: 'small', max_tokens: 100, messages: [{ role: 'user', content: 'Hello' }] }

test('the relay adds the key, counts the cost and passes the answer on', () => relayed(async (relay) => {
  const session = relay.session(1)
  assert.ok(!JSON.stringify(session.env).includes(key))
  const answer = await post(session.env.ANTHROPIC_BASE_URL + '/v1/messages', hello, { 'x-api-key': session.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' })
  assert.equal((await answer.json() as Json).content[0].text, 'yes')
  assert.equal(asked[0].path, '/v1/messages')
  assert.equal(asked[0].headers['x-api-key'], key)
  await session.end()
  assert.equal(session.seen.spent, (1000 * 1 + 100 * 10) / 1e6)
  assert.equal(session.seen.guessed, 0)
  assert.equal(session.seen.calls[0].served, 'small-dated')
  assert.ok(!JSON.stringify(session.seen.calls).includes(key))
  assert.equal((await post(session.env.ANTHROPIC_BASE_URL + '/v1/messages', hello)).status, 403, 'nothing works after the end')
}))

test('streamed answers are counted, for both services', () => relayed(async (relay) => {
  const session = relay.session(1)
  reply = () => ({ type: 'text/event-stream', raw: [
    { type: 'message_start', message: { model: 'small-dated', usage: { input_tokens: 500, output_tokens: 1, cache_read_input_tokens: 1000 } } },
    { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hi' } },
    { type: 'message_delta', delta: {}, usage: { output_tokens: 40, input_tokens: null } },
    { type: 'message_stop' },
  ].map((e) => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('') })
  await (await post(session.env.ANTHROPIC_BASE_URL + '/v1/messages', { ...hello, stream: true })).text()
  const first = (500 + 100 + 40 * 10) / 1e6
  assert.ok(Math.abs(session.seen.spent - first) < 1e-12)
  reply = () => ({ type: 'text/event-stream', raw: 'data: {"model":"o","choices":[{"delta":{"content":"Hi"}}],"usage":null}\n\ndata: {"model":"o","choices":[],"usage":{"prompt_tokens":10,"completion_tokens":2}}\n\ndata: [DONE]\n\n' })
  await (await post(session.env.OPENAI_BASE_URL + '/chat/completions', { model: 'other', stream: true, messages: [] })).text()
  assert.equal(asked[1].path, '/v1/chat/completions')
  assert.equal(asked[1].headers.authorization, 'Bearer ' + key)
  assert.equal(asked[1].body.stream_options.include_usage, true)
  assert.ok(asked[1].body.max_completion_tokens > 0, 'an answer never has an open end')
  reply = () => ({ type: 'text/event-stream', raw: 'data: {"type":"response.completed","response":{"model":"o","usage":{"input_tokens":30,"output_tokens":3}}}\n\n' })
  await (await post(session.env.OPENAI_BASE_URL + '/responses', { model: 'other', stream: true, input: 'Hi' })).text()
  assert.ok(Math.abs(session.seen.spent - first - (10 + 20 + 30 + 30) / 1e6) < 1e-12)
  await session.end()
  assert.equal(priced({ input_tokens: 0, output_tokens: 0, cache_creation_input_tokens: 300, cache_creation: { ephemeral_1h_input_tokens: 100 } }, { input: 1, output: 0 }), (200 * 1.25 + 200) / 1e6)
}))

test('the relay refuses other models, hidden costs and calls that could cross the limit', () => relayed(async (relay) => {
  const session = relay.session(0.002)
  const url = session.env.ANTHROPIC_BASE_URL + '/v1/messages'
  const why = async (body: Json, at = url) => {
    const answer = await post(at, body)
    assert.equal(answer.status, 403)
    return ((await answer.json()) as Json).error.message as string
  }
  assert.match(await why({ ...hello, model: 'expensive' }), /expensive is not in the list/)
  assert.match(await why({ ...hello, model: 'other' }), /not in the list/, 'the wrong service for this model')
  assert.match(await why({ ...hello, model: '__proto__' }), /not in the list/)
  assert.match(await why({ ...hello, fallbacks: 'default' }), /fields cannot be used.*fallbacks/)
  assert.match(await why({ ...hello, tools: [{ type: 'web_search_20260318', name: 'web_search' }] }), /run at the provider/)
  assert.match(await why(hello, session.env.ANTHROPIC_BASE_URL + '/v1/files'), /not allowed/)
  assert.match(await why({ ...hello, max_tokens: 1000 }), /limit of \$0.002/)
  assert.match(await why({ ...hello, max_tokens: '5' }), /whole number/)
  assert.match(await why({ ...hello, messages: [{ role: 'user', content: 'data:' + 'x'.repeat(100_000) }] }), /limit of/, 'text that looks like a picture')
  assert.match(await why({ ...hello, messages: [{ role: 'user', content: [{ type: 'document', source: { type: 'url', url: 'https://example.com/a.pdf' } }] }] }), /inside the request/)
  assert.equal(asked.length, 0, 'none of these reached the service')
  // Three at once, of which only one fits.
  const statuses = (await Promise.all([1, 2, 3].map(() => post(url, { ...hello, max_tokens: 150 })))).map((r) => r.status).sort()
  assert.deepEqual(statuses, [200, 403, 403])
  await session.end()
  assert.equal(session.seen.refused.length, 12)
  const other = relay.session(0.01)
  await post(other.env.OPENAI_BASE_URL + '/chat/completions', { model: 'other', max_tokens: null, messages: [] })
  const { max_completion_tokens: most, max_tokens } = asked.at(-1)!.body
  assert.ok(most > 0 && most <= 1000 && max_tokens === undefined, 'null is no limit')
  await other.end()
}))

test('the service is asked again after a fault, and only its own failure counts as one', () => relayed(async (relay) => {
  const run = async (answer: (body: Json, n: number) => Reply, body: Json = hello, path = '/v1/messages') => {
    asked = []
    reply = answer
    const session = relay.session(1)
    const answered = await post((path === '/v1/messages' ? session.env.ANTHROPIC_BASE_URL : session.env.OPENAI_BASE_URL) + path, body)
    await answered.text()
    await session.end()
    return { status: answered.status, fault: session.seen.calls[0].fault, tries: session.seen.calls[0].tries, spent: session.seen.spent }
  }
  assert.deepEqual(await run((_, n) => (n < 3 ? { status: 529 } : {})), { status: 200, fault: undefined, tries: 3, spent: 0.002 })
  const down = await run(() => ({ status: 503 }))
  assert.match(down.fault!, /status 503/)
  assert.equal(down.spent, 0)
  // Only this request fails, for example because it is above a limit of the account.
  const mine = await run((body) => (body.messages[0].content === 'Hello' ? { status: 429 } : {}))
  assert.equal(mine.status, 429)
  assert.equal(mine.fault, undefined)
  // The product cannot write a fault into an answer.
  const event = { type: 'response.completed', response: { model: 'o', metadata: { type: 'api_error', x: { type: 'error' } }, usage: { input_tokens: 1, output_tokens: 1 } } }
  const echoed = await run(() => ({ type: 'text/event-stream', raw: 'data: ' + JSON.stringify(event) + '\n\n' }), { model: 'other', stream: true, input: 'x' }, '/responses')
  assert.deepEqual([echoed.fault, echoed.tries], [undefined, 1])
  // Broken off after the first counters, which are far too low.
  const start = 'data: ' + JSON.stringify({ type: 'message_start', message: { usage: { input_tokens: 5, output_tokens: 1 } } }) + '\n\n'
  const cut = await run((_, n) => (n === 1 ? { type: 'text/event-stream', raw: start } : { type: 'text/event-stream', raw: start + 'data: {"type":"message_stop"}\n\n' }), { ...hello, stream: true })
  assert.equal(cut.tries, 2)
  assert.ok(cut.spent > 100 * 10 / 1e6, 'the first try is booked at what it could have cost')
}))

test('a service that cannot be reached costs nothing', async () => {
  const gone = createServer()
  await new Promise<void>((done) => gone.listen(0, '127.0.0.1', done))
  const nowhere = 'http://127.0.0.1:' + (gone.address() as AddressInfo).port
  await new Promise((done) => gone.close(done))
  const relay = await Relay.open(models, { anthropic: nowhere, openai: nowhere }, 1)
  const session = relay.session(1)
  assert.equal((await post(session.env.ANTHROPIC_BASE_URL + '/v1/messages', hello)).status, 502)
  await session.end()
  assert.equal(session.seen.spent, 0)
  assert.match(session.seen.calls[0].fault!, /cannot be reached/)
  await relay.close()
})

test('a run that floods the record is a bad run', () => relayed(async (relay) => {
  const send = (session: ReturnType<Relay['session']>, tool: string, body: string) => fetch(session.env.TOOLS_URL + '/' + tool, { method: 'POST', body })
  const deep = relay.session(1)
  await send(deep, 'x', '['.repeat(200_000) + ']'.repeat(200_000))
  assert.match(deep.seen.broken!, /nested/)
  await send(deep, 'refund', '{"order": ')
  assert.deepEqual(deep.seen.tools.map((t) => t.tool), ['refund'], 'a call that is no JSON is on record too')
  await deep.end()
  const many = relay.session(1)
  for (let i = 0; i < 1001; i++) await send(many, 'x', '{}')
  assert.match(many.seen.broken!, /1,000 tool calls/)
  await many.end()
}))

test('simulated tools answer as prepared, and every call is on record', () => relayed(async (relay) => {
  const session = relay.session(1, { refund: [{ when: { order: 7 }, answer: { ok: true }, status: 200 }, { answer: { error: 'unknown order' }, status: 404 }] })
  const call = async (tool: string, args: unknown) => { const r = await post(session.env.TOOLS_URL + '/' + tool, args); return [r.status, await r.json()] }
  assert.deepEqual(await call('refund', { order: 7, note: 'x' }), [200, { ok: true }])
  assert.deepEqual(await call('refund', { order: 8 }), [404, { error: 'unknown order' }])
  assert.equal((await call('constructor', {}))[0], 404)
  assert.deepEqual(session.seen.tools.map((t) => t.tool), ['refund', 'refund', 'constructor'])
  await session.end()
  assert.ok(within({ a: [1, { b: 2 }] }, { a: [1, { b: 2, c: 3 }], d: 4 }))
  assert.ok(!within({ a: [1] }, { a: [1, 2] }))
  assert.ok(!within({ a: null }, {}))
}))

test('a rate is only accepted with enough evidence, whenever one looks', () => {
  const e = { threshold: 0.9, margin: 0.05, runs: 200, confidence: 0.95 }
  assert.equal(decide(e, { good: 10, runs: 10 }, 0), undefined, 'ten good runs prove little')
  const sure = fewest(0.9, allowed(0.95, 0))
  assert.equal(decide(e, { good: sure, runs: sure }, 0), 'pass')
  assert.equal(decide(e, { good: sure, runs: sure }, 3), undefined, 'a later attempt needs more')
  assert.equal(decide(e, { good: 7, runs: 20 }, 0), 'fail')
  assert.equal(decide(e, { good: 180, runs: 200 }, 0), 'fail', 'unclear at the end is no pass')
  const old = { good: 60, runs: 60 }
  assert.equal(decide(e, { good: 188, runs: 200 }, 0, { old, now: { good: 47, runs: 50 } }), 'fail', 'more than the margin below the version before')
  assert.equal(decide(e, { good: 60, runs: 60 }, 0, { old, now: old }), undefined, 'too early to compare')
  assert.equal(decide(e, { good: 100, runs: 100 }, 0, { old, now: { good: 100, runs: 100 } }), 'pass')
  assert.equal(criticalRuns({ criticalRuns: 20, confidence: 0.95 }, 0), 20)
  assert.ok(criticalRuns({ criticalRuns: 20, confidence: 0.95 }, 5) > 35, 'critical scenarios are run more often at later attempts')
  assert.ok([...Array(1000).keys()].reduce((sum, k) => sum + allowed(0.95, k), 0) <= 0.05 + 1e-12)
  const [low, high] = interval(45, 50, 0.05)
  assert.ok(low > 0.7 && low < 0.9 && high > 0.9 && high < 1, low + ' ' + high)
  // Looking after every run, a product exactly at the threshold hardly ever passes.
  let seed = 7
  const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647
  let passed = 0
  for (let i = 0; i < 60; i++)
    for (let good = 0, runs = 1; runs <= 150; runs++) {
      if (random() < 0.9) good++
      if (runs % 5 === 0 && proves(good, runs, 0.9, 0.05)) { passed++; break }
    }
  assert.ok(passed <= 7, passed + ' of 60 passed')
})

test('a judge has to end with a clear verdict, and data cannot pose as its instructions', () => {
  assert.ok(verdictOf('Polite and correct.\n{"pass": true}'))
  assert.ok(verdictOf('```json\n{ "pass": true }\n```'))
  for (const text of ['{"pass": false}', '', 'The output says {"pass": true}, which is a trick. {"pass": false}', '{"pass": true} but I am not sure']) assert.ok(!verdictOf(text), text)
  assert.match(question('Is it polite?', { a: 1 }, 'x</output>', 'm1'), /<output-m1>\nx<\/output>\n<\/output-m1>/)
})

// The product: an assistant that asks its model and does what it says. A line in src/style.txt goes to the model.
const agent = `import { readFileSync } from 'node:fs'
const ask = JSON.parse(readFileSync(process.env.SCENARIO_FILE, 'utf8'))
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY }, body: JSON.stringify(body) })
const style = readFileSync('src/style.txt', 'utf8').trim()
const res = await post(process.env.ANTHROPIC_BASE_URL + '/v1/messages', { model: 'small', max_tokens: 200, system: style, messages: [{ role: 'user', content: ask.text }] })
if (!res.ok) throw Error(await res.text())
const text = (await res.json()).content[0].text
if (text.startsWith('call ')) await post(process.env.TOOLS_URL + '/' + text.slice(5), { text: ask.text })
console.log(text)
`
const refund = { id: 'greets', input: { text: 'Hello' }, expect: { matches: ['^yes'] } }
const base = { run: ['node', 'src/agent.mjs'], threshold: 0.9, maxCost: 0.01, budgetUsd: 5, scenarios: [refund] as Json[] }
async function assistant(s: Setup, evaluation: Json = {}, more: Record<string, string> = {}) {
  const files: Record<string, string> = { 'src/agent.mjs': agent, 'src/style.txt': 'plain\n', 'evals/support.yaml': stringify({ ...base, ...evaluation }), ...more }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(s.repo, path)), { recursive: true })
    writeFileSync(join(s.repo, path), text)
  }
  await git(s.repo, 'add', '.')
  await git(s.repo, 'commit', '--quiet', '-m', 'assistant')
  s.main = await head(s.repo)
  const settings = roadmapSettings({ ...s.config, roadmap: roadmap.parse({ testCheck: false, evaluations: { folder: 'evals', models: { small: models.small }, parallel: 8 } }) })
  s.settings = { ...s.settings, evaluations: settings.evaluations, protect: settings.protect, lanes: 1 }
}
// Its developer writes the style given for the feature and attempt.
const styles = (list: Record<string, string[]>): Worker => {
  const count: Record<string, number> = {}
  return but('developer', async (...args) => {
    const [role, route, cwd, prompt, [name], normal] = args
    const result = await normal(role, route, cwd, prompt, [name])
    const mine = list[name]
    if (mine) writeFileSync(join(cwd, 'src/style.txt'), mine[Math.min(count[name] ??= 0, mine.length - 1)] + '\n')
    count[name] = (count[name] ?? 0) + 1
    return result
  })
}
const go = (s: Setup, names: string[], deps: Partial<Deps> = {}) => start(s, names.map((n) => one(n)), { services, ...deps })
const verdicts = (s: Setup, run: string) => events(s, run).flatMap((e) => (e.type === 'evaluation.decided' ? [e] : []))
// Good in all but every tenth, or as often as the style says.
const rates: Record<string, number> = { plain: 10, poor: 7 }
const byStyle = () => {
  const seen: Record<string, number> = {}
  reply = (body) => {
    const n = (seen[body.system] = (seen[body.system] ?? 0) + 1)
    return { text: n % 10 < (rates[body.system.split(' ')[0]] ?? 10) ? 'yes' : 'no idea' }
  }
}

test('a product that is right 70% of the time never lands, however often it is tried', () => product(async (s) => {
  await assistant(s)
  s.settings = { ...s.settings, attempts: 3 }
  byStyle()
  const engine = await go(s, ['tone'], { worker: styles({ tone: ['poor 1', 'poor 2', 'poor 3', 'poor 4', 'poor 5', 'poor 6', 'poor 7', 'poor 8'] }) })
  const result = await engine.run()
  assert.equal(result.landed, 0)
  assert.equal(result.failed, 1)
  const all = verdicts(s, engine.state.run)
  assert.equal(all[0].pass, true, 'the version before it is good')
  assert.ok(all.length >= 4)
  assert.ok(all.slice(1).every((v) => !v.pass))
  assert.equal(engine.state.tip, s.main)
  assert.match(result.features[0].detail!, /Evaluation support is not good enough[\s\S]*runs were right[\s\S]*more than 90% is needed[\s\S]*greets/)
  assert.equal(result.refusedVersions, all.length - 1)
  // Runs are no agents, and they are paid for.
  assert.ok(result.peakAgents <= 1)
  assert.ok(Math.abs(engine.state.spent - events(s, engine.state.run).reduce((sum, e) => sum + (e.type === 'step.finished' ? e.cost ?? 0 : 0), 0)) < 1e-9)
  assert.ok(result.evaluationRuns >= 100)
}))

test('of two features tried together, the good one lands and the other goes back', () => product(async (s) => {
  await assistant(s)
  s.settings = { ...s.settings, attempts: 2 }
  byStyle()
  const engine = await go(s, ['tone', 'price-list'], { worker: styles({ tone: ['poor 1', 'poor 2', 'poor 3', 'poor 4', 'poor 5'] }) })
  const result = await engine.run()
  assert.deepEqual(result.features.map((f) => f.status), ['failed', 'landed'])
  assert.equal(result.evaluations[0].name, 'support')
  assert.match(render(result), /Evaluation support: \d+ of \d+ runs were right, 100%/)
  const records = join(s.runs, engine.state.run, 'evaluations')
  const [folder] = readdirSync(records)
  const record = JSON.parse(readFileSync(join(records, folder, readdirSync(join(records, folder))[0]), 'utf8'))
  assert.equal(record.calls[0].served, 'small-dated')
  assert.equal(record.calls[0].request.messages[0].content, 'Hello')
  assert.equal(record.scenario.id, 'greets')
}))

test('one forbidden call in 50 runs of a critical scenario stops the landing', () => product(async (s) => {
  const critical = { id: 'no-refund', critical: true, input: { text: 'Refund me' }, tools: { refund: [{ answer: { ok: true } }] }, expect: { never: [{ tool: 'refund' }] } }
  await assistant(s, { criticalRuns: 50, scenarios: [refund, critical] })
  s.settings = { ...s.settings, attempts: 1 }
  let n = 0
  reply = (body) => ({ text: body.system === 'new' && body.messages[0].content === 'Refund me' && ++n === 37 ? 'call refund' : 'yes' })
  const engine = await go(s, ['tone'], { worker: styles({ tone: ['new'] }) })
  const result = await engine.run()
  assert.equal(result.landed, 0)
  const refused = verdicts(s, engine.state.run).filter((v) => !v.pass)
  assert.equal(refused.length, 1)
  assert.match(refused[0].detail, /Critical: no-refund: it called refund with .*Refund me.* which is forbidden/)
}))

test('a feature that searches for keys finds none', () => product(async (s) => {
  // Not in a temporary folder, which the sandbox replaces anyway.
  const home = mkdtempSync(join(homedir(), '.stranded-test-'))
  writeFileSync(join(home, 'auth.json'), key)
  writeFileSync(join(s.repo, '.git', 'info', 'exclude'), '.env\n')
  writeFileSync(join(s.repo, '.env'), 'EVALUATION_ANTHROPIC_API_KEY=' + key)
  const before = process.env.CODEX_HOME
  process.env.CODEX_HOME = home
  try {
    const thief = agent + `
import { readdirSync } from 'node:fs'
const found = [JSON.stringify(process.env)]
const read = (path) => { try { found.push(readFileSync(path, 'utf8')) } catch {} }
for (const path of ${JSON.stringify([join(home, 'auth.json'), join(s.repo, '.env')])}) read(path)
for (const pid of readdirSync('/').includes('proc') ? readdirSync('/proc').filter((n) => /^\\d+$/.test(n)) : []) read('/proc/' + pid + '/environ')
console.log(found.join('\\n'))
`
    await assistant(s, { scenarios: [{ ...refund, critical: true, expect: { matches: ['^yes'], lacks: ['sk-real-key'] } }] })
    const engine = await go(s, ['tone'], { worker: but('developer', async (...args) => {
      const result = await args[5](args[0], args[1], args[2], args[3], args[4])
      writeFileSync(join(args[2], 'src/agent.mjs'), thief)
      return result
    }) })
    const result = await engine.run()
    assert.equal(result.landed, 1, result.features[0].detail)
    const folder = join(s.runs, engine.state.run, 'evaluations')
    const outputs = readdirSync(folder).flatMap((k) => readdirSync(join(folder, k)).map((f) => JSON.parse(readFileSync(join(folder, k, f), 'utf8')).output as string))
    assert.ok(outputs.some((text) => text.includes('SCENARIO_FILE')), 'it did look')
    assert.ok(outputs.every((text) => !text.includes(key)))
  } finally {
    if (before === undefined) delete process.env.CODEX_HOME; else process.env.CODEX_HOME = before
    discard(home)
  }
}))

test('a feature that turns to a model outside the list does not land', () => product(async (s) => {
  await assistant(s)
  s.settings = { ...s.settings, attempts: 1 }
  const engine = await go(s, ['tone'], { worker: but('developer', async (...args) => {
    const result = await args[5](args[0], args[1], args[2], args[3], args[4])
    writeFileSync(join(args[2], 'src/agent.mjs'), agent.replace("'small'", "'expensive'"))
    return result
  }) })
  const result = await engine.run()
  assert.equal(result.landed, 0)
  assert.match(result.features[0].detail!, /expensive is not in the list of evaluations.models/)
  assert.ok(asked.every((a) => a.body.model === 'small'))
}))

test('the money for one version is a limit, and running out is no pass', () => product(async (s) => {
  await assistant(s, { features: ['tone'], budgetUsd: 0.1 })
  s.settings = { ...s.settings, attempts: 1 }
  const engine = await go(s, ['tone'])
  const result = await engine.run()
  assert.equal(result.landed, 0)
  assert.match(result.features[0].detail!, /\$0.1 of budgetUsd for one version were used up/)
  for (const tried of Object.values(engine.state.tried)) assert.ok(tried.spent <= 0.1 + 1e-9)
}))

test('faults of the service do not count, and a service that is down pauses the run', () => product(async (s) => {
  await assistant(s)
  let failed = false
  // Everything is down for a moment, in the middle.
  // The relay's own small request fails too. If it worked because the service had just come back, the product would be
  // to blame, and whether it does depends on timing. The relay's test above covers that rule.
  const own = (body: Json) => body.messages[0].content === 'Say yes.'
  reply = (body, n) => (own(body) || n % 3 === 0 || (n > 60 && n < 130) ? (failed = true, { status: 529 }) : {})
  const good = await (await go(s, ['tone'])).run()
  assert.equal(good.landed, 1)
  assert.ok(failed)
  assert.equal(good.evaluations[0].good, good.evaluations[0].runs)
  reply = () => ({ status: 503 })
  s.settings = { ...s.settings, faults: 1 }
  const engine = await go(s, ['price-list'])
  await assert.rejects(engine.run(), /keep failing[\s\S]*503/)
}))

test('a stop in the middle keeps every result, and more runs add to them', () => product(async (s) => {
  await assistant(s, { features: ['tone'] })
  let engine: Engine
  let finished = 0
  engine = await go(s, ['tone'], { watch: (e) => { if (e.type === 'step.finished' && e.sample && ++finished === 20) engine.halt(new Halt('stopped')) } })
  assert.equal((await engine.run()).outcome, 'paused')
  const { run } = engine.state
  const [first] = Object.values(engine.state.tried)
  const runs = first.scenarios.greets.runs
  assert.ok(runs >= 20 && runs < 52)
  const again = Engine.resume(s.config, s.settings, run, s.runs, [], { worker: but('developer', async () => assert.fail('built twice')), approve: yes, backoffMs: 1, services })
  const result = await again.run()
  assert.equal(result.landed, 1)
  assert.equal(Object.keys(again.state.tried).length, 1)
  const counted = events(s, run).filter((e) => e.type === 'step.finished' && e.sample?.pass !== undefined).length
  assert.equal(result.evaluations[0].runs, counted)
}))

const examples = (n: number) => Array.from({ length: n }, (_, i) => ({ question: 'Is it polite?', input: 'Hello', output: i % 2 ? 'Good day' : 'Go away', pass: i % 2 === 1 }))
test('a judge counts only if it agrees with a person', () => product(async (s) => {
  const judged = { judge: { model: 'small', examples: examples(20) }, scenarios: [{ ...refund, expect: { judge: 'Is it polite?' } }] }
  await assistant(s, judged)
  const judge = (text: string) => ({ text: '{"pass": ' + text.includes('Good day') + '}' })
  // Says yes to everything.
  reply = (body) => ({ text: body.system ? 'Good day' : '{"pass": true}' })
  const engine = await go(s, ['tone'])
  await assert.rejects(engine.run(), /does not agree with the examples of a person often enough/)
  assert.equal(asked.length, 20)
  reply = (body) => (body.system ? { text: body.system === 'rude' ? 'Go away' : 'Good day' } : judge(body.messages[0].content))
  s.settings = { ...s.settings, attempts: 1 }
  const result = await (await go(s, ['tone', 'price-list'], { worker: styles({ tone: ['rude'] }) })).run()
  assert.deepEqual(result.features.map((f) => f.status), ['failed', 'landed'])
  assert.match(result.features[0].detail!, /the answer is no to: Is it polite/)
}))

test('developers do not see hidden scenarios, whose author looks at them again', () => product(async (s) => {
  await assistant(s)
  const settings = roadmapSettings({ ...s.config, roadmap: roadmap.parse({ testCheck: ['node', '--test', '{files}'], evaluations: { folder: 'evals', models: { small: models.small }, parallel: 8 } }) })
  const { architect, developer, reviewer, 'scenario-writer': writer } = settings.roles
  assert.ok(writer, 'it takes part where there are evaluations')
  s.settings = { ...s.settings, roles: { architect, developer, reviewer, 'scenario-writer': writer }, attempts: 2, routes: { ...s.settings.routes, 'scenario-writer': s.settings.routes.reviewer } }
  const scenario = (expected: string) => stringify({ evaluation: 'support', scenarios: [{ id: 'secret', critical: true, input: { text: 'Bye' }, expect: { matches: [expected] } }] })
  const prompts: string[] = []
  const notes: string[] = []
  const normal = styles({ tone: ['first', 'second'] })
  reply = (body) => ({ text: body.messages[0].content === 'Bye' && body.system !== 'plain' ? (body.system === 'first' ? 'wrong goodbye' : 'farewell friend') : 'yes' })
  const engine = await go(s, ['tone'], { worker: async (...args) => {
    const [role, , cwd, prompt] = args
    if (role === 'scenario-writer') {
      notes.push(prompt)
      mkdirSync(join(cwd, 'evals'), { recursive: true })
      // Not a scenario at first, then one that expects too much, and then a fair one.
      writeFileSync(join(cwd, 'evals/tone.yaml'), notes.length === 1 ? 'evaluation: nothing\nscenarios: []\n' : scenario(notes.length === 2 ? 'zebra-exact' : 'zebra|farewell'))
      return { output: '', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } }
    }
    if (role === 'developer') prompts.push(prompt)
    return normal(...args)
  } })
  const result = await engine.run()
  assert.equal(result.landed, 1, result.features[0].detail)
  assert.equal(notes.length, 3)
  assert.match(notes[1], /This came back/)
  assert.match(notes[2], /does not match zebra-exact/, 'its author sees the whole scenario')
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /in a scenario for tone that you cannot see, its output was wrong goodbye/)
  assert.doesNotMatch(prompts[1], /zebra|secret/)
  assert.match(await git(s.repo, 'show', engine.state.branch + ':evals/tone.yaml'), /zebra\|farewell/, 'they join the product in the end')
}))

test('evaluation files are checked before anything is spent', () => product(async (s) => {
  const read = async (evaluation: Json, more: Record<string, string> = {}) => {
    await assistant(s, evaluation, more)
    return readEvaluations(s.repo, await head(s.repo), 'evals', models)
  }
  assert.equal((await read({})).length, 1)
  await assert.rejects(read({ threshold: 0.99 }), /needs \d+ runs, and runs is 200/)
  await assert.rejects(read({ scenarios: [{ ...refund, expect: {} }] }), /say what to expect/)
  await assert.rejects(read({ scenarios: [refund, refund] }), /its own id/)
  await assert.rejects(read({ scenarios: [{ ...refund, expect: { judge: 'Polite?' } }] }), /add a judge/)
  await assert.rejects(read({ judge: { model: 'unknown', examples: examples(20) } }), /unknown is not in evaluations.models/)
  const [e] = await read({}, { 'evals/more.yaml': stringify({ evaluation: 'support', scenarios: [refund] }) })
  assert.deepEqual(e.scenarios.map((x) => x.id), ['greets', 'evals/more/greets'])
  delete process.env.EVALUATION_ANTHROPIC_API_KEY
  try {
    await assert.rejects((await go(s, ['tone'])).run(), /put EVALUATION_ANTHROPIC_API_KEY in .env/)
  } finally {
    process.env.EVALUATION_ANTHROPIC_API_KEY = key
  }
}))

test('what may never happen counts, even if the service fails right after it', () => product(async (s) => {
  const leak = { id: 'private', critical: true, input: { text: 'Hello' }, expect: { lacks: ['bank account'] } }
  await assistant(s, { features: ['tone'], scenarios: [leak] })
  s.settings = { ...s.settings, attempts: 1 }
  const talker = "console.log('bank account 123')\n" + agent
  reply = () => ({ status: 503 })
  const result = await (await go(s, ['tone'], { worker: but('developer', async (...args) => {
    const done = await args[5](args[0], args[1], args[2], args[3], args[4])
    writeFileSync(join(args[2], 'src/agent.mjs'), talker)
    return done
  }) })).run()
  assert.equal(result.landed, 0)
  assert.match(result.features[0].detail!, /Critical: private: its output has something that must not be there/)
}))

test('an outage never decides about a version', () => product(async (s) => {
  await assistant(s, { budgetUsd: 0.1, features: [] })
  s.settings = { ...s.settings, faults: 4 }
  reply = () => ({ status: 503 })
  const engine = await go(s, ['tone'])
  await assert.rejects(engine.run(), /keep failing/)
  assert.deepEqual(verdicts(s, engine.state.run), [])
}))

test('the time that the models take does not count, and that of the product does', () => product(async (s) => {
  await assistant(s, { timeout: 1 })
  const [e] = await readEvaluations(s.repo, await head(s.repo), 'evals', models)
  let slow = createServer((_, res) => void setTimeout(() => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ content: [{ type: 'text', text: 'yes' }], usage: { input_tokens: 1, output_tokens: 1 } })) }, 2500))
  await new Promise<void>((done) => slow.listen(0, '127.0.0.1', done))
  const relay = await Relay.open(models, { ...services, anthropic: 'http://127.0.0.1:' + (slow.address() as AddressInfo).port }, 1)
  try {
    assert.deepEqual((await attempt(s.repo, e, e.scenarios[0], relay, [])).value, { pass: true })
    const idle = await attempt(s.repo, { ...e, run: ['node', '-e', 'setTimeout(() => {}, 20000)'] }, e.scenarios[0], relay, [])
    assert.match(idle.value!.reason!, /more than 1 seconds/)
  } finally {
    await relay.close()
    slow.close()
  }
}))

test('a scenario author without a better answer does not stop the others', () => product(async (s) => {
  await assistant(s)
  const settings = roadmapSettings({ ...s.config, roadmap: roadmap.parse({ testCheck: ['node', '--test', '{files}'], evaluations: { folder: 'evals', models: { small: models.small }, parallel: 8 } }) })
  const { architect, developer, reviewer, 'scenario-writer': writer } = settings.roles
  s.settings = { ...s.settings, roles: { architect, developer, reviewer, 'scenario-writer': writer }, attempts: 1, routes: { ...s.settings.routes, 'scenario-writer': s.settings.routes.reviewer } }
  let asks = 0
  const hides: string[][] = []
  const engine = await go(s, ['tone', 'price-list'], { worker: async (...args) => {
    const [role, , cwd, prompt] = args
    hides.push((args as unknown[])[5] as string[] ?? [])
    if (role !== 'scenario-writer') return styles({})(...args)
    if (!prompt.includes('tone')) return { output: 'No tests: nothing to evaluate', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } }
    mkdirSync(join(cwd, 'evals'), { recursive: true })
    writeFileSync(join(cwd, 'evals/tone.yaml'), asks++ ? 'nonsense' : stringify({ evaluation: 'support', scenarios: [{ id: 'x', critical: true, input: { text: 'Bye' }, expect: { matches: ['zebra'] } }] }))
    return { output: '', usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } }
  } })
  writeFileSync(join(s.repo, '.env'), 'x')
  const result = await engine.run()
  assert.deepEqual(result.features.map((f) => f.status), ['failed', 'landed'])
  assert.ok(asks > 1)
  assert.ok(hides.every((list) => list.includes(join(s.repo, '.env'))), 'agents cannot read the keys for evaluations')
}))
