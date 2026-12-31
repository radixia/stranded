// Stands in for the model providers on 127.0.0.1. It speaks the streaming formats that the pinned Strands SDK
// uses: Anthropic Messages, OpenAI Responses and Bedrock ConverseStream. Nothing in the harness knows about it:
// the providers' own SDKs read the address from ANTHROPIC_BASE_URL, OPENAI_BASE_URL and
// AWS_ENDPOINT_URL_BEDROCK_RUNTIME.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer as createServer2 } from 'node:http2'
import type { AddressInfo, Server, Socket } from 'node:net'
import { setTimeout as sleep } from 'node:timers/promises'
import { crc32 } from 'node:zlib'
import { decide, type Action, type Result, type Turn } from './scripted-agent.js'

export type Fault =
  | { kind: 'status'; status: number; retryAfter?: number } // 429, 500, 503, 529, ...
  | { kind: 'refuse' } // The connection ends before any answer.
  | { kind: 'cut' } // It ends in the middle of the answer.
  | { kind: 'overload' } // An error inside a stream that had started well.
  | { kind: 'slow'; ms: number } // A long pause in the middle.
  | { kind: 'garbage' } // The stream is not in the provider's format.
  | { kind: 'nonsense' } // Well-formed, but calls a tool that does not exist with arguments that are not JSON.
export type Options = {
  // Time to the first token and between chunks.
  first?: () => number
  chunk?: () => number
  chunks?: number
  fault?: (request: number, prompt: string) => Fault | undefined
  // Requests accepted in each second, as a provider's rate limit. Others get 429.
  perSecond?: number
  retryAfter?: number
}
export type Seen = { at: number; provider: string; status: number; attempt: string; authorized: boolean; usage?: Usage }
type Frame = [type: string, body: object]
type Provider = {
  name: string
  read: (body: any) => { prompt: string; results: Result[]; cached: boolean }
  frames: (turn: Call[] | string, chunks: number, usage: Usage) => Frame[]
  encode: (frame: Frame) => string | Buffer
  overload: Frame
  type: string
}
type Call = { id: string; name: string; input: string }
type Usage = { fresh: number; cached: number; written: number; output: number }

const split = (text: string, chunks: number) => {
  const size = Math.max(1, Math.ceil(text.length / chunks))
  return Array.from({ length: Math.ceil(text.length / size) }, (_, i) => text.slice(i * size, (i + 1) * size))
}
const text = (value: unknown): string =>
  typeof value === 'string' ? value : Array.isArray(value) ? value.map((part) => part.text ?? '').join('') : ''
const sse = ([type, body]: Frame) => 'event: ' + type + '\ndata: ' + JSON.stringify({ type, ...body }) + '\n\n'

const anthropic: Provider = {
  name: 'anthropic',
  type: 'text/event-stream',
  read: (body) => {
    const blocks = body.messages.flatMap((m: any) => (typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content))
    const uses = new Map<string, Action>(blocks.filter((b: any) => b.type === 'tool_use').map((b: any) => [b.id, b.input]))
    return {
      prompt: text(blocks.filter((b: any) => b.type === 'text').slice(0, 1)),
      results: blocks.filter((b: any) => b.type === 'tool_result')
        .map((b: any) => ({ ...uses.get(b.tool_use_id)!, text: text(b.content), failed: !!b.is_error })),
      cached: JSON.stringify(body).includes('"cache_control"'),
    }
  },
  frames: (turn, chunks, usage) => {
    const blocks = typeof turn === 'string'
      ? [{ start: { type: 'text', text: '' }, deltas: split(turn, chunks).map((text) => ({ type: 'text_delta', text })) }]
      : turn.map(({ id, name, input }) => ({
          start: { type: 'tool_use', id, name, input: {} },
          deltas: split(input, chunks).map((partial_json) => ({ type: 'input_json_delta', partial_json })),
        }))
    return [
      ['message_start', { message: {
        id: 'msg_test', type: 'message', role: 'assistant', model: 'stand-in', content: [], stop_reason: null, stop_sequence: null,
        usage: { input_tokens: usage.fresh, cache_read_input_tokens: usage.cached, cache_creation_input_tokens: usage.written, output_tokens: 1 },
      } }],
      ...blocks.flatMap(({ start, deltas }, index): Frame[] => [
        ['content_block_start', { index, content_block: start }],
        ...deltas.map((delta): Frame => ['content_block_delta', { index, delta }]),
        ['content_block_stop', { index }],
      ]),
      ['message_delta', {
        delta: { stop_reason: typeof turn === 'string' ? 'end_turn' : 'tool_use', stop_sequence: null },
        usage: { output_tokens: usage.output },
      }],
      ['message_stop', {}],
    ]
  },
  encode: sse,
  overload: ['error', { error: { type: 'overloaded_error', message: 'Overloaded' } }],
}

const openai: Provider = {
  name: 'openai',
  type: 'text/event-stream',
  read: (body) => {
    const uses = new Map<string, Action>(body.input.filter((i: any) => i.type === 'function_call')
      .map((i: any) => [i.call_id, JSON.parse(i.arguments)]))
    return {
      prompt: text(body.input.find((i: any) => i.role === 'user')?.content),
      results: body.input.filter((i: any) => i.type === 'function_call_output').map((i: any) => {
        const output = text(i.output)
        return { ...uses.get(i.call_id)!, text: output, failed: /^\[?Error|^Error/i.test(output) }
      }),
      cached: false,
    }
  },
  frames: (turn, chunks, usage) => [
    ['response.created', { response: { id: 'resp_test' } }],
    ...(typeof turn === 'string'
      ? split(turn, chunks).map((delta): Frame => ['response.output_text.delta', { item_id: 'item', delta }])
      : turn.flatMap(({ id, name, input }, index): Frame[] => [
          ['response.output_item.added', { output_index: index, item: { type: 'function_call', id: 'fc_' + id, call_id: id, name, arguments: '' } }],
          ...split(input, chunks).map((delta): Frame => ['response.function_call_arguments.delta', { item_id: 'fc_' + id, delta }]),
          ['response.function_call_arguments.done', { item_id: 'fc_' + id, arguments: input }],
        ])),
    ['response.completed', { response: { id: 'resp_test', output: [], usage: {
      input_tokens: usage.fresh + usage.cached, output_tokens: usage.output, total_tokens: usage.fresh + usage.cached + usage.output,
      input_tokens_details: { cached_tokens: usage.cached }, output_tokens_details: { reasoning_tokens: 0 },
    } } }],
  ],
  encode: sse,
  overload: ['error', { code: 'server_is_overloaded', message: 'Overloaded' }],
}

// https://docs.aws.amazon.com/AmazonS3/latest/API/RESTSelectObjectAppendix.html describes the framing.
function eventStream([type, body]: Frame) {
  const exception = type.endsWith('Exception')
  const headers = Buffer.concat(
    [[':message-type', exception ? 'exception' : 'event'], [exception ? ':exception-type' : ':event-type', type],
      [':content-type', 'application/json']].map(([name, value]) => {
      const size = Buffer.alloc(2)
      size.writeUInt16BE(value.length)
      return Buffer.concat([Buffer.from([name.length]), Buffer.from(name), Buffer.from([7]), size, Buffer.from(value)])
    }))
  const payload = Buffer.from(JSON.stringify(body))
  const out = Buffer.alloc(16 + headers.length + payload.length)
  out.writeUInt32BE(out.length, 0)
  out.writeUInt32BE(headers.length, 4)
  out.writeUInt32BE(crc32(out.subarray(0, 8)), 8)
  headers.copy(out, 12)
  payload.copy(out, 12 + headers.length)
  out.writeUInt32BE(crc32(out.subarray(0, out.length - 4)), out.length - 4)
  return out
}
const bedrock: Provider = {
  name: 'bedrock',
  type: 'application/vnd.amazon.eventstream',
  read: (body) => {
    const blocks = body.messages.flatMap((m: any) => m.content)
    const uses = new Map<string, Action>(blocks.filter((b: any) => b.toolUse).map((b: any) => [b.toolUse.toolUseId, b.toolUse.input]))
    return {
      prompt: blocks.find((b: any) => b.text)?.text ?? '',
      results: blocks.filter((b: any) => b.toolResult).map(({ toolResult: r }: any) => ({
        ...uses.get(r.toolUseId)!, text: text(r.content), failed: r.status === 'error',
      })),
      cached: JSON.stringify(body).includes('"cachePoint"'),
    }
  },
  frames: (turn, chunks, usage) => [
    ['messageStart', { role: 'assistant' }],
    ...(typeof turn === 'string'
      ? [...split(turn, chunks).map((text): Frame => ['contentBlockDelta', { contentBlockIndex: 0, delta: { text } }]),
          ['contentBlockStop', { contentBlockIndex: 0 }] as Frame]
      : turn.flatMap(({ id, name, input }, contentBlockIndex): Frame[] => [
          ['contentBlockStart', { contentBlockIndex, start: { toolUse: { toolUseId: id, name } } }],
          ...split(input, chunks).map((input): Frame => ['contentBlockDelta', { contentBlockIndex, delta: { toolUse: { input } } }]),
          ['contentBlockStop', { contentBlockIndex }],
        ])),
    ['messageStop', { stopReason: typeof turn === 'string' ? 'end_turn' : 'tool_use' }],
    ['metadata', { usage: {
      inputTokens: usage.fresh, outputTokens: usage.output, cacheReadInputTokens: usage.cached, cacheWriteInputTokens: usage.written,
      totalTokens: usage.fresh + usage.cached + usage.written + usage.output,
    }, metrics: { latencyMs: 1 } }],
  ],
  encode: eventStream,
  overload: ['serviceUnavailableException', { message: 'Overloaded' }],
}

export async function modelServer(options: Options = {}) {
  const seen: Seen[] = []
  let requests = 0
  let active = 0
  let peak = 0
  let accepted: number[] = []

  async function answer(provider: Provider, req: IncomingMessage, res: ServerResponse) {
    const number = ++requests
    const chunks: Buffer[] = []
    for await (const chunk of req as AsyncIterable<Buffer>) chunks.push(chunk)
    const body = Buffer.concat(chunks)
    const { prompt, results, cached } = provider.read(JSON.parse(body.toString('utf8')))
    const now = Date.now()
    accepted = accepted.filter((at) => at > now - 1000)
    let fault = options.fault?.(number, prompt)
    if (options.perSecond !== undefined && accepted.length >= options.perSecond)
      fault = { kind: 'status', status: 429, retryAfter: options.retryAfter ?? 1 }
    const status = fault?.kind === 'status' ? fault.status : 200
    const entry: Seen = {
      at: now, provider: provider.name, status, attempt: String(req.headers['x-stainless-retry-count'] ?? ''),
      authorized: !!(req.headers['x-api-key'] || req.headers.authorization),
    }
    seen.push(entry)
    if (fault?.kind === 'refuse') return void res.destroy()
    if (fault?.kind === 'status') {
      const type = { 429: 'rate_limit_error', 529: 'overloaded_error' }[fault.status] ?? 'api_error'
      res.writeHead(fault.status, {
        'content-type': 'application/json',
        ...(fault.retryAfter === undefined ? {} : { 'retry-after': String(fault.retryAfter) }),
        ...(provider === bedrock
          ? { 'x-amzn-errortype': fault.status === 429 ? 'ThrottlingException' : 'ServiceUnavailableException' } : {}),
      })
      return void res.end(JSON.stringify({ type: 'error', message: type, error: { type, message: type } }))
    }
    accepted.push(now)
    peak = Math.max(peak, ++active)
    try {
      await sleep(options.first?.() ?? 0)
      const turn: Turn = decide(prompt, results)
      const calls = (actions: Action[]) =>
        actions.map((action, i) => ({ id: 'tool_' + results.length + '_' + i, name: 'workspace_file', input: JSON.stringify(action) }))
      const reply = fault?.kind === 'nonsense' ? [{ id: 'tool_x' + number, name: 'no_such_tool', input: '{"half' }]
        : 'answer' in turn ? turn.answer : calls(turn.actions)
      const input = Math.ceil(body.length / 4)
      const part = cached ? Math.ceil(input / 20) : 0
      const usage = { fresh: cached ? part : input, written: part, cached: cached ? input - 2 * part : 0, output: Math.ceil(JSON.stringify(reply).length / 4) }
      entry.usage = usage
      const frames = provider.frames(reply, options.chunks ?? 4, usage)
      res.writeHead(200, { 'content-type': provider.type })
      const middle = Math.floor(frames.length / 2)
      for (const [i, frame] of frames.entries()) {
        if (res.destroyed) return
        if (i === middle && fault?.kind === 'cut') {
          await sleep(20) // Let the first half leave, or the client sees no answer at all.
          return void res.destroy()
        }
        if (i === middle && fault?.kind === 'slow') await sleep(fault.ms)
        const bytes = i === middle && fault?.kind === 'overload' ? provider.encode(provider.overload)
          : i === middle && fault?.kind === 'garbage' ? 'event: message_delta\ndata: {"half\n\n' + '\0'.repeat(64)
          : provider.encode(frame)
        res.write(bytes)
        if (i === middle && (fault?.kind === 'overload' || fault?.kind === 'garbage')) break
        const pause = options.chunk?.() ?? 0
        if (pause) await sleep(pause)
      }
      res.end()
    } finally {
      active--
    }
  }
  const handler = (http2: boolean) => (req: IncomingMessage, res: ServerResponse) => {
    const provider = http2 ? (/\/converse-stream$/.test(req.url!) ? bedrock : undefined)
      : req.url!.startsWith('/v1/messages') ? anthropic : req.url === '/v1/responses' ? openai : undefined
    if (!provider || req.method !== 'POST') return void res.writeHead(404).end()
    answer(provider, req, res).catch((error) => {
      if (!res.destroyed) console.error('model server', error)
      res.destroy()
    })
  }
  // The AWS SDK uses HTTP/2 for Bedrock, the other two HTTP/1.1. Node's compatible API covers both.
  const servers: Server[] = [createServer(handler(false)), createServer2(handler(true) as never) as unknown as Server]
  const sockets = new Set<Socket>()
  const [http, http2] = await Promise.all(servers.map(async (server) => {
    server.on('connection', (socket) => (sockets.add(socket), socket.once('close', () => sockets.delete(socket))))
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', 1024, ready))
    return 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  }))
  return {
    seen,
    peak: () => peak,
    // What the runners need to use only this server, with keys that work nowhere. Remove the empty ones.
    env: {
      ANTHROPIC_BASE_URL: http, ANTHROPIC_API_KEY: 'fake-anthropic-key', ANTHROPIC_AUTH_TOKEN: '',
      OPENAI_BASE_URL: http + '/v1', OPENAI_API_KEY: 'fake-openai-key',
      AWS_ENDPOINT_URL_BEDROCK_RUNTIME: http2, AWS_ACCESS_KEY_ID: 'fake-aws-key', AWS_SECRET_ACCESS_KEY: 'fake-aws-secret',
      AWS_SESSION_TOKEN: '', AWS_BEARER_TOKEN_BEDROCK: '', AWS_PROFILE: '', AWS_REGION: 'eu-west-1', AWS_EC2_METADATA_DISABLED: 'true',
      NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost',
    } as Record<string, string>,
    close() {
      for (const server of servers) server.close()
      for (const socket of sockets) socket.destroy()
    },
  }
}

// Repeats the same choices for the same seed. Each kind of fault hits its share of the requests.
export function randomFaults(seed: number, shares: [number, Fault][]) {
  let state = seed
  return () => {
    // mulberry32
    let t = (state = (state + 0x6d2b79f5) | 0)
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    let at = ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
    for (const [share, fault] of shares) if ((at -= share) < 0) return fault
  }
}
export const complete = (set: Record<string, string>) =>
  Object.fromEntries(Object.entries({ ...process.env, ...set }).filter(([, value]) => value)) as Record<string, string>
export async function withEnv<T>(set: Record<string, string>, action: () => Promise<T>) {
  const saved = Object.keys(set).map((key) => [key, process.env[key]] as const)
  for (const [key, value] of Object.entries(set)) value ? (process.env[key] = value) : delete process.env[key]
  try {
    return await action()
  } finally {
    for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value)
  }
}
