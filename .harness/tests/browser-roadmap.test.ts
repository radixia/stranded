// Hidden browser tests, mockups and the reviewer, in a roadmap that adds a page.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { git, head } from '../src/git.js'
import { render } from '../src/roadmap/cli.js'
import { orders, shop, team, type Look } from './browser-setup.js'
import { events, one, product, start } from './roadmap-setup.js'

test('a page lands once hidden browser tests, mockups and the reviewer agree', () => product(async (s) => {
  await shop(s)
  const looks: Look[] = []
  const prompts: string[] = []
  const page = (n: number) => (n === 1 ? orders().replace("'<li>' + o", "'<li>No ' + o") : n === 2 ? orders('<p>Oops</p>') : orders())
  const r = await (await start(s, [one('a')], { worker: team(page, looks, (n) => (n === 1 ? 'The button is too close to the list.' : undefined), prompts) })).run()
  assert.equal(r.outcome, 'complete', JSON.stringify(r.features.map((f) => f.detail)))
  assert.equal(prompts.length, 4)
  assert.match(prompts[0], /approved mockups, by page: \/orders in design\/orders\.html, design\/error\.html/)
  assert.match(prompts[1], /Hidden tests of browser fail[\s\S]*criterion 1: the orders are listed[\s\S]*No Order 7/)
  assert.doesNotMatch(prompts[1], /getByRole\('listitem'\)\.first/)
  assert.match(prompts[2], /The pages differ from their mockups:\n- orders, error, 1000×700: missing: button "Try again"/)
  assert.doesNotMatch(prompts[2], /Hidden tests/)
  assert.match(prompts[3], /do not look like their mockups:\nThe button is too close/)
  // Refused, then accepted. The landing shows the same pictures, so nobody is asked again.
  assert.equal(looks.length, 2)
  assert.deepEqual(looks.map((l) => l.images), Array(looks.length).fill(Array(6).fill('PNG')))
  assert.match(looks[0].prompt, /1 and 2: home\.start\.1000x700\n3 and 4: orders\.error\.1000x700\n5 and 6: orders\.list\.1000x700/)
  assert.ok((await git(s.repo, 'ls-tree', '-r', '--name-only', r.branch)).includes('tests/browser/a.test.mjs'))
  assert.deepEqual(readdirSync(join(s.runs, r.run, 'screens')), [])
}))

test('a doubt about a page reaches the owner, who finds the pictures, and main waits', () => product(async (s) => {
  await shop(s)
  s.config.merge = true
  const before = await head(s.repo)
  const looks: Look[] = []
  const r = await (await start(s, [one('a')], { worker: team(() => orders(), looks, () => 'Unclear: the list may need more space.') })).run()
  assert.equal(r.landed, 1, JSON.stringify(r.features.map((f) => f.detail)))
  assert.equal(r.outcome, 'incomplete')
  assert.match(r.detail!, /main was left alone, because a reviewer could not tell/)
  assert.equal(await head(s.repo), before)
  assert.match(render(r), /for you to decide on:\n  Unclear: the list may need more space\./)
  assert.ok(existsSync(join(s.runs, r.run, 'screens', r.unclearScreens[0].commit, 'orders.list.1000x700.page.png')))
  assert.equal(events(s, r.run).filter((e) => e.type === 'screens.reviewed').length, 1, 'the same pictures are not shown twice')
}))
