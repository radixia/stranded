// Copies of a CLI login must not outlive the step they were made for.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { dir } from '../src/config.js'
import { discard, temp } from '../src/process.js'
import { complete } from './model-server.js'

const copies = (at: string): string[] =>
  readdirSync(at, { recursive: true, encoding: 'utf8' }).filter((path) => path.endsWith('auth.json'))
const until = async (done: () => boolean, what: string) => {
  for (const end = Date.now() + 15_000; !done(); await sleep(20)) assert.ok(Date.now() < end, what)
}
async function controllers(action: (tmp: string, begin: (seconds?: number) => Promise<ReturnType<typeof spawn>>) => Promise<void>) {
  const root = temp('stranded left ')
  const started: ReturnType<typeof spawn>[] = []
  try {
    for (const name of ['bin', 'tmp', 'login', 'work']) mkdirSync(join(root, name))
    writeFileSync(join(root, 'login/auth.json'), '{"fake":"login"}')
    writeFileSync(join(root, 'bin/codex'), '#!/bin/sh\necho $$ > started\nexec sleep "$SECONDS_TO_RUN"\n'.replace('"$SECONDS_TO_RUN"', '$(cat seconds)'))
    chmodSync(join(root, 'bin/codex'), 0o700)
    const env = complete({
      PATH: join(root, 'bin') + ':' + process.env.PATH, TMPDIR: join(root, 'tmp'), CODEX_HOME: join(root, 'login'), OPENAI_API_KEY: '',
    })
    await action(join(root, 'tmp'), async (seconds = 60) => {
      const cwd = join(root, 'work', String(started.length))
      mkdirSync(cwd)
      writeFileSync(join(cwd, 'seconds'), String(seconds))
      const child = spawn(process.execPath, ['--import', 'tsx', 'tests/runners-leftovers.ts', cwd], { cwd: dir, env, stdio: 'ignore' })
      started.push(child)
      await until(() => existsSync(join(cwd, 'started')), 'the step starts')
      return child
    })
  } finally {
    for (const child of started) child.kill('SIGKILL')
    await sleep(100)
    discard(root)
  }
}

for (const signal of ['SIGHUP', 'SIGINT', 'SIGTERM'] as const)
  test('no login copy is left after ' + signal, () =>
    controllers(async (tmp, begin) => {
      const child = await begin()
      assert.equal(copies(tmp).length, 1)
      child.kill(signal)
      assert.deepEqual(await once(child, 'exit'), [null, signal], 'the signal still ends the process')
      assert.deepEqual(copies(tmp), [])
    }))

test('the next start removes what a killed controller left, and nothing else', () =>
  controllers(async (tmp, begin) => {
    const living = await begin()
    const [kept] = copies(tmp)
    const killed = await begin()
    killed.kill('SIGKILL')
    await once(killed, 'exit')
    await sleep(300)
    assert.equal(copies(tmp).length, 2, 'nothing can be done at the time')
    // Not ours, or not provably without an owner.
    const [folder] = kept.split('/')
    const foreign = ['stranded-other', 'stranded-zz-abc-123456', folder.replace(/.{6}$/, 'nolive').replace(/-[0-9a-f]{12}-/, '-000000000000-')]
    for (const name of foreign) {
      mkdirSync(join(tmp, name))
      writeFileSync(join(tmp, name, 'auth.json'), 'x')
    }
    const another = async () => {
      const next = await begin(0)
      // It may have ended already.
      await until(() => next.exitCode !== null, 'the next run ends')
    }
    if (process.platform === 'darwin') {
      // Nothing ends an agent with its controller there, and it still needs its login.
      const agent = Number(readFileSync(join(tmp, '../work/1/started'), 'utf8'))
      await another()
      assert.equal(copies(tmp).length, 2 + foreign.length, 'a login in use stays')
      process.kill(agent, 'SIGKILL')
      await until(() => {
        try {
          return !process.kill(agent, 0)
        } catch {
          return true
        }
      }, 'the agent ends')
    }
    await another()
    assert.deepEqual(copies(tmp).sort(), [kept, ...foreign.map((name) => name + '/auth.json')].sort())
    assert.equal(living.exitCode, null)
  }))
