import { randomUUID } from 'node:crypto'
import { Agent } from 'node:https'
import { setTimeout as sleep } from 'node:timers/promises'
import type { AgentCore } from '../config.js'
import { applyPatch, pack } from './checkout.js'
import {
  JOB_TIMEOUT, MAX_REQUEST, MAX_RESPONSE, response, SESSION_HEADER, VERSION,
  type Request, type Response, type Start,
} from './protocol.js'

type Transport = {
  send(body: string, signal: AbortSignal): Promise<Buffer>
  stop(signal: AbortSignal): Promise<void>
}
export type Job = { model: string; writable: boolean; prompt: string }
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

async function aws(settings: AgentCore, session: string): Promise<Transport> {
  // Loaded here so that local runs never pay for the SDK.
  const { BedrockAgentCoreClient, InvokeAgentRuntimeCommand, StopRuntimeSessionCommand } = await import(
    '@aws-sdk/client-bedrock-agentcore'
  )
  // The SDK ignores HTTPS_PROXY. Node's own agent honours it from 22.21, ahead of its type definitions.
  const httpsAgent = new Agent({ keepAlive: true, proxyEnv: process.env } as object)
  const client = new BedrockAgentCoreClient({
    region: settings.region,
    maxAttempts: 1, // call() below retries, so that one policy covers AWS and local workers.
    requestHandler: { httpsAgent, connectionTimeout: 10_000 },
  })
  const target = {
    agentRuntimeArn: settings.runtimeArn,
    runtimeSessionId: session,
    ...(settings.qualifier ? { qualifier: settings.qualifier } : {}),
  }
  return {
    async send(body, abortSignal) {
      const result = await client.send(
        new InvokeAgentRuntimeCommand({
          ...target, payload: Buffer.from(body), contentType: 'application/json', accept: 'application/json',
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

function local(endpoint: string, session: string, jobId: string): Transport {
  const send = async (body: string, signal: AbortSignal) => {
    const result = await fetch(new URL('/invocations', endpoint), {
      method: 'POST',
      body,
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
      await send(JSON.stringify({ version: VERSION, action: 'stop', jobId } satisfies Request), signal)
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

async function retry<T>(action: (signal: AbortSignal) => Promise<T>, limit: number, overall: AbortSignal, base: number) {
  for (let attempt = 1; ; attempt++) {
    overall.throwIfAborted()
    try {
      return await action(AbortSignal.any([overall, AbortSignal.timeout(limit)]))
    } catch (error) {
      overall.throwIfAborted()
      if (attempt === 6 || !transient(error)) throw error
      // Full jitter: hundreds of steps throttled together must not come back together.
      await sleep(Math.random() * Math.min(20_000, base * 2 ** attempt), undefined, { signal: overall }).catch(() => {})
    }
  }
}

// Without this, Ctrl-C would leave paid sessions running until the worker's lease ends.
const live = new Map<AbortController, Promise<unknown>>()
const signals = ['SIGINT', 'SIGTERM'] as const
const interrupted = async (signal: NodeJS.Signals) => {
  const steps = [...live]
  for (const [controller] of steps) controller.abort(Error('Interrupted by ' + signal))
  await Promise.allSettled(steps.map(([, step]) => step))
  for (const name of signals) process.removeListener(name, interrupted)
  if (!process.listenerCount(signal)) process.kill(process.pid, signal)
}

export function runAgentCore(settings: AgentCore, job: Job, cwd: string, options: Options = {}) {
  const controller = new AbortController()
  const step = invoke(settings, job, cwd, options, controller.signal).finally(() => {
    live.delete(controller)
    if (!live.size) for (const name of signals) process.removeListener(name, interrupted)
  })
  if (!live.size) for (const name of signals) process.on(name, interrupted)
  live.set(controller, step)
  return step
}

async function invoke(settings: AgentCore, job: Job, cwd: string, options: Options, interrupt: AbortSignal) {
  const { timeout = JOB_TIMEOUT, poll = 1000, backoff = 500 } = options
  const deadline = AbortSignal.timeout(timeout)
  const overall = AbortSignal.any([interrupt, deadline, ...(options.signal ? [options.signal] : [])])
  const jobId = randomUUID()
  const start: Start = {
    version: VERSION, action: 'start', jobId, prompt: job.prompt, model: job.model,
    region: settings.region, writable: job.writable, checkout: '',
  }
  const room = MAX_REQUEST - Buffer.byteLength(JSON.stringify(start))
  const { commit, archive } = await pack(cwd, Math.floor(room / 4) * 3)
  start.checkout = archive.toString('base64')

  // One session, and on AWS one microVM, per step. IDs need at least 33 characters.
  // https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-sessions.html
  const session = 'stranded-' + randomUUID()
  const transport = settings.endpoint
    ? local(settings.endpoint, session, jobId)
    : await aws(settings, session)

  // Sending the same job ID again returns the same job, so a retry never starts the work twice.
  const call = async (body: Request, limit: number): Promise<Response> => {
    const text = JSON.stringify(body)
    const raw = await retry((signal) => transport.send(text, signal), limit, overall, backoff)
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

  try {
    let state = await call(start, 300_000)
    for (let wait = poll; state.status === 'running'; wait = Math.min(wait * 1.5, 5000)) {
      await sleep(wait, undefined, { signal: overall }).catch(() => overall.throwIfAborted())
      state = await call({ version: VERSION, action: 'status', jobId }, 60_000)
    }
    if (state.status === 'failed')
      throw Error('Worker failed: ' + state.error.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ' '))
    if (state.status !== 'done') throw Error('Worker lost the job. Its session may have ended early.')
    if (!job.writable && state.patch !== undefined) throw Error('Worker returned changes for a read-only step')
    if (state.patch) await applyPatch(cwd, commit, Buffer.from(state.patch, 'base64'))
    return { output: state.output.trim(), usage: state.usage }
  } catch (error) {
    if (deadline.aborted) throw Error('AgentCore step timed out after ' + Math.round(timeout / 1000) + ' s')
    throw error
  } finally {
    // Its own time limit: the step's may already be spent.
    await retry((signal) => transport.stop(signal), 5000, AbortSignal.timeout(15_000), backoff).catch((error) =>
      console.warn('Could not stop AgentCore session', session + ':', (error as Error).message),
    )
  }
}
