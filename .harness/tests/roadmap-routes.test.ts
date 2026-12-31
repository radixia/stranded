// An attempt that ends early on one host must not stop the next one on another.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '../src/git.js'
import { StepError } from '../src/process.js'
import { pack } from '../src/agentcore/checkout.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import { one, product, start } from './roadmap-setup.js'

for (const kind of ['conflict marks', 'conflict marks and a stop', 'a stop'] as const)
  test('a route on AgentCore takes over after ' + kind + ' on this machine', () => product(async (s) => {
    s.settings.climbAfter = 1
    const normal = simulatedWorker({ poor: 0 })
    let left = 0
    const packed: string[] = []
    const r = await (await start(s, [one('shares-1'), one('shares-2'), one('shares-3')], { worker: async (role, route, cwd, prompt, f) => {
      if (role !== 'developer') return normal(role, route, cwd, prompt, f)
      const marks = readFileSync(join(cwd, 'src/index.mjs'), 'utf8').includes('<<<<<<<')
      if (route.name === 'cheap' && (kind === 'a stop' ? f[0] === 'shares-1' : marks)) {
        left++
        writeFileSync(join(cwd, 'src/extra.mjs'), '// new\n')
        if (kind !== 'conflict marks') throw new StepError('Agent stopped: out of time', { kind: 'stopped' })
        return { output: '' }
      }
      if (route.name === 'strong') {
        // What the AgentCore runner does first.
        await pack(cwd, 1e8)
        packed.push(f[0])
      }
      return normal(role, route, cwd, prompt, f)
    } })).run()
    assert.equal(r.landed, 3, r.detail)
    assert.ok(left && packed.length, 'the routes did change')
    // Unfinished work is kept for whoever continues.
    assert.equal(await git(s.repo, 'show', r.branch + ':src/extra.mjs'), '// new')
  }))
