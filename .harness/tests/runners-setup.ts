// What the runner tests share: routes to every provider, sample checkouts and stand-ins for the services.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { dir, type Spec } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { demoRepository } from '../src/roadmap/simulate.js'
import { complete, modelServer, withEnv, type Options } from './model-server.js'

export const arn = 'arn:aws:bedrock-agentcore:eu-west-1:123456789012:runtime/stranded_worker-abcdefghij'
export const config = { accounts: {}, session: 'test', agentcore: { runtimeArn: arn, region: 'eu-west-1' } }
export const native = (provider: Spec['provider'], model: string): Spec => ({ runner: 'strands', cli: 'strands', provider, model })
export const claude = native('anthropic', 'claude-sonnet-4-6')
export const models = [claude, native('openai', 'gpt-5.4'), native('bedrock', 'eu.anthropic.claude-sonnet-4-6')]
export const cloud: Spec = { ...models[2], runner: 'agentcore' }

// Runs an action with a sample repository that has one worktree for each named feature.
export async function checkouts(names: string[], action: (at: (name: string) => string) => Promise<void>, fill = 0) {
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
export const build = (name: string) => 'Read docs/architecture/specs/' + name + '.md and implement it completely, with tests.'
export async function served<T>(options: Options, action: (server: Awaited<ReturnType<typeof modelServer>>) => Promise<T>) {
  const server = await modelServer(options)
  try {
    return await withEnv(server.env, () => action(server))
  } finally {
    server.close()
  }
}

// The shipped worker, which reaches the stand-in for Bedrock through the AWS SDK's own setting.
export async function realWorker(env: Record<string, string>) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'src/agentcore/worker.ts'], {
    cwd: dir, env: { ...complete(env), STRANDED_WORKER_PORT: '0' }, stdio: ['ignore', 'pipe', 'ignore'],
  })
  const line = await new Promise<string>((resolve, reject) => {
    child.stdout.once('data', (chunk) => resolve(String(chunk)))
    child.once('exit', () => reject(Error('worker stopped early')))
  })
  child.stdout.resume()
  return { endpoint: 'http://127.0.0.1:' + JSON.parse(line.split('\n')[0]).port, stop: () => child.kill() }
}
