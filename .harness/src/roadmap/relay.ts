// Between a product made of agents and the models, while it is evaluated. The product gets an address on this
// machine and a password that is worth nothing elsewhere. Only this process holds the real keys. It allows the
// listed models, counts what they cost and stops at a limit. It also answers for the tools that would have
// effects outside, and keeps what was asked and answered, so that nothing rests on what the product says it did.
import { randomBytes } from 'node:crypto'
import { Agent, createServer, request, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Provider = 'anthropic' | 'openai'
// USD per million tokens.
export type Models = Record<string, { provider: Provider; price: { input: number; output: number } }>
type Json = Record<string, any>
export type ToolCall = { tool: string; args: unknown }
export type Answers = Record<string, { when?: unknown; answer?: unknown; status: number }[]>
// `fault` is a problem of the service that the product cannot have caused. The cost is that of all tries.
export type ModelCall = { model: string; served?: string; status: number; request: unknown; response: string; cost: number; tries: number; fault?: string }
type Answer = { status: number; type: string; text: string; billed: boolean; model?: string; usage?: Json; problem?: string; retryMs?: number }
type Session = {
  limit: number; spent: number; held: number; guessed: number; refused: string[]
  calls: ModelCall[]; tools: ToolCall[]; answers: Answers; open: Set<Promise<void>>; end: AbortController
  size: number; broken?: string; waiting: number; since: number; waited: number
}

// Not the usual names, because agents on the command line get the keys with those.
export const keys: Record<Provider, string> = { anthropic: 'EVALUATION_ANTHROPIC_API_KEY', openai: 'EVALUATION_OPENAI_API_KEY' }
export const services: Record<Provider, string> = { anthropic: 'https://api.anthropic.com', openai: 'https://api.openai.com' }
// Fields with a known price and no effect outside. Others could bring in another model, a higher rate, a tool
// that runs at the provider, or a conversation that is kept there and not in the record.
const shared = ['model', 'tools', 'tool_choice', 'stream', 'temperature', 'top_p', 'metadata']
const paths: Record<string, { provider: Provider; fields: string[]; most: string }> = {
  '/anthropic/v1/messages': {
    provider: 'anthropic', most: 'max_tokens',
    fields: [...shared, 'max_tokens', 'messages', 'system', 'stop_sequences', 'top_k', 'thinking', 'output_config', 'cache_control'],
  },
  '/openai/v1/chat/completions': {
    provider: 'openai', most: 'max_completion_tokens',
    fields: [...shared, 'messages', 'max_completion_tokens', 'max_tokens', 'parallel_tool_calls', 'stream_options', 'stop', 'response_format', 'reasoning_effort',
      'verbosity', 'seed', 'frequency_penalty', 'presence_penalty', 'logprobs', 'top_logprobs', 'user', 'store', 'prompt_cache_key'],
  },
  '/openai/v1/responses': {
    provider: 'openai', most: 'max_output_tokens',
    fields: [...shared, 'input', 'instructions', 'max_output_tokens', 'parallel_tool_calls', 'text', 'reasoning', 'include', 'truncation', 'user', 'store', 'prompt_cache_key'],
  },
}
// Tools that the product itself runs.
const own = /^(?:custom|function|(?:bash|text_editor|memory|computer)_\w+)$/
const busy = (status: number) => status === 401 || status === 403 || status === 408 || status === 409 || status === 429 || status >= 500

// Whether everything in `part` is also in `whole`. A list has to be the same length.
export function within(part: unknown, whole: unknown): boolean {
  if (Array.isArray(part)) return Array.isArray(whole) && part.length === whole.length && part.every((x, i) => within(x, whole[i]))
  if (part && typeof part === 'object')
    return !!whole && typeof whole === 'object' && Object.entries(part).every(([key, value]) => Object.hasOwn(whole, key) && within(value, (whole as Json)[key]))
  return part === whole
}

// What a response says about itself, whole or streamed.
export function readResponse(text: string, streamed: boolean) {
  const events: Json[] = []
  for (const line of streamed ? text.split('\n').filter((l) => l.startsWith('data:')).map((l) => l.slice(5)) : [text])
    try { events.push(JSON.parse(line)) } catch {}
  let usage: Json | undefined
  let model: string | undefined
  let said = ''
  // Only the service's own events count. The rest of an answer can repeat what the product sent.
  const failed = events.some((e) => e.type === 'error' || e.type === 'response.failed' || (streamed && !e.type && e.error))
  const ended = !streamed ? events.length === 1 : /^data: ?\[DONE\]/m.test(text) || events.some((e) => e.type === 'message_stop' || e.type === 'response.completed' || e.type === 'response.incomplete')
  for (const e of events) {
    const whole = e.message ?? e.response ?? e
    if (typeof whole.model === 'string') model = whole.model
    const found = whole.usage ?? e.usage
    // A counter that is missing or null keeps its earlier value.
    if (found) usage = { ...usage, ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null)) }
    if (Array.isArray(e.content)) said += e.content.map((b: Json) => (b.type === 'text' ? b.text : '')).join('')
    said += e.choices?.[0]?.message?.content ?? ''
  }
  return { usage, model, said, whole: ended && !failed }
}
export function priced(usage: Json, price: { input: number; output: number }): number | undefined {
  // Some requests take several passes, and the total then only has the last.
  if (Array.isArray(usage.iterations) && usage.iterations.length)
    return usage.iterations.reduce((sum: number, part: Json) => sum + (priced({ ...part, iterations: undefined }, price) ?? 0), 0)
  const input = usage.input_tokens ?? usage.prompt_tokens
  const output = usage.output_tokens ?? usage.completion_tokens
  if (typeof input !== 'number' || typeof output !== 'number') return
  // Anthropic counts cached tokens apart. OpenAI includes them in the input, and here they get no discount.
  const hour = usage.cache_creation?.ephemeral_1h_input_tokens ?? 0
  const read = usage.cache_read_input_tokens ?? 0
  const written = (usage.cache_creation_input_tokens ?? 0) - hour
  return ((input + 1.25 * written + 2 * hour + 0.1 * read) * price.input + output * price.output) / 1e6
}
// An estimate from its size. A picture has far fewer tokens than bytes, and only a real picture counts as one.
const picture = /^(?:image|image_url|input_image)$/
const tokens = (body: Json) =>
  Math.ceil(Buffer.byteLength(JSON.stringify(body, (_, value) => (picture.test(value?.type) ? 'x'.repeat(15_000) : value))) / 3)
// Whether a value is nested so deeply that writing it down could fail. Goes level by level, without recursion.
function deep(value: unknown) {
  let level = [value]
  for (let depth = 0; level.length; depth++) {
    if (depth > 100) return true
    level = level.flatMap((x) => (x && typeof x === 'object' ? Object.values(x) : []))
  }
  return false
}
// Documents that the service would fetch, whose size nobody here knows.
const distant = (body: Json) => {
  let found = false
  JSON.stringify(body, (_, x) => { found ||= /^(?:document|file|input_file)$/.test(x?.type) && !!(x.file_id || x.file_url || x.file?.file_id || /^(?:url|file)$/.test(x.source?.type)); return x })
  return found
}

export class Relay {
  private readonly sessions = new Map<string, Session>()
  private constructor(private readonly server: Server, private readonly models: Models, private readonly upstream: Record<Provider, string>, private readonly backoffMs: number, private readonly stallMs: number) {}

  static async open(models: Models, upstream = services, backoffMs = 1000, stallMs = 600_000) {
    const server = createServer()
    const relay = new Relay(server, models, upstream, backoffMs, stallMs)
    server.on('request', (req, res) => {
      relay.serve(req, res).catch((error) => { if (!res.headersSent) relay.refuse(res, 500, String(error?.message ?? error)); else res.destroy() })
    })
    await new Promise<void>((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve))
    server.unref()
    return relay
  }
  async close() {
    this.server.closeAllConnections()
    await new Promise((resolve) => this.server.close(resolve))
  }

  // One run of the product, or one question to a grader.
  session(limit: number, answers: Answers = {}) {
    const token = randomBytes(18).toString('hex')
    const session: Session = {
      limit, spent: 0, held: 0, guessed: 0, refused: [], calls: [], tools: [], answers, open: new Set(), end: new AbortController(),
      size: 0, waiting: 0, since: 0, waited: 0,
    }
    this.sessions.set(token, session)
    const base = 'http://127.0.0.1:' + (this.server.address() as AddressInfo).port + '/' + token
    return {
      env: {
        ANTHROPIC_BASE_URL: base + '/anthropic', ANTHROPIC_API_KEY: token,
        OPENAI_BASE_URL: base + '/openai/v1', OPENAI_API_KEY: token, TOOLS_URL: base + '/tools',
      },
      seen: session as Readonly<Pick<Session, 'spent' | 'guessed' | 'refused' | 'calls' | 'tools' | 'broken'>>,
      // How long the run has waited for models so far.
      waited: () => session.waited + (session.waiting ? Date.now() - session.since : 0),
      // Nothing may use it from here on. Waits until what was still running is counted.
      end: async () => {
        this.sessions.delete(token)
        session.end.abort()
        await Promise.allSettled(session.open)
      },
      ask: (model: string, prompt: string) => this.ask(base, model, prompt),
    }
  }

  private async ask(base: string, model: string, prompt: string) {
    const { provider } = this.models[model]
    const { status, text } = await new Promise<{ status: number; text: string }>((resolve, reject) => {
      // With an agent of its own, the request never goes through a proxy.
      const req = request(base + (provider === 'anthropic' ? '/anthropic/v1/messages' : '/openai/v1/chat/completions'), {
        method: 'POST', agent: new Agent(), headers: { 'content-type': 'application/json', 'anthropic-version': '2023-06-01' },
      }, (res) => {
        const chunks: Buffer[] = []
        res.on('data', (chunk) => chunks.push(chunk)).on('error', reject)
          .on('end', () => resolve({ status: res.statusCode!, text: Buffer.concat(chunks).toString('utf8') }))
      })
      req.on('error', reject).end(JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }))
    })
    if (status !== 200) throw Error('The judge ' + model + ' answers with status ' + status + ': ' + text.slice(0, 300))
    return readResponse(text, false).said
  }

  private refuse(res: ServerResponse, status: number, message: string) {
    // In the form both services use, so that the client shows the message. It should not try again.
    res.writeHead(status, { 'content-type': 'application/json', 'x-should-retry': 'false' })
      .end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: 'Stranded: ' + message } }))
  }

  private async serve(req: IncomingMessage, res: ServerResponse) {
    const [, token, path] = new URL(req.url!, 'http://x').pathname.match(/^\/([0-9a-f]+)(\/.*)$/) ?? []
    const session = token && this.sessions.get(token)
    if (!session) return this.refuse(res, 403, 'this address is no longer valid')
    const chunks: Buffer[] = []
    let size = 0
    // Everything is kept for the record, so a run that sends too much is a bad run.
    const bad = (status: number, why: string) => { session.broken ??= why; this.refuse(res, status, why) }
    for await (const chunk of req as AsyncIterable<Buffer>) {
      if ((size += chunk.length) > 40e6 || (session.size += chunk.length) > 100e6) return bad(413, 'it sent too much data')
      chunks.push(chunk)
    }
    const tool = req.method === 'POST' ? path.match(/^\/tools\/([\w.-]+)$/)?.[1] : undefined
    if (tool && session.tools.length >= 1000) return bad(429, 'it made more than 1,000 tool calls')
    const text = Buffer.concat(chunks).toString('utf8')
    let body: Json
    try {
      body = JSON.parse(text || '{}')
    } catch {
      if (tool) session.tools.push({ tool, args: text.slice(0, 10_000) })
      return this.refuse(res, 400, 'send JSON')
    }
    if (deep(body)) return bad(400, 'it sent data nested more than 100 levels deep')
    if (tool) {
      session.tools.push({ tool, args: body })
      const found = (Object.hasOwn(session.answers, tool) ? session.answers[tool] : []).find((a) => a.when === undefined || within(a.when, body))
      res.writeHead(found?.status ?? 404, { 'content-type': 'application/json' })
      return void res.end(JSON.stringify(found ? (found.answer ?? null) : { error: 'No answer is prepared for this call of ' + tool }))
    }
    const kind = req.method === 'POST' && Object.hasOwn(paths, path) ? paths[path] : undefined
    const no = (why: string) => {
      if (session.refused.length < 20) session.refused.push(why)
      this.refuse(res, 403, why)
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) return no('a request has to be a JSON object')
    if (!kind) return no(req.method + ' ' + path + ' is not allowed')
    const model = Object.hasOwn(this.models, String(body.model)) ? this.models[body.model] : undefined
    if (!model || model.provider !== kind.provider) return no('the model ' + String(body.model).slice(0, 100) + ' is not in the list of evaluations.models')
    const strange = Object.keys(body).filter((name) => !kind.fields.includes(name))
    if (strange.length) return no('these fields cannot be used in an evaluation: ' + strange.join(', ').slice(0, 300))
    const remote = [body.tools ?? []].flat().filter((t: Json) => t?.type !== undefined && !own.test(t.type))
    if (remote.length) return no('tools that run at the provider cannot be used in an evaluation: ' + remote.map((t: Json) => t.type).join(', ').slice(0, 300))

    if (distant(body)) return no('send documents inside the request, not by address')

    const input = (tokens(body) * model.price.input) / 1e6
    const room = session.limit - session.spent - session.held - input
    const asked = body[kind.most] ?? body.max_tokens
    if (asked != null && !(Number.isInteger(asked) && asked > 0)) return no(kind.most + ' has to be a whole number')
    // Without a limit of its own, an answer may be as long as the money allows.
    const most: number = asked ?? Math.min(16_000, Math.floor((room * 1e6) / (model.price.output || 1e-9)))
    const hold = input + (most * model.price.output) / 1e6
    if (hold > session.limit - session.spent - session.held || most < 1) return no('this call could cross the limit of $' + session.limit + ' for one run')
    if (asked == null) {
      delete body.max_tokens
      body[kind.most] = most
    }
    if (body.stream && path.endsWith('/chat/completions')) body.stream_options = { ...body.stream_options, include_usage: true }
    session.held += hold
    const work = this.forward(req, res, path, kind.provider, body, session, hold)
    session.open.add(work)
    await work.finally(() => session.open.delete(work))
  }

  // Reads the whole answer before the product sees any of it, so that a call can be repeated when the service
  // fails. If it still fails, a small request of our own decides whose problem it is: only if that fails too is it
  // the service. Otherwise a product could turn its bad runs into faults.
  private async forward(req: IncomingMessage, res: ServerResponse, path: string, provider: Provider, body: Json, session: Session, hold: number) {
    const call: ModelCall = { model: body.model, status: 0, request: body, response: '', cost: 0, tries: 0 }
    session.calls.push(call)
    const extra: Record<string, string> = {}
    for (const name of ['anthropic-version', 'anthropic-beta']) if (typeof req.headers[name] === 'string') extra[name] = req.headers[name]
    if (!session.waiting++) session.since = Date.now()
    try {
      const begin = Date.now()
      let got: Answer
      for (;;) {
        got = await this.post(provider, path, body, extra, session.end.signal)
        call.tries++
        const cost = got.usage && priced(got.usage, this.models[body.model].price)
        const paid = got.billed ? cost ?? hold : 0
        call.cost += paid
        session.spent += paid
        if (paid && cost === undefined) session.guessed += paid
        const wait = Math.max(got.retryMs ?? 0, this.backoffMs * 2 ** call.tries)
        if (!got.problem || session.end.signal.aborted || call.tries > 3 || wait > 60_000 || Date.now() - begin > 1_200_000) break
        // This call still holds what it reserved, and has to fit once more.
        if (session.spent + session.held > session.limit) break
        await new Promise<void>((resolve) => {
          const done = () => { clearTimeout(timer); session.end.signal.removeEventListener('abort', done); resolve() }
          const timer = setTimeout(done, wait)
          session.end.signal.addEventListener('abort', done)
        })
      }
      Object.assign(call, { status: got.status, response: got.text, served: got.model })
      if (got.problem && !session.end.signal.aborted) {
        const own = { model: body.model, [provider === 'anthropic' ? 'max_tokens' : 'max_completion_tokens']: 16, messages: [{ role: 'user', content: 'Say yes.' }] }
        const probe = await this.post(provider, provider === 'anthropic' ? '/anthropic/v1/messages' : '/openai/v1/chat/completions', own, {}, session.end.signal)
        session.spent += (probe.usage && priced(probe.usage, this.models[body.model].price)) ?? 0
        if (probe.problem && !session.end.signal.aborted) call.fault = got.problem
      }
      if (!got.status) return this.refuse(res, 502, 'the model service cannot be reached')
      res.writeHead(got.status, { 'content-type': got.type, ...(got.problem ? { 'x-should-retry': 'false' } : {}) }).end(got.text)
    } finally {
      session.held -= hold
      if (!--session.waiting) session.waited += Date.now() - session.since
    }
  }
  private async post(provider: Provider, path: string, body: Json, extra: Record<string, string>, end: AbortSignal): Promise<Answer> {
    const key = process.env[keys[provider]] ?? ''
    const answer: Answer = { status: 0, type: 'application/json', text: '', billed: false }
    try {
      const response = await fetch(this.upstream[provider] + path.slice(('/' + provider).length), {
        method: 'POST', body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.any([end, AbortSignal.timeout(this.stallMs)]),
        headers: { 'content-type': 'application/json', ...extra, ...(provider === 'anthropic' ? { 'anthropic-version': extra['anthropic-version'] ?? '2023-06-01', 'x-api-key': key } : { authorization: 'Bearer ' + key }) },
      })
      answer.status = response.status
      answer.billed = response.ok
      answer.type = response.headers.get('content-type') ?? answer.type
      const seconds = Number(response.headers.get('retry-after'))
      if (seconds > 0) answer.retryMs = seconds * 1000
      answer.text = await response.text()
      const read = readResponse(answer.text, answer.type.includes('event-stream'))
      answer.model = read.model
      if (busy(response.status)) answer.problem = provider + ' answered with status ' + response.status
      else if (response.ok && !read.whole) answer.problem = provider + ' broke off an answer'
      // Counters in the middle of an answer are too low.
      else answer.usage = read.usage
    } catch (error) {
      const { message, cause } = error as Error & { cause?: { code?: string } }
      answer.problem = provider + ' cannot be reached: ' + message
      // It may have been billed, unless there never was a connection.
      answer.billed = !/^(?:ECONNREFUSED|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|UND_ERR_CONNECT_TIMEOUT)$/.test(cause?.code ?? '')
      answer.status = 0
    }
    return answer
  }
}
