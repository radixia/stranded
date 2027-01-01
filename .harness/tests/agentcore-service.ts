// Stands in for the AgentCore data plane on 127.0.0.1, in front of real local workers. The AWS SDK finds it
// through AWS_ENDPOINT_URL_BEDROCK_AGENTCORE. It limits requests and new sessions per second as AWS does.
// `refuse` turns away that many requests at the start, because a slow machine may never reach a limit per second.
import { createServer, request, Agent } from 'node:http'
import type { AddressInfo } from 'node:net'
import { SESSION_HEADER, VERSION } from '../src/agentcore/protocol.js'

export async function agentCoreService(workers: string[], limits: { requests?: number; sessions?: number; refuse?: number } = {}) {
  const counts = { requests: 0, throttled: 0, starts: 0, stops: 0, peakPerSecond: 0, connections: 0, peakConnections: 0 }
  const jobs = new Map<string, { worker: string; jobId: string }>()
  const agent = new Agent({ keepAlive: true })
  let recent: number[] = []
  let opened: number[] = []
  let next = 0
  const forward = (worker: string, session: string, body: Buffer) =>
    new Promise<{ status: number; body: Buffer }>((resolve, reject) => {
      const out = request(worker + '/invocations', {
        method: 'POST', agent, headers: { 'content-type': 'application/json', 'content-length': body.length, [SESSION_HEADER]: session },
      }, async (res) => {
        const chunks: Buffer[] = []
        for await (const chunk of res) chunks.push(chunk)
        resolve({ status: res.statusCode!, body: Buffer.concat(chunks) })
      })
      out.once('error', reject).end(body)
    })
  const server = createServer(async (req, res) => {
    try {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const session = String(req.headers[SESSION_HEADER])
      const now = Date.now()
      const job = jobs.get(session)
      if (req.url!.includes('/stopruntimesession')) {
        counts.stops++
        jobs.delete(session)
        if (job) await forward(job.worker, session, Buffer.from(JSON.stringify({ version: VERSION, action: 'stop', jobId: job.jobId })))
        return void res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
      }
      counts.requests++
      recent = recent.filter((at) => at > now - 1000)
      opened = opened.filter((at) => at > now - 1000)
      if (counts.requests <= (limits.refuse ?? 0) || recent.length >= (limits.requests ?? Infinity) || (!job && opened.length >= (limits.sessions ?? Infinity))) {
        counts.throttled++
        return void res.writeHead(429, { 'x-amzn-errortype': 'ThrottlingException' }).end('{"message":"slow down"}')
      }
      recent.push(now)
      counts.peakPerSecond = Math.max(counts.peakPerSecond, recent.length)
      let worker = job?.worker
      if (!worker) {
        opened.push(now)
        counts.starts++
        worker = workers[next++ % workers.length]
        jobs.set(session, { worker, jobId: JSON.parse(body.toString()).jobId })
      }
      const result = await forward(worker, session, body)
      res.writeHead(result.status, { 'content-type': 'application/json' }).end(result.body)
    } catch {
      res.destroy()
    }
  })
  server.keepAliveTimeout = 60_000
  server.on('connection', (socket) => {
    counts.peakConnections = Math.max(counts.peakConnections, ++counts.connections)
    socket.once('close', () => counts.connections--)
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', 1024, ready))
  const endpoint = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
  return {
    counts,
    env: { AWS_ENDPOINT_URL_BEDROCK_AGENTCORE: endpoint } as Record<string, string>,
    close() {
      agent.destroy()
      server.closeAllConnections()
      server.close()
    },
  }
}
