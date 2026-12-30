// How many steps one controller can run at once, with the real runners and stand-ins for the services.
// Not part of the test suite: tsx tests/runners-capacity.ts strands|agentcore STEPS [key=value ...]
//   rate=N    model requests accepted per second    faults=1  a few percent of failing requests
//   fill=N    megabytes of incompressible files     tps=N     AgentCore requests per second, 0 for no limit
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { monitorEventLoopDelay } from 'node:perf_hooks'
import { setTimeout as sleep } from 'node:timers/promises'
import { dir, type Spec } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { demoRepository } from '../src/roadmap/simulate.js'
import { runStep } from '../src/runner.js'
import { agentCoreService } from './agentcore-service.js'
import { complete, modelServer, randomFaults } from './model-server.js'

const [runner, count, ...rest] = process.argv.slice(2)
const steps = Number(count)
const given = Object.fromEntries(rest.map((pair) => pair.split('='))) as Record<string, string | undefined>
const arn = 'arn:aws:bedrock-agentcore:eu-west-1:123456789012:runtime/stranded_worker-abcdefghij'

async function controller() {
  const root = temp('stranded-capacity-')
  try {
    const repo = join(root, 'product')
    mkdirSync(repo)
    await demoRepository(repo)
    mkdirSync(join(repo, 'docs/architecture/specs'), { recursive: true })
    const names = Array.from({ length: steps }, (_, i) => 'adds-' + (i + 1))
    for (const name of names) writeFileSync(join(repo, 'docs/architecture/specs', name + '.md'), '# ' + name + '\n')
    if (given.fill) writeFileSync(join(repo, 'fill.bin'), randomBytes(Number(given.fill) * 1e6))
    await git(repo, 'add', '.')
    await git(repo, 'commit', '-m', 'specs')
    for (const name of names) await git(repo, 'worktree', 'add', '--detach', join(root, name))
    const spec: Spec = runner === 'agentcore'
      ? { runner: 'agentcore', cli: 'strands', provider: 'bedrock', model: 'eu.anthropic.claude-sonnet-4-6' }
      : { runner: 'strands', cli: 'strands', provider: 'anthropic', model: 'claude-sonnet-4-6' }
    const config = { accounts: {}, session: 'test', agentcore: { runtimeArn: arn, region: 'eu-west-1' } }
    const delay = monitorEventLoopDelay({ resolution: 10 })
    const base = process.memoryUsage().rss
    const files = () => readdirSync('/proc/self/fd').length
    const peak = { rss: 0, heap: 0, external: 0, files: 0 }
    const sample = () => {
      const { rss, heapUsed, external, arrayBuffers } = process.memoryUsage()
      peak.rss = Math.max(peak.rss, rss)
      peak.heap = Math.max(peak.heap, heapUsed)
      peak.external = Math.max(peak.external, external + arrayBuffers)
      peak.files = Math.max(peak.files, files())
    }
    const warnings: string[] = []
    process.on('warning', (warning) => warnings.push(warning.name + ': ' + warning.message.slice(0, 150)))
    process.send!('begin')
    const timer = setInterval(sample, 50)
    delay.enable()
    const begin = Date.now()
    const failures: Record<string, number> = {}
    const times: number[] = []
    await Promise.all(names.map(async (name) => {
      const own = Date.now()
      try {
        await runStep(config, { label: name, spec, writable: true }, join(root, name),
          'Read docs/architecture/specs/' + name + '.md and implement it completely, with tests.')
        readFileSync(join(root, name, 'test', name + '.test.mjs'))
      } catch (error) {
        const message = (error as Error).message.slice(-160)
        failures[message] = (failures[message] ?? 0) + 1
      }
      times.push(Date.now() - own)
    }))
    const wall = Date.now() - begin
    delay.disable()
    clearInterval(timer)
    sample()
    process.send!('end')
    const mb = (bytes: number) => Math.round(bytes / 1e6)
    times.sort((a, b) => a - b)
    console.log(JSON.stringify({
      steps, failures, wallMs: wall, stepMs: { median: times[steps >> 1], max: times.at(-1) },
      loopDelayMs: { p50: Math.round(delay.percentile(50) / 1e6), p99: Math.round(delay.percentile(99) / 1e6), max: Math.round(delay.max / 1e6) },
      controllerMb: { before: mb(base), peakRss: mb(peak.rss), heap: mb(peak.heap), buffers: mb(peak.external) },
      files: { peak: peak.files, after: files() }, warnings,
    }))
  } finally {
    discard(root)
  }
}

// Every process below `root`, with the memory that is its own. Tools live for a fraction of a second, so
// this reads one small file for each.
function tree(root: number) {
  const parents = new Map<number, number>()
  const own = new Map<number, number>()
  for (const entry of readdirSync('/proc')) {
    if (!/^\d+$/.test(entry)) continue
    try {
      const stat = readFileSync('/proc/' + entry + '/stat', 'utf8')
      const [resident, shared] = readFileSync('/proc/' + entry + '/statm', 'utf8').split(' ').slice(1).map(Number)
      parents.set(Number(entry), Number(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[1]))
      own.set(Number(entry), resident - shared)
    } catch {}
  }
  let processes = 0
  let pages = 0
  for (const pid of parents.keys()) {
    let up = parents.get(pid)
    while (up && up !== root) up = parents.get(up)
    if (up !== root) continue
    processes++
    pages += own.get(pid)!
  }
  return { processes, privateMb: Math.round((pages * 4096) / 1e6) }
}

async function main() {
  const between = (low: number, high: number) => () => low + Math.random() * (high - low)
  const models = await modelServer({
    first: between(600, 3000), chunk: between(10, 40), chunks: 10,
    perSecond: given.rate ? Number(given.rate) : undefined,
    fault: given.faults ? randomFaults(7, [
      [0.02, { kind: 'status', status: 429, retryAfter: 2 }], [0.01, { kind: 'status', status: 529 }],
      [0.01, { kind: 'status', status: 503 }], [0.01, { kind: 'refuse' }], [0.01, { kind: 'cut' }], [0.005, { kind: 'overload' }],
      [0.02, { kind: 'slow', ms: 5000 }],
    ]) : undefined,
  })
  const env: Record<string, string> = complete(models.env)
  const own = ['--import', 'tsx']
  const tps = given.tps === undefined ? 25 : Number(given.tps) || undefined
  let service: Awaited<ReturnType<typeof agentCoreService>> | undefined
  const workers = runner !== 'agentcore' ? [] : [0, 1].map(() =>
    spawn(process.execPath, [...own, 'src/agentcore/worker.ts'], {
      cwd: dir, env: { ...env, STRANDED_WORKER_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'],
    }))
  try {
    if (workers.length) {
      const endpoints = await Promise.all(workers.map((worker) => new Promise<string>((resolve) => {
        worker.stdout!.once('data', (chunk) => resolve('http://127.0.0.1:' + JSON.parse(String(chunk).split('\n')[0]).port))
      })))
      for (const worker of workers) worker.stdout!.resume()
      service = await agentCoreService(endpoints, { requests: tps, sessions: 25 })
      Object.assign(env, service.env)
    }
    const child = spawn(process.execPath, [...own, import.meta.filename, runner, count, ...rest], {
      cwd: dir, env: { ...env, CAPACITY_CONTROLLER: '1' }, stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    })
    let running = false
    child.on('message', (message) => (running = message === 'begin'))
    const exit = new Promise<number | null>((resolve) => child.once('exit', resolve))
    let open = true
    void exit.then(() => (open = false))
    const peak = { processes: 0, privateMb: 0 }
    while (open) {
      if (running) {
        const now = tree(child.pid!)
        peak.processes = Math.max(peak.processes, now.processes)
        peak.privateMb = Math.max(peak.privateMb, now.privateMb)
        if (now.privateMb > 8000) child.kill('SIGKILL')
      }
      await sleep(100)
    }
    const statuses: Record<string, number> = {}
    for (const { status } of models.seen) statuses[status] = (statuses[status] ?? 0) + 1
    const busiest = Math.max(...Object.values(models.seen.reduce<Record<number, number>>((all, { at }) => {
      const second = Math.floor(at / 1000)
      all[second] = (all[second] ?? 0) + 1
      return all
    }, {})))
    console.log(JSON.stringify({
      exit: await exit, children: peak, model: { peakAtOnce: models.peak(), statuses, busiestSecond: busiest }, service: service?.counts,
    }))
  } finally {
    for (const worker of workers) worker.kill()
    service?.close()
    models.close()
  }
}
await (process.env.CAPACITY_CONTROLLER ? controller() : main())
