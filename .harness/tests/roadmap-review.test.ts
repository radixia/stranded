// Defects an independent review found. Each test fails without its fix.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git } from '../src/git.js'
import { Halt } from '../src/roadmap/engine.js'
import { but, events, everyTipPassed, one, product, start } from './roadmap-setup.js'

for (const lanes of [1, 3])
  test('merge rules in the user\'s checkout that the roadmap branch lacks do not keep the queue spinning, lanes ' + lanes, { timeout: 60_000 }, () =>
    product(async (s) => {
      Object.assign(s.settings, { lanes, batch: 1 })
      let arrived = 0, open!: () => void
      const both = new Promise<void>((r) => (open = r))
      const engine = await start(s, [one('shares-1'), one('shares-2')], { worker: but('developer', async (role, route, cwd, prompt, features, normal) => {
        if (++arrived === 2) {
          writeFileSync(join(s.repo, '.gitattributes'), 'src/index.mjs merge=union\n')
          await git(s.repo, 'add', '.')
          await git(s.repo, 'commit', '-m', 'Merge the index line by line')
          open()
        }
        await both
        return normal(role, route, cwd, prompt, features)
      }) })
      const timer = setTimeout(() => engine.halt(new Halt('Still not done')), 30_000)
      const r = await engine.run()
      clearTimeout(timer)
      assert.equal(r.landed, 2, r.detail)
      assert.equal(r.returns, 1, 'the second one resolves the conflict')
      await everyTipPassed(s.repo, r.branch, events(s, r.run))
    }))
