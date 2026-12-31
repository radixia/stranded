// Mockups are approved, so a roadmap does not change them.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { git } from '../src/git.js'
import type { Worker } from '../src/roadmap/engine.js'
import { drawn, html, orders, shop, team, write } from './browser-setup.js'
import { one, product, start } from './roadmap-setup.js'

test('a feature that changes a mockup goes back, and a base that does not match its mockups starts nothing', () => product(async (s) => {
  await shop(s)
  const prompts: string[] = []
  const normal = team(() => orders(), [], undefined, prompts)
  const worker: Worker = async (...args) => {
    const result = await normal(...args)
    if (args[0] === 'developer') write(args[2], { 'design/orders.html': prompts.length === 1 ? html('<h1>Mine</h1>') : drawn['design/orders.html'] })
    return result
  }
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, JSON.stringify(r.features.map((f) => f.detail)))
  assert.match(prompts[1], /protected and must go back to how they were: design\/orders\.html/)

  write(s.repo, { 'pages/index.html': html('<h1>Store</h1>') })
  await git(s.repo, 'commit', '-am', 'Rename')
  await assert.rejects((await start(s, [one('b')], { worker })).run(), /checks fail before any change[\s\S]*home, start, 1000×700: missing: heading "Shop"/)
}))
