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
// `fault` is a problem of the service, not of the product.
export type ModelCall = { model: string; served?: string; status: number; request: unknown; response: string; cost: number; fault?: string }
type Session = {
  limit: number; spent: number; held: number; guessed: number; refused: string[]
  calls: ModelCall[]; tools: ToolCall[]; answers: Answers; open: Set<Promise<void>>; end: AbortController
}

export const keys: Record<Provider, string> = { anthropic: 'ANTHROPIC_API_KEY', openai: 'OPENAI_API_KEY' }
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
  for (const e of events) {
    const whole = e.message ?? e.response ?? e
    if (typeof whole.model === 'string') model = whole.model
    const found = whole.usage ?? e.usage
    // A counter that is missing or null keeps its earlier value.
    if (found) usage = { ...usage, ...Object.fromEntries(Object.entries(found).filter(([, value]) => value !== null)) }
    if (Array.isArray(e.content)) said += e.content.map((b: Json) => (b.type === 'text' ? b.text : '')).join('')
    said += e.choices?.[0]?.message?.content ?? ''
  }
  return { usage, model, said }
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
// More than a request is likely to have. A picture has far fewer tokens than characters.
const tokens = (body: Json) =>
  Math.ceil(JSON.stringify(body, (_, value) => (typeof value === 'string' && /^(?:data:|[A-Za-z0-9+/=]{4000,}$)/.test(value) ? 'x'.repeat(6000) : value)).length / 3)

export class Relay {
  private readonly sessions = new Map<string, Session>()
  private constructor(private readonly server: Server, private readonly models: Models, private readonly upstream: Record<Provider, string>) {}

  static async open(models: Models, upstream = services) {
    const server = createServer()
    const relay = new Relay(server, models, upstream)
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
    }
    this.sessions.set(token, session)
    const base = 'http://127.0.0.1:' + (this.server.address() as AddressInfo).port + '/' + token
    return {
      env: {
        ANTHROPIC_BASE_URL: base + '/anthropic', ANTHROPIC_API_KEY: token,
        OPENAI_BASE_URL: base + '/openai/v1', OPENAI_API_KEY: token, TOOLS_URL: base + '/tools',
      },
      seen: session as Readonly<Pick<Session, 'spent' | 'guessed' | 'refused' | 'calls' | 'tools'>>,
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
    for await (const chunk of req as AsyncIterable<Buffer>) {
      if ((size += chunk.length) > 40e6) return this.refuse(res, 413, 'the request is too large')
      chunks.push(chunk)
    }
    let body: Json
    try {
      body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')
    } catch {
      return this.refuse(res, 400, 'send JSON')
    }
    const tool = path.match(/^\/tools\/([\w.-]+)$/)?.[1]
    if (tool && req.method === 'POST') {
      if (session.tools.length >= 1000) return this.refuse(res, 429, 'more than 1,000 tool calls in one run')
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
    if (!kind) return no(req.method + ' ' + path + ' is not allowed')
    const model = Object.hasOwn(this.models, String(body.model)) ? this.models[body.model] : undefined
    if (!model || model.provider !== kind.provider) return no('the model ' + String(body.model).slice(0, 100) + ' is not in the list of evaluations.models')
    const strange = Object.keys(body).filter((name) => !kind.fields.includes(name))
    if (strange.length) return no('these fields cannot be used in an evaluation: ' + strange.join(', ').slice(0, 300))
    const remote = [body.tools ?? []].flat().filter((t: Json) => t?.type !== undefined && !own.test(t.type))
    if (remote.length) return no('tools that run at the provider cannot be used in an evaluation: ' + remote.map((t: Json) => t.type).join(', ').slice(0, 300))

    const input = (tokens(body) * model.price.input) / 1e6
    const room = session.limit - session.spent - session.held - input
    const asked = body[kind.most] ?? body.max_tokens
    // Without a limit of its own, an answer may be as long as the money allows.
    const most = typeof asked === 'number' ? asked : Math.min(32_000, Math.floor((room * 1e6) / (model.price.output || 1e-9)))
    const hold = input + (most * model.price.output) / 1e6
    if (hold > session.limit - session.spent - session.held || most < 1) return no('this call could cross the limit of $' + session.limit + ' for one run')
    if (asked === undefined) body[kind.most] = most
    if (body.stream && path.endsWith('/chat/completions')) body.stream_options = { ...body.stream_options, include_usage: true }
    session.held += hold
    const work = this.forward(req, res, path, kind.provider, body, session, hold)
    session.open.add(work)
    await work.finally(() => session.open.delete(work))
  }

  private async forward(req: IncomingMessage, res: ServerResponse, path: string, provider: Provider, body: Json, session: Session, hold: number) {
    const call: ModelCall = { model: body.model, status: 0, request: body, response: '', cost: 0 }
    session.calls.push(call)
    let sent = false
    let streamed = false
    try {
      const key = process.env[keys[provider]] ?? ''
      const headers: Record<string, string> = { 'content-type': 'application/json' }
      for (const name of ['anthropic-version', 'anthropic-beta']) if (typeof req.headers[name] === 'string') headers[name] = req.headers[name]
      if (provider === 'anthropic') headers['x-api-key'] = key
      else headers.authorization = 'Bearer ' + key
      const response = await fetch(this.upstream[provider] + path.slice(('/' + provider).length), {
        method: 'POST', headers, body: JSON.stringify(body), redirect: 'error', signal: AbortSignal.any([session.end.signal, AbortSignal.timeout(600_000)]),
      })
      call.status = response.status
      sent = response.ok
      if (busy(response.status)) call.fault = provider + ' answered with status ' + response.status
      const type = response.headers.get('content-type') ?? 'application/json'
      streamed = type.includes('event-stream')
      const retry = response.headers.get('retry-after')
      res.writeHead(response.status, { 'content-type': type, ...(retry ? { 'retry-after': retry } : {}) })
      const decoder = new TextDecoder()
      for await (const chunk of response.body ?? []) {
        call.response += decoder.decode(chunk, { stream: true })
        // The product may have stopped listening. What it used still has to be counted.
        if (!res.destroyed) res.write(chunk)
      }
      if (streamed && /"type":\s*"(?:overloaded|api|rate_limit)_error"/.test(call.response)) call.fault = provider + ' broke off an answer'
      res.end()
    } catch (error) {
      if (!session.end.signal.aborted) call.fault = provider + ' cannot be reached: ' + (error as Error).message
      // It may have been billed.
      sent = true
      if (!res.headersSent) this.refuse(res, 502, 'the model service cannot be reached')
      else res.destroy()
    } finally {
      session.held -= hold
      const { usage, model } = readResponse(call.response, streamed)
      call.served = model
      const cost = usage && priced(usage, this.models[body.model].price)
      call.cost = cost ?? (sent ? hold : 0)
      session.spent += call.cost
      if (cost === undefined) session.guessed += call.cost
    }
  }
}
