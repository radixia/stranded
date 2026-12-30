// One controller process for the crash tests. Kills itself at a chosen point, exactly as a power cut would.
import { configure, roadmap, roadmapSettings } from '../src/config.js'
import { Engine, type Deps } from '../src/roadmap/engine.js'
import { demoFeatures, simulatedWorker } from '../src/roadmap/simulate.js'

const [repo, runs, run, count, killAt, merge] = process.argv.slice(2)
let points = 0
const deps: Deps = {
  worker: simulatedWorker({ ms: Number(process.env.STEP_MS ?? 0) }),
  approve: async () => true,
  backoffMs: 1,
  crash: (point) => {
    if (++points === Number(killAt) || point === killAt) {
      console.log('killed', point)
      process.kill(process.pid, 'SIGKILL')
    }
  },
}
const config = { ...configure(['--repo', repo, ...(merge === 'merge' ? ['--merge'] : [])]), setup: [] }
const checks = [['node', '--test']]
const cheap = { runner: 'headless' as const, cli: 'claude' as const, model: 'simulated' }
const settings = {
  ...roadmapSettings({ ...config, roadmap: roadmap.parse({ testCheck: process.env.TESTERS ? ['node', '--test', '{files}'] : false }) }),
  agents: Number(process.env.AGENTS ?? 32), openFeatures: Number(process.env.OPEN) || undefined, checks: 4, batch: Number(process.env.BATCH ?? 4), lanes: Number(process.env.LANES ?? 1),
  additive: process.env.ADDITIVE ? [process.env.ADDITIVE] : [], attempts: 12, developer: checks, landing: checks,
  routes: {
    architect: [{ ...cheap, name: 'cheap', cost: 0.01 }],
    developer: [{ ...cheap, name: 'cheap', cost: 0.01 }, { ...cheap, name: 'strong', cost: 0.1 }],
    reviewer: [{ ...cheap, name: 'strong', cost: 0.02 }],
    ...(process.env.TESTERS ? Object.fromEntries(['unit-tester', 'integration-tester', 'acceptance-tester'].map((id) => [id, [{ ...cheap, name: 'strong', cost: 0.02 }]])) : {}),
  },
}
const engine = run === 'new'
  ? await Engine.start(config, settings, 'Crash test', demoFeatures(Number(count)), runs, deps)
  : Engine.resume(config, settings, run, runs, [], deps)
const result = await engine.run()
console.log(JSON.stringify({ points, ...result }))
