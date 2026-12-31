// Pages in a real browser, next to their mockups.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { stringify } from 'yaml'
import { git, head } from '../src/git.js'
import { readMockups } from '../src/roadmap/mockups.js'
import { drawn, look, orders, style, write } from './browser-setup.js'
import { product } from './roadmap-setup.js'

test('a page that matches its mockups passes, whatever the real content is', async () => {
  assert.equal(await look(orders()), '')
})

test('a wrong route, a missing state, a foreign colour and other faults are each reported', async () => {
  await Promise.all(([
    [undefined, /orders, list, 1000×700: \/orders answers with status 404 instead of 200/, /missing: heading "Orders" of level 1/],
    [orders('<p>Oops</p>'), /orders, error, 375×700: missing: button "Try again"/, /missing text: "The orders cannot be loaded\."/],
    [orders(undefined, style.replace('#0b6e4f', '#0b6e99')), /colour #0b6e99 \(background of <button> "New order"\) is not in design\/tokens\.css or the mockup/],
    [orders().replace('<h1>Orders</h1><input', '<h2>Orders</h2><input'), /missing: heading "Orders" of level 1\. The page has heading "Orders" of level 2/],
    [orders().replace('placeholder="Search"', 'placeholder="Find"'), /missing: textbox "Search"/],
    [orders().replace('<main>', '<div style="width:600px;height:1px"></div><main>'), /orders, list, 375×700: the page scrolls sideways/],
    [orders().replace('<script>', '<script>setTimeout(() => { throw Error("broken") })</script><script>'), /the page throws broken/],
  ] as [string | undefined, ...RegExp[]][]).map(async ([page, ...expected]) => {
    const problems = await look(page)
    for (const pattern of expected) assert.match(problems, pattern)
    assert.doesNotMatch(problems, /\u2042/)
  }))
})

test('a product that does not start or stops says why', async () => {
  assert.match(await look('', { start: [process.execPath, '-e', 'console.error("no database"); process.exit(3)'] }), /stopped right after its start:\nno database/)
  assert.match(await look('', { build: [process.execPath, '-e', 'console.error("type error"); process.exit(1)'] }), /The build fails:\ntype error/)
})

test('mockup files are read from the commit and checked', () => product(async ({ repo }) => {
  const commit = async (files: Record<string, string>) => {
    write(repo, files)
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '-m', 'Mockups')
    return readMockups(repo, await head(repo), 'design')
  }
  const [m] = await commit({ ...drawn, 'design/shop/list.yaml': stringify({ page: '/orders', features: ['orders'], states: [{ name: 'list', mockup: 'list.png' }] }), 'design/shop/list.png': 'x' })
  assert.deepEqual([m.name, m.states[0].mockup, m.sizes.length], ['shop-list', 'design/shop/list.png', 2])
  await assert.rejects(commit({ 'design/a.yaml': stringify({ page: '/a', states: [{ name: 'x', mockup: 'gone.html' }] }) }), /names files that are not committed in design: design\/gone\.html/)
  await assert.rejects(commit({ 'design/a.yaml': stringify({ page: 'http://elsewhere', states: [{ name: 'x', mockup: 'orders.html' }] }) }), /start with one \//)
  await assert.rejects(commit({ 'design/a.yaml': stringify({ page: '/a', states: [{ name: 'x', mockup: '../src/x.html' }] }) }), /stay inside the project/)
}))
