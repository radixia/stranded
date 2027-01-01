// One roadmap, one command, one environment. Only the settings file decides where the agents run.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { dir } from '../src/config.js'
import { git, head } from '../src/git.js'
import { discard, run, temp } from '../src/process.js'
import { readJournal } from '../src/roadmap/journal.js'
import { demoFeatures, demoRepository } from '../src/roadmap/simulate.js'
import { agentCoreService } from './agentcore-service.js'
import { complete, modelServer } from './model-server.js'
import { arn, realWorker } from './runners-setup.js'
import { terminal } from './terminal.js'

const features = demoFeatures(8)
const cost = 0.01
const maxCost = 5
const native = { runner: 'strands', cli: 'strands', cost, maxCost, price: { input: 3, output: 15 } }
const claude = { ...native, provider: 'anthropic', model: 'claude-sonnet-4-6' }
const cloud = { ...native, runner: 'agentcore', provider: 'bedrock', model: 'eu.anthropic.claude-sonnet-4-6' }
const headless = { runner: 'headless', cost }
const routes = {
  strands: { architect: claude, developer: claude, reviewer: { ...native, provider: 'openai', model: 'gpt-5.4' } },
  agentcore: { architect: cloud, developer: cloud, reviewer: cloud },
  headless: {
    architect: { ...headless, cli: 'claude', model: 'opus', maxCost }, developer: { ...headless, cli: 'claude', model: 'sonnet', maxCost },
    reviewer: { ...headless, cli: 'codex', model: 'gpt-5.4', price: { input: 3, output: 15 } },
  },
}

test('the same roadmap lands on this machine, on AgentCore and with the command line agents', async () => {
  const root = temp('stranded portable ')
  const at = (...path: string[]) => join(root, ...path)
  after(() => discard(root))
  for (const name of ['pristine', 'bin', 'home/.claude', 'home/.codex', 'tmp']) mkdirSync(at(name), { recursive: true })
  await demoRepository(at('pristine'))
  const start = await head(at('pristine'))
  writeFileSync(at('roadmap.yaml'), stringify({ name: 'Portable', features }))
  writeFileSync(at('home/.claude/.credentials.json'), '{"fake":"claude-login"}')
  writeFileSync(at('home/.codex/auth.json'), '{"fake":"codex-login"}')
  for (const cli of ['claude', 'codex']) {
    const command = [process.execPath, '--import', import.meta.resolve('tsx'), join(dir, 'tests/fake-cli.ts'), cli]
    writeFileSync(at('bin', cli), '#!/bin/sh\nexec ' + command.map((part) => `'${part}'`).join(' ') + ' "$@"\n')
    chmodSync(at('bin', cli), 0o700)
  }

  const model = await modelServer({ perSecond: 40 })
  after(() => model.close())
  const worker = await realWorker(model.env)
  after(() => worker.stop())
  const service = await agentCoreService([worker.endpoint], { requests: 25, sessions: 25 })
  after(() => service.close())
  const env = complete({
    ...model.env, ...service.env, PATH: at('bin') + ':' + process.env.PATH, HOME: at('home'), TMPDIR: at('tmp'),
    CLAUDE_CONFIG_DIR: '', CLAUDE_DEFAULT_DIR: '', CODEX_HOME: '', INIT_CWD: '', NODE_TEST_CONTEXT: '',
  })
  const args = ['--import', 'tsx', 'pipeline.ts', '--roadmap', 'run', at('roadmap.yaml'), '--skip-planning', '--repo', at('product'), '--config']

  const landed: Record<string, string[]> = {}
  const settings: Record<string, Record<string, unknown>> = {}
  for (const [name, route] of Object.entries(routes)) {
    const unused = { runner: 'headless', cli: 'claude', model: 'sonnet' }
    const gate = { maxRetries: 0, commands: [['node', '--test']] }
    settings[name] = {
      session: 'test', activeProfile: 'p', mainBranch: 'main', accounts: {}, setup: [], gates: { backend: gate, ui: gate, verifier: gate },
      profiles: { p: { architect: unused, backend: unused, ui: unused, verifier: unused } },
      agentcore: { runtimeArn: arn, region: 'eu-west-1' },
      roadmap: {
        agents: 8, checks: 3, budgetUsd: 100, testCheck: false,
        routes: Object.fromEntries(Object.entries(route).map(([role, value]) => [role, [value]])),
      },
    }
    writeFileSync(at(name + '.yaml'), stringify(settings[name]))
    // The same commit in the same place.
    discard(at('product'))
    cpSync(at('pristine'), at('product'), { recursive: true })
    const [asked, sessions] = [model.seen.length, service.counts.starts]
    const [file, ...rest] = terminal([process.execPath, ...args, at(name + '.yaml')])
    const child = spawn(file, rest, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] })
    let output = ''
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => (output += chunk))
    // Like a person, answer each question once it is there. Answers given in advance approve nothing.
    let answered = 0
    child.stdout.on('data', () => {
      for (const asked = output.split('Approve this specification?').length - 1; answered < asked; answered++) child.stdin.write('y\n')
    })
    const code = await new Promise((resolve) => child.once('close', resolve))
    const id = output.match(/^Run (\S+) on branch/m)?.[1]
    if (id) after(() => discard(join(dir, '.runs', id)))
    assert.equal(answered, features.length, name + '\n' + output)
    assert.equal(code, 0, name + '\n' + output)
    const journal = join(dir, '.runs', id!, 'journal.jsonl')
    const { events } = readJournal(journal)
    const first = events.find((e) => e.type === 'run.started')!
    assert.equal(first.base, start)
    landed[name] = events.flatMap((e) => (e.type === 'landing.landed' ? e.features : [])).sort()
    assert.doesNotMatch(output + readFileSync(journal, 'utf8'), /fake-(?:anthropic|openai|aws)|-login/)

    // The steps ran where the settings say, and nowhere else.
    const providers = new Set(model.seen.slice(asked).map((request) => request.provider))
    assert.deepEqual([...providers].sort(), { strands: ['anthropic', 'openai'], agentcore: ['bedrock'], headless: [] }[name])
    assert.equal(service.counts.starts > sessions, name === 'agentcore')

    // Codex reports tokens and no money: 100 new, 1000 cached and 20 written.
    if (name === 'headless') {
      const reviews = new Set(events.flatMap((e) => (e.type === 'step.started' && e.role === 'reviewer' ? [e.step] : [])))
      const costs = events.flatMap((e) => (e.type === 'step.finished' && reviews.has(e.step) ? [[e.source, e.cost?.toFixed(6)]] : []))
      assert.ok(costs.length)
      for (const cost of costs) assert.deepEqual(cost, ['computed', '0.000900'])
    }

    // Everything is there and works on the final commit.
    await git(at('product'), 'worktree', 'add', '-q', '--detach', at('final-' + name), first.branch)
    for (const { id } of features) assert.ok(existsSync(at('final-' + name, 'test', id + '.test.mjs')), id)
    const passed = await run({ cwd: at('final-' + name), env, argv: ['node', '--test', '--test-reporter=tap'] })
    assert.match(passed, new RegExp('^# pass ' + (features.length + 1) + '$', 'm'))
  }
  const all = features.map((f) => f.id).sort()
  assert.deepEqual(landed, { strands: all, agentcore: all, headless: all })
  // Nothing but the routes is different.
  const others = Object.values(settings).map(({ roadmap, ...rest }) => ({ ...rest, roadmap: { ...(roadmap as object), routes: undefined } }))
  for (const other of others) assert.deepEqual(other, others[0])
})
