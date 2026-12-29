import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { configure, dir, usage } from './src/config.js'
import { pipeline } from './src/pipeline.js'
import { isolated } from './src/process.js'
import { fsTool } from './src/strands-coder.js'
import { runStep } from './src/runner.js'
import { roadmapMain } from './src/roadmap/cli.js'

export { pipeline, verdict } from './src/pipeline.js'

async function main() {
  const args = process.argv.slice(2)
  const roadmap = args[0] === '--roadmap'
  if (!roadmap && args.includes('--help')) return console.log(usage)
  const envFile = join(dir, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  if (roadmap)
    return roadmapMain(args.slice(1), (config) => (role, { name: _name, cost: _cost, maxCost, price, ...spec }, cwd, prompt, features) =>
        runStep(config, { label: role + ' ' + features.slice(0, 3).join(' '), spec, writable: role === 'developer', maxCost, price }, cwd, prompt))
  const config = configure(args)
  if (config.check) {
    await isolated(config.repo, [fsTool, 'list', '.'], false)
    console.log('Configuration and sandbox OK:', config.profile, config.repo)
    return
  }
  console.log(await pipeline(config))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
