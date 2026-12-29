// The real runners against stand-ins for the services on this machine. runners-capacity.ts measures large numbers.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { availableParallelism } from 'node:os'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { setFlagsFromString } from 'node:v8'
import { runInNewContext } from 'node:vm'
import { runAgentCore } from '../src/agentcore/client.js'
import { VERSION } from '../src/agentcore/protocol.js'
import { dir, type Spec } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { demoRepository } from '../src/roadmap/simulate.js'
import { runStep } from '../src/runner.js'
import { clock, judge, workspaceTools } from '../src/strands-coder.js'
import { agentCoreService } from './agentcore-service.js'
import { complete, modelServer, withEnv, type Fault, type Options } from './model-server.js'

const arn = 'arn:aws:bedrock-agentcore:eu-west-1:123456789012:runtime/stranded_worker-abcdefghij'
const config = { accounts: {}, session: 'test', agentcore: { runtimeArn: arn, region: 'eu-west-1' } }
const native = (provider: Spec['provider'], model: string): Spec => ({ runner: 'strands', cli: 'strands', provider, model })
const claude = native('anthropic', 'claude-sonnet-4-6')
const models = [claude, native('openai', 'gpt-5.4'), native('bedrock', 'eu.anthropic.claude-sonnet-4-6')]
const cloud: Spec = { ...models[2], runner: 'agentcore' }

// Runs an action with a sample repository that has one worktree for each named feature.
async function checkouts(names: string[], action: (at: (name: string) => string) => Promise<void>, fill = 0) {
  const root = temp('stranded scale ')
  try {
    const repo = join(root, 'product')
    mkdirSync(join(repo, 'docs/architecture/specs'), { recursive: true })
    await demoRepository(repo)
    for (const name of names) writeFileSync(join(repo, 'docs/architecture/specs', name + '.md'), '# ' + name + '\n')
    if (fill) writeFileSync(join(repo, 'fill.bin'), randomBytes(fill))
    await git(repo, 'add', '.')
    await git(repo, 'commit', '-m', 'Specs')
    for (const name of names) await git(repo, 'worktree', 'add', '--detach', join(root, name))
    await action((name) => join(root, name))
  } finally {
    discard(root)
  }
}
const build = (name: string) => 'Read docs/architecture/specs/' + name + '.md and implement it completely, with tests.'
async function served<T>(options: Options, action: (server: Awaited<ReturnType<typeof modelServer>>) => Promise<T>) {
  const server = await modelServer(options)
  try {
    return await withEnv(server.env, () => action(server))
  } finally {
    server.close()
  }
}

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
