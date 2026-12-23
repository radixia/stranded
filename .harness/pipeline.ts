import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { configure, dir, usage } from './src/config.js'
import { pipeline } from './src/pipeline.js'
import { isolated } from './src/process.js'
import { fsTool } from './src/strands-coder.js'

export { pipeline, verdict } from './src/pipeline.js'

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help')) return console.log(usage)
  const envFile = join(dir, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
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
