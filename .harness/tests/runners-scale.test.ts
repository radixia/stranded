// The real runners against stand-ins for the services on this machine. runners-capacity.ts measures large numbers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { runAgentCore } from '../src/agentcore/client.js'
import { VERSION } from '../src/agentcore/protocol.js'
import { git } from '../src/git.js'
import { runStep } from '../src/runner.js'
import { clock, judge, workspaceTools } from '../src/strands-coder.js'
import { agentCoreService } from './agentcore-service.js'
import { modelServer, withEnv, type Fault } from './model-server.js'
import { build, checkouts, claude, cloud, config, models, realWorker, served } from './runners-setup.js'

const faults: Fault[] = [
  { kind: 'status', status: 429, retryAfter: 1 }, { kind: 'status', status: 529 }, { kind: 'status', status: 503 },
  { kind: 'refuse' }, { kind: 'cut' }, { kind: 'overload' }, { kind: 'garbage' }, { kind: 'nonsense' }, { kind: 'slow', ms: 300 },
]
for (const spec of models)
  test('one bad answer from ' + spec.provider + ' does not lose the work of the step', () => {
    const names = faults.map((_, i) => 'shares-' + (i + 1))
    return checkouts(names, (at) => Promise.all(names.map((name, i) => {
      // Each agent has a server of its own. It reads the address before its first request.
      return queue(async () => {
        const server = await modelServer({ fault: (request) => (request === 2 ? faults[i] : undefined) })
        return withEnv(server.env, async () => {
          const run = runStep(config, { label: name, spec, writable: true }, at(name), build(name))
          while (!server.seen.length) await Promise.race([sleep(5), run])
          return { server, run }
        })
      }).then(async ({ server, run }) => {
        try {
          const { output, usage } = await run
          assert.equal(output, 'Implemented ' + name)
          assert.ok(usage!.inputTokens > 0 && usage!.outputTokens > 0)
          assert.equal(await git(at(name), 'status', '--porcelain', '-uall'),
            'M src/index.mjs\n?? src/' + name + '.mjs\n?? test/' + name + '.test.mjs')
          assert.equal(server.seen.length, faults[i].kind === 'slow' ? 4 : 5, JSON.stringify(faults[i]))
          assert.ok(server.seen.every((item) => item.provider === spec.provider && item.authorized))
          const [, failed, next] = server.seen
          if (failed.status === 429) assert.ok(next.at - failed.at >= 990, 'waits as long as it was told')
        } finally {
          server.close()
        }
      })
    })).then(() => {}))
  })
// Starts one thing at a time, because the environment belongs to the whole process.
let last: Promise<unknown> = Promise.resolve()
const queue = <T>(action: () => Promise<T>) => (last = last.then(action, action)) as Promise<T>

test('an error that a retry cannot fix is reported at once, and a long wait is left to the controller', () =>
  checkouts(['adds-1'], async (at) => {
    for (const [fault, message] of [
      [{ kind: 'status', status: 401 }, /api_error/], [{ kind: 'status', status: 429, retryAfter: 3600 }, /rate_limit_error/],
    ] as [Fault, RegExp][])
      await served({ fault: () => fault }, async (server) => {
        await assert.rejects(runStep(config, { label: 'a', spec: claude, writable: true }, at('adds-1'), build('adds-1')), message)
        assert.equal(server.seen.length, 1)
      })
    assert.equal(judge(Error('x')).kind, undefined)
    assert.equal(judge(Object.assign(Error('x'), { status: 400, cause: { code: 'ECONNRESET' } })).kind, undefined)
  }))

test('tools of many agents take turns, and a slow command does not hold up the file tool', async () => {
  const most = 2 * availableParallelism()
  let active = 0
  let peak = 0
  let waited = 0
  const execute = async (_cwd: string, argv: string[]) => {
    peak = Math.max(peak, ++active)
    await sleep(argv.length > 1 && argv[1] === 'list' ? 5 : 300)
    active--
    return ''
  }
  const agents = Array.from({ length: 200 }, () => workspaceTools('.', true, undefined, execute, (ms) => (waited += ms))[0])
  await Promise.all(agents.map((files) => files.invoke({ action: 'list', path: '.' })))
  assert.equal(peak, most)
  assert.ok(waited > 0)
  const [files, command] = workspaceTools('.', true, 'slow', execute)
  const slow = Array.from({ length: 3 * most }, () => command!.invoke({ args: [] }))
  const begin = Date.now()
  await files.invoke({ action: 'list', path: '.' })
  assert.ok(Date.now() - begin < 250)
  await Promise.all(slow)
})

test('standing in line does not use up the time of an agent, within a limit', async () => {
  const [plain, delayed, endless] = [clock(200), clock(200), clock(200)]
  delayed.waited(150)
  endless.waited(1e9)
  await sleep(280)
  assert.deepEqual([plain, delayed, endless].map((c) => c.signal.aborted), [true, false, false])
  await sleep(250)
  assert.deepEqual([plain, delayed, endless].map((c) => c.signal.aborted), [true, true, true])
})

test('many cloud steps keep to the request rate of the account, share connections and close them', () => {
  const names = Array.from({ length: 20 }, (_, i) => 'adds-' + (i + 1))
  return checkouts(names, (at) => served({}, async (server) => {
    const worker = await realWorker(server.env)
    // Far below the usual quota, so the client has to find out.
    const service = await agentCoreService([worker.endpoint], { requests: 10, refuse: 3 })
    try {
      await withEnv(service.env, () => Promise.all(names.map((name) =>
        runStep(config, { label: name, spec: cloud, writable: true }, at(name), build(name)))))
      for (const name of names) assert.ok(existsSync(join(at(name), 'test', name + '.test.mjs')), name)
      assert.ok(service.counts.throttled >= 3)
      assert.equal(service.counts.starts, names.length)
      assert.equal(service.counts.stops, names.length)
      assert.ok(service.counts.peakConnections <= names.length)
      await sleep(100)
      assert.equal(service.counts.connections, 0)
    } finally {
      service.close()
      worker.stop()
    }
  }))
})

test('a cloud step does not keep the checkout in memory while the agent works', () =>
  checkouts(['a', 'b', 'c', 'd', 'e', 'f'], async (at) => {
    const { createServer } = await import('node:http')
    let started = 0
    const server = createServer(async (req, res) => {
      const chunks: Buffer[] = []
      for await (const chunk of req) chunks.push(chunk)
      const { jobId, action } = JSON.parse(Buffer.concat(chunks).toString())
      if (action === 'start') started++
      res.end(JSON.stringify({ version: VERSION, jobId, status: action === 'stop' ? 'stopped' : 'running' }))
    })
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    const endpoint = 'http://127.0.0.1:' + (server.address() as { port: number }).port
    setFlagsFromString('--expose-gc')
    const collect = runInNewContext('gc') as () => void
    const used = () => {
      collect()
      const { heapUsed, arrayBuffers } = process.memoryUsage()
      return heapUsed + arrayBuffers
    }
    const cancel = new AbortController()
    const before = used()
    const steps = ['a', 'b', 'c', 'd', 'e', 'f'].map((name) =>
      runAgentCore({ ...config.agentcore, endpoint }, { model: 'm', prompt: 'x', writable: true }, at(name), { signal: cancel.signal }))
    const ended = Promise.allSettled(steps)
    try {
      while (started < steps.length) await sleep(20)
      // Large buffers are released some time after the collection that finds them. The steps run all the while.
      let each = Infinity
      const seen: string[] = []
      for (let i = 0; i < 20 && each >= 1e6; i++) {
        await sleep(500)
        each = (used() - before) / steps.length
        seen.push((each / 1e6).toFixed(1))
      }
      assert.ok(each < 1e6, 'keeps for each step, in MB: ' + seen.join(' '))
    } finally {
      cancel.abort(Error('Enough'))
      await ended
      server.closeAllConnections()
      server.close()
    }
  }, 5e6))
