import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { configure, dir, judgeUsage, usage } from './src/config.js'
import { git, Worktrees } from './src/git.js'
import { describe, judge } from './src/judge.js'
import { approvedRecords, recordMain, skip } from './src/planning.js'
import { pipeline } from './src/pipeline.js'
import { isolated } from './src/process.js'
import { fsTool } from './src/strands-coder.js'
import { runStep } from './src/runner.js'
import { planMain } from './src/plan/plan.js'
import { roadmapMain } from './src/roadmap/cli.js'
import type { Config, Settings } from './src/config.js'
import type { Worker } from './src/roadmap/engine.js'

export { pipeline, verdict } from './src/pipeline.js'

const templates = () => (existsSync(join(dir, 'records')) ? join(dir, 'records') : join(dir, '../.project/templates'))
const worker = (config: Config, { roles }: Settings): Worker => (role, { name: _name, cost: _cost, maxCost, price, ...spec }, cwd, prompt, features, hide, images) =>
  runStep(config, { label: role + ' ' + features.slice(0, 3).join(' '), spec, writable: ['develop', 'test'].includes(roles[role].steps[0]), instructions: roles[role].instructions, maxCost, price, hide, images }, cwd, prompt)

async function plan(args: string[]) {
  // An agent can pipe answers. Only a person sits at a terminal.
  if (args.length && !args.includes('--help') && !process.stdin.isTTY) throw Error('Planning needs a terminal, because a person approves each step')
  // One reader for each question. Between them, Ctrl+C reaches the process and stops the agents.
  const ask = async (question: string) => {
    const screen = createInterface({ input: process.stdin, output: process.stdout })
    try {
      return await Promise.race([screen.question(question), new Promise<undefined>((done) => screen.once('close', () => done(undefined)))])
    } finally {
      screen.close()
    }
  }
  await planMain(args, (config, settings) => ({
    worker: worker(config, settings), templates: templates(), owner: { ask, show: (text) => console.log(text) },
  }))
}

async function main() {
  const args = process.argv.slice(2)
  const roadmap = args[0] === '--roadmap'
  if (!roadmap && args[0] !== '--plan' && args.includes('--help')) return console.log(args.includes('--judge') ? judgeUsage : usage)
  const envFile = join(dir, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  if (roadmap)
    return roadmapMain(args.slice(1), worker)
  if (args[0] === '--plan') return plan(args.slice(1))
  if (args[0] === '--record') {
    const repo = process.env.INIT_CWD || process.cwd()
    return recordMain(repo, templates(), args.slice(1), async (question) => {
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
  const { report, ...result } = await pipeline(config, undefined, undefined, async (base) =>
    given.skipped ? [] : approvedRecords(config.repo, base, { prds: given.prds, adrs: given.none ? [] : undefined }))
  console.log({ ...result, decision: report?.decision })
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
