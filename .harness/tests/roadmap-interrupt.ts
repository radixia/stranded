import { configure, roadmap, roadmapSettings } from '../src/config.js'
import { Engine, Halt } from '../src/roadmap/engine.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
// Same handling of an interrupt as drive() in cli.ts. The test signals the whole process group, as a terminal does.
const [repo, runs] = process.argv.slice(2)
const config = { ...configure(['--repo', repo]), setup: [['sleep', '2']] }
const settings = { ...roadmapSettings({ ...config, roadmap: roadmap.parse({ testCheck: false }) }), developer: [['true']], landing: [['true']] }
const engine = await Engine.start(config, settings, 'x', [{ id: 'a', title: 'a', requirement: 'a', dependsOn: [] }], runs, {
  worker: simulatedWorker({ poor: 0 }), approve: async () => true, backoffMs: 1,
  watch: (e) => { if (e.type === 'spec.decided') console.log('SETUP') },
})
process.once('SIGINT', () => engine.halt(new Halt('Stopped by the user')))
console.log(JSON.stringify(await engine.run()))
