import { existsSync } from 'node:fs'
import { createServer, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { pathToFileURL } from 'node:url'
import type { Model } from '@strands-agents/sdk'
import { clip, discard, environment, isolated, redact, run, StepError, temp } from '../process.js'
import { fsTool, runStrands, type Execute } from '../strands-coder.js'
import { unpack } from './checkout.js'
import {
  LEASE, MAX_OUTPUT, MAX_REQUEST, MAX_RETRY_AFTER, request, SESSION_HEADER, VERSION, type Response, type Start,
} from './protocol.js'

// The Dockerfile creates this file and nothing else does. AgentCore gives every session its own microVM,
// where Bubblewrap may not work, so there the microVM is the boundary. No setting or environment
// variable can claim that on a controller machine.
const MARKER = '/etc/stranded-microvm-worker'

// Inside the microVM only our own file helper runs, with no credentials in its environment. It refuses
// absolute paths, "..", symlinks, .git and environment files.
const contained: Execute = async (cwd, argv) => {
  const scratch = temp()
  try {
    const { PATH, LANG } = environment()
    return await run({ cwd, argv, env: { PATH, LANG, HOME: scratch, TMPDIR: scratch } })
  } finally {
    discard(scratch)
  }
}

type Job = { id: string; cancel: AbortController; lease: NodeJS.Timeout; state: Response }
type Settings = { microvm: boolean; model?: (start: Start) => Model; lease?: number }

export function createWorker({ microvm, model, lease = LEASE }: Settings) {
  const jobs = new Map<string, Job>()
  let owner = ''
  const execute = microvm ? contained : isolated

  async function work(start: Start, signal: AbortSignal): Promise<Response> {
    const root = temp('stranded-worker-')
    const reply = { version: VERSION, jobId: start.jobId } as const
    try {
      const checkout = await unpack(root, Buffer.from(start.checkout, 'base64'))
      signal.throwIfAborted()
      const spec = { runner: 'strands', cli: 'strands', provider: 'bedrock', model: start.model } as const
      const { output, usage } = await runStrands(spec, checkout.cwd, start.prompt, start.writable, {
        // The model client is built here, inside the session: AgentCore starts microVMs from a snapshot,
        // and a client made earlier would hold credentials from before the session existed.
        // https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-sessions.html
        model: model?.(start), region: start.region, cap: start.cap, instructions: start.instructions, images: start.images?.map((text) => Buffer.from(text, 'base64')), execute, signal,
      })
      if (output.length > MAX_OUTPUT) throw Error('The answer is larger than 1 MB')
      const patch = start.writable ? await checkout.diff() : undefined
      return { ...reply, status: 'done', output, usage, ...(patch?.length ? { patch: patch.toString('base64') } : {}) }
    } catch (error) {
      const { usage, kind, retryAfterMs } = error instanceof StepError ? error : ({} as Partial<StepError>)
      return {
        ...reply, status: 'failed', error: clip(redact(String((error as Error).message)), 2000), usage, kind,
        ...(retryAfterMs === undefined ? {} : { retryAfterMs: Math.min(retryAfterMs, MAX_RETRY_AFTER) }),
      }
    } finally {
      discard(root)
    }
  }

  function begin(session: string, start: Start) {
    const cancel = new AbortController()
    const expire = () => {
      cancel.abort(Error('The controller went away'))
      jobs.delete(session)
    }
    const job: Job = {
      id: start.jobId,
      cancel,
      lease: setTimeout(expire, lease).unref(),
      state: { version: VERSION, jobId: start.jobId, status: 'running' },
    }
    jobs.set(session, job)
    const began = Date.now()
    // Never log prompts, answers, file names or error text: they can hold customer code.
    const log = (event: string) => console.log(JSON.stringify({ event, jobId: job.id, ms: Date.now() - began }))
    log('started')
    void work(start, cancel.signal).then((state) => {
      job.state = state
      log(state.status)
    })
    return job
  }

  function answer(session: string, body: ReturnType<typeof request.parse>): Response {
    const reply = { version: VERSION, jobId: body.jobId } as const
    // A microVM belongs to one session. Sharing it would mix two features' files.
    if (microvm && (owner ||= session) !== session)
      return { ...reply, status: 'failed', error: 'This worker belongs to another session' }
    let job = jobs.get(session)
    if (body.action === 'start' && !job) job = begin(session, body)
    if (job && job.id !== body.jobId)
      return { ...reply, status: 'failed', error: 'This session already has another job' }
    if (body.action === 'stop') {
      job?.cancel.abort(Error('Stopped by the controller'))
      clearTimeout(job?.lease)
      jobs.delete(session)
      return { ...reply, status: 'stopped' }
    }
    if (!job) return { ...reply, status: 'unknown' }
    job.lease.refresh()
    return job.state
  }

  async function read(req: IncomingMessage) {
    const chunks: Buffer[] = []
    let size = 0
    for await (const chunk of req as AsyncIterable<Buffer>) {
      if ((size += chunk.length) > MAX_REQUEST) throw Error('Request too large')
      chunks.push(chunk)
    }
    return request.parse(JSON.parse(Buffer.concat(chunks).toString('utf8')))
  }

  // https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-http-protocol-contract.html
  return createServer(async (req, res) => {
    const send = (status: number, body: object) => {
      res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(body))
    }
    try {
      // HealthyBusy keeps the session alive while a job runs between two polls.
      if (req.method === 'GET' && req.url === '/ping') {
        const busy = [...jobs.values()].some((job) => job.state.status === 'running')
        return send(200, { status: busy ? 'HealthyBusy' : 'Healthy' })
      }
      if (req.method !== 'POST' || req.url !== '/invocations') return send(404, { error: 'Not found' })
      // A web page can reach a local port, but not with this type and a loopback host name.
      const host = (req.headers.host ?? '').replace(/:\d+$/, '')
      if (!/^application\/json\b/.test(req.headers['content-type'] ?? '')) return send(415, { error: 'Expected JSON' })
      if (!microvm && !['127.0.0.1', 'localhost', '[::1]'].includes(host)) return send(403, { error: 'Local only' })
      const session = req.headers[SESSION_HEADER]
      if (typeof session !== 'string' || !session) return send(400, { error: 'Missing session ID' })
      send(200, answer(session, await read(req)))
    } catch {
      send(400, { error: 'Invalid request' })
    }
  })
}

export async function serve(settings: Omit<Settings, 'microvm'> = {}) {
  const microvm = existsSync(MARKER)
  if (!microvm) {
    // Fail at start, not at the first write, when this machine has no working sandbox.
    const probe = temp()
    try {
      await isolated(probe, [fsTool, 'list', '.'], false)
    } finally {
      discard(probe)
    }
  }
  const server = createWorker({ ...settings, microvm })
  const port = microvm ? 8080 : Number(process.env.STRANDED_WORKER_PORT ?? 8080)
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(port, microvm ? '0.0.0.0' : '127.0.0.1', resolve)
  })
  const boundary = microvm ? 'microvm' : 'write sandbox'
  console.log(JSON.stringify({ event: 'listening', port: (server.address() as AddressInfo).port, boundary }))
  return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  serve().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
