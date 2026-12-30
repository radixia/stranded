import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { configure, dir, usage } from './src/config.js'
import { approvedRecords, recordMain, skip } from './src/planning.js'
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
    return roadmapMain(args.slice(1), (config, { roles }) => (role, { name: _name, cost: _cost, maxCost, price, ...spec }, cwd, prompt, features) =>
        runStep(config, { label: role + ' ' + features.slice(0, 3).join(' '), spec, writable: role === 'developer', instructions: roles[role].instructions, maxCost, price }, cwd, prompt))
  if (args[0] === '--record') {
    const repo = process.env.INIT_CWD || process.cwd()
    const templates = join(dir, 'records')
    return recordMain(repo, existsSync(templates) ? templates : join(dir, '../.project/templates'), args.slice(1), async (question) => {
      // An agent can pipe an answer. Only a person sits at a terminal.
      if (!process.stdin.isTTY) throw Error('Approving a record needs a terminal')
      const screen = createInterface({ input: process.stdin, output: process.stdout })
      try {
        return await screen.question(question)
      } finally {
        screen.close()
      }
    })
  }
  // These say where the work comes from. They are not settings of the run.
  const given = { prds: [] as string[], none: false, skipped: false }
  for (let i; (i = args.indexOf('--prd')) >= 0; ) given.prds.push(args.splice(i, 2)[1] ?? '')
  for (let i; (i = args.indexOf('--no-adr')) >= 0; given.none = true) args.splice(i, 1)
  for (let i; (i = args.indexOf(skip)) >= 0; given.skipped = true) args.splice(i, 1)
  const config = configure(args)
  if (config.check) {
    await isolated(config.repo, [fsTool, 'list', '.'], false)
    console.log('Configuration and sandbox OK:', config.profile, config.repo)
    return
  }
  console.log(await pipeline(config, undefined, undefined, async (base) =>
    given.skipped ? [] : approvedRecords(config.repo, base, { prds: given.prds, adrs: given.none ? [] : undefined })))
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
