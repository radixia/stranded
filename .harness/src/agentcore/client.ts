import { randomUUID } from 'node:crypto'
import { Agent } from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
import type { AgentCore } from '../config.js'
import { Gate, interruptible, redact, StepError } from '../process.js'
import { applyPatch, pack } from './checkout.js'
import {
  JOB_TIMEOUT, MAX_REQUEST, MAX_RESPONSE, response, SESSION_HEADER, VERSION,
  type Request, type Response, type Start,
} from './protocol.js'

// AWS allows 25 new sessions per second by default. Status requests are kept under the same figure.
const REQUESTS_PER_SECOND = 20

type Transport = {
  send(body: Buffer, signal: AbortSignal): Promise<Buffer>
  stop(signal: AbortSignal): Promise<void>
  pace?: Pace
  close?(): void
}
export type Job = { model: string; writable: boolean; prompt: string; instructions?: string; images?: Uint8Array[]; cap?: Start['cap'] }
export type Options = { signal?: AbortSignal; timeout?: number; poll?: number; backoff?: number }

async function collect(body: AsyncIterable<Uint8Array>) {
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of body) {
    size += chunk.length
    if (size > MAX_RESPONSE) throw Error('Worker response is too large')
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

// AWS counts requests for the whole account, so all steps take turns. When AWS still refuses some, because of
// a lower quota or another controller, everyone slows down together and then speeds up again little by little.
class Pace {
  private next = 0
  private cut = 0
  private rate: number
  constructor(private readonly most: number) {
    this.rate = most
  }
  async turn(signal: AbortSignal) {
    const now = Date.now()
    const at = (this.next = Math.max(now, this.next))
    this.next += 1000 / this.rate
    if (at > now) await sleep(at - now, undefined, { signal }).catch(() => signal.throwIfAborted())
  }
  accepted() {
    this.rate = Math.min(this.most, this.rate + 0.5)
  }
  refused() {
    // Refusals come in groups, all about the same second.
    if (Date.now() - this.cut < 1000) return
    this.cut = Date.now()
    this.rate = Math.max(1, this.rate / 2)
  }
}

// One client for all steps in a region: each has its own connections and looks up credentials by itself.
type Shared = { steps: number; pace: Pace; client: Promise<InstanceType<Sdk['BedrockAgentCoreClient']>> }
type Sdk = typeof import('@aws-sdk/client-bedrock-agentcore')
const clients = new Map<string, Shared>()
function connect(region: string) {
  const shared = clients.get(region) ?? {
    steps: 0,
    pace: new Pace(REQUESTS_PER_SECOND),
    client: import('@aws-sdk/client-bedrock-agentcore').then(({ BedrockAgentCoreClient }) => {
      // The SDK ignores HTTPS_PROXY. Node's own agent honours it from 22.21, ahead of its type definitions.
      const httpsAgent = new Agent({ keepAlive: true, proxyEnv: process.env } as object)
      return new BedrockAgentCoreClient({
        region,
        maxAttempts: 1, // call() below retries, so that one policy covers AWS and local workers.
        requestHandler: { httpsAgent, connectionTimeout: 10_000 },
      })
    }),
  }
  clients.set(region, shared)
  shared.steps++
  return shared
}

async function aws(settings: AgentCore, session: string): Promise<Transport> {
  // Loaded here so that local runs never pay for the SDK.
  const { InvokeAgentRuntimeCommand, StopRuntimeSessionCommand } = await import('@aws-sdk/client-bedrock-agentcore')
  const shared = connect(settings.region)
  const client = await shared.client
  const target = {
    agentRuntimeArn: settings.runtimeArn,
    runtimeSessionId: session,
    ...(settings.qualifier ? { qualifier: settings.qualifier } : {}),
  }
  return {
    pace: shared.pace,
    close() {
      if (--shared.steps) return
      clients.delete(settings.region)
      client.destroy()
    },
    async send(body, abortSignal) {
      const result = await client.send(
        new InvokeAgentRuntimeCommand({
          ...target, payload: body, contentType: 'application/json', accept: 'application/json',
        }),
        { abortSignal },
      )
      return collect(result.response as unknown as AsyncIterable<Uint8Array>)
    },
    async stop(abortSignal) {
      try {
        await client.send(new StopRuntimeSessionCommand(target), { abortSignal })
      } catch (error) {
        if ((error as Error).name !== 'ResourceNotFoundException') throw error
      }
    },
  }
}

const encode = (body: Request) => Buffer.from(JSON.stringify(body))
function local(endpoint: string, session: string, jobId: string): Transport {
  const send = async (body: Buffer, signal: AbortSignal) => {
    const result = await fetch(new URL('/invocations', endpoint), {
      method: 'POST',
      body: body as Uint8Array<ArrayBuffer>,
      signal,
      redirect: 'error',
      headers: { 'content-type': 'application/json', [SESSION_HEADER]: session },
    })
    if (!result.ok || !result.body) {
      await result.body?.cancel()
      throw Object.assign(Error('Worker answered HTTP ' + result.status), { status: result.status })
    }
    return collect(result.body as unknown as AsyncIterable<Uint8Array>)
  }
  return {
    send,
    async stop(signal) {
      await send(encode({ version: VERSION, action: 'stop', jobId }), signal)
    },
  }
}

// Only faults that say nothing about the job itself. RuntimeClientError (424) is the worker's own
// failure, and quota or permission errors do not fix themselves. AbortError is one try running out of time
// in the AWS SDK: when the whole step is over, retry() throws before asking.
const transientNames = new Set([
  'ThrottlingException', 'InternalServerException', 'RetryableConflictException', 'ServiceUnavailableException',
  'AbortError', 'TimeoutError', 'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'EAI_AGAIN', 'UND_ERR_SOCKET',
  'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'UND_ERR_CONNECT_TIMEOUT', 'ERR_STREAM_PREMATURE_CLOSE',
])
function transient(error: unknown): boolean {
  const e = error as { name?: string; code?: string; status?: number; message?: string; cause?: unknown }
  if (!e || typeof e !== 'object') return false
  return (
    [429, 500, 502, 503, 504].includes(e.status ?? 0) ||
    transientNames.has(e.name ?? '') ||
    transientNames.has(e.code ?? '') ||
    e.message === 'aborted' || // Node's name for a response cut off half way.
    transient(e.cause)
  )
}

const throttled = (error: unknown) =>
  (error as Error)?.name === 'ThrottlingException' || (error as { status?: number })?.status === 429

async function retry<T>(
  action: (signal: AbortSignal) => Promise<T>, limit: number, overall: AbortSignal, base: number, pace?: Pace,
) {
  let faults = 0
  for (let attempt = 1; ; attempt++) {
    overall.throwIfAborted()
    // Before the time limit of this try starts.
    await pace?.turn(overall)
    try {
      const result = await action(AbortSignal.any([overall, AbortSignal.timeout(limit)]))
      pace?.accepted()
      return result
    } catch (error) {
      overall.throwIfAborted()
      // Being throttled says nothing against this step, and giving up would throw away work already paid for.
      if (throttled(error)) pace?.refused()
      else if (++faults === 6 || !transient(error)) throw error
      // Full jitter: hundreds of steps throttled together must not come back together.
      await sleep(Math.random() * Math.min(20_000, base * 2 ** attempt), undefined, { signal: overall }).catch(() => {})
    }
  }
}

export const runAgentCore = (settings: AgentCore, job: Job, cwd: string, options: Options = {}) =>
  interruptible((interrupt) => invoke(settings, job, cwd, options, interrupt))

// A checkout is held several times over while it is packed and sent, so hundreds at once could fill the memory.
const packing = new Gate(4)
const uploading = new Gate(100_000_000)

async function invoke(settings: AgentCore, job: Job, cwd: string, options: Options, interrupt: AbortSignal) {
  const { timeout = JOB_TIMEOUT, poll = 1000, backoff = 500 } = options
  const deadline = AbortSignal.timeout(timeout)
  const overall = AbortSignal.any([interrupt, deadline, ...(options.signal ? [options.signal] : [])])
  const jobId = randomUUID()
  // One session, and on AWS one microVM, per step. IDs need at least 33 characters.
  // https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-sessions.html
  const session = 'stranded-' + randomUUID()
  const transport = settings.endpoint
    ? local(settings.endpoint, session, jobId)
    : await aws(settings, session)

  // Sending the same job ID again returns the same job, so a retry never starts the work twice.
  const call = async (body: Buffer, limit: number): Promise<Response> => {
    const raw = await retry((signal) => transport.send(body, signal), limit, overall, backoff, transport.pace)
    let parsed: unknown
    try {
      parsed = JSON.parse(raw.toString('utf8'))
    } catch {
      throw Error('Worker did not answer with JSON')
    }
    const result = response.safeParse(parsed)
    if (!result.success) throw Error('Worker answer does not match the protocol')
    if (result.data.jobId !== jobId) throw Error('Worker answered for another job')
    return result.data
  }

  const upload = async () => {
    const start: Start = {
      version: VERSION, action: 'start', jobId, prompt: job.prompt, instructions: job.instructions, images: job.images?.map((bytes) => Buffer.from(bytes).toString('base64')), model: job.model,
      region: settings.region, writable: job.writable, cap: job.cap, checkout: '',
    }
    const room = MAX_REQUEST - encode(start).length
    const packed = await packing.enter()
    let sent = () => {}
    try {
      overall.throwIfAborted()
      const { base, archive } = await pack(cwd, Math.floor(room / 4) * 3)
      start.checkout = archive.toString('base64')
      // The next checkout is packed only when there is room for this one.
      sent = await uploading.enter(start.checkout.length)
      packed()
      started = true
      return { base, state: await call(encode(start), 300_000) }
    } finally {
      packed()
      sent()
    }
  }

  let started = false
  try {
    let { base, state } = await upload()
    for (let wait = poll; state.status === 'running'; wait = Math.min(wait * 1.5, 5000)) {
      await sleep(wait, undefined, { signal: overall }).catch(() => overall.throwIfAborted())
      state = await call(encode({ version: VERSION, action: 'status', jobId }), 60_000)
    }
    if (state.status === 'failed')
      throw new StepError('Worker failed: ' + state.error.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ' '), state)
    if (state.status !== 'done') throw Error('Worker lost the job. Its session may have ended early.')
    if (!job.writable && state.patch !== undefined) throw Error('Worker returned changes for a read-only step')
    if (state.patch) await applyPatch(cwd, base, Buffer.from(state.patch, 'base64'))
    return { output: state.output.trim(), usage: state.usage }
  } catch (error) {
    if (deadline.aborted) throw Error('AgentCore step timed out after ' + Math.round(timeout / 1000) + ' s')
    // More sessions than the account may have. It passes when others end.
    const quota = (error as Error).name === 'ServiceQuotaExceededException'
    // No agent ran, so nothing has to be counted.
    if (quota || !started) throw new StepError((error as Error).message, { usage: { inputTokens: 0, outputTokens: 0 }, kind: quota ? 'throttled' : undefined })
    throw error
  } finally {
    // Its own time limit: the step's may already be spent.
    if (started)
      await retry((signal) => transport.stop(signal), 5000, AbortSignal.timeout(15_000), backoff).catch((error) =>
        console.warn('Could not stop AgentCore session', session + ':', redact((error as Error).message)),
      )
    transport.close?.()
  }
}
