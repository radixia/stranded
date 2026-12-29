import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { configure, dir, judgeUsage, usage } from './src/config.js'
import { git, Worktrees } from './src/git.js'
import { describe, judge } from './src/judge.js'
import { pipeline } from './src/pipeline.js'
import { isolated } from './src/process.js'
import { fsTool } from './src/strands-coder.js'

export { pipeline, verdict } from './src/pipeline.js'

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--help')) return console.log(args.includes('--judge') ? judgeUsage : usage)
  const envFile = join(dir, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  const config = configure(args)
  if (config.check) {
    await isolated(config.repo, [fsTool, 'list', '.'], false)
    console.log('Configuration and sandbox OK:', config.profile, config.repo)
    return
  }
  if (config.judge) {
    const { base, candidate, json } = config.judge
    if (!base || !candidate) throw Error(judgeUsage)
    const commit = (name: string) =>
      git(config.repo, 'rev-parse', '--verify', '--end-of-options', name + '^{commit}')
    const request = {
      repo: config.repo,
      base: await commit(base),
      candidate: await commit(candidate),
      setup: config.setup,
      commands: config.gates.verifier.commands,
    }
    const trees = new Worktrees(config.repo)
    try {
      const report = await judge(request, trees)
      console.log(json ? JSON.stringify(report, null, 2) : describe(report))
      process.exitCode = { pass: 0, block: 1, person: 2 }[report.decision]
    } finally {
      await trees.close()
    }
    return
  }
  const { report, ...result } = await pipeline(config)
  console.log({ ...result, decision: report?.decision })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
