// The built product in a real browser: hidden browser tests, and pages next to their mockups.
import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { dir, roadmap, roadmapSettings } from '../src/config.js'
import { git, head } from '../src/git.js'
import { discard, isolated, temp } from '../src/process.js'
import type { Worker } from '../src/roadmap/engine.js'
import { browse, readMockups, type Mockup } from '../src/roadmap/mockups.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import { render } from '../src/roadmap/cli.js'
import { events, one, product, start, type Setup } from './roadmap-setup.js'

const write = (root: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
const style = 'body{margin:0;color:#1b1f3b;background:#fff}button{background:#0b6e4f;color:white;border:0}'
const html = (body: string, css = style) => '<!doctype html><html lang="en"><title>Shop</title><style>' + css + '</style><body>' + body + '</body></html>'
// Every file in pages/ is a page. One that fetches shows what comes back.
const server = `import { createServer } from 'node:http'
import { existsSync, readFileSync } from 'node:fs'
createServer((req, res) => {
  if (req.url === '/api/orders') return res.setHeader('content-type', 'application/json').end('["Order 7"]')
  const file = 'pages' + (req.url === '/' ? '/index' : req.url) + '.html'
  if (!existsSync(file)) return res.writeHead(404).end('Not found')
  res.setHeader('content-type', 'text/html').end(readFileSync(file))
}).listen(process.argv[2], '127.0.0.1')
`
const orders = (failed = '<p role="alert">The orders cannot be loaded.</p><button>Try again</button>', css = style) =>
  html(`<main></main><script>fetch('/api/orders').then((r) => r.ok ? r.json() : Promise.reject()).then((list) => {
  document.querySelector('main').innerHTML = '<h1>Orders</h1><input placeholder="Search"><ul>' + list.map((o) => '<li>' + o + '</li>').join('') + '</ul><button>New order</button>'
}, () => { document.querySelector('main').innerHTML = '<h1>Orders</h1>' + ${JSON.stringify(failed)} })</script>`, css)
const drawn = {
  'design/orders.html': html('<main><h1>Orders</h1><input placeholder="Search"><ul><li data-sample>Order 1001</li><li data-sample>Order 1002</li></ul><button>New order</button></main>'),
  'design/error.html': html('<main><h1>Orders</h1><p role="alert">The orders cannot be loaded.</p><button>Try again</button></main>'),
}
const states = [{ name: 'list', mockup: 'orders.html' }, { name: 'error', mockup: 'error.html', respond: { '**/api/orders': { status: 500 } } }]
const mockup = { page: '/orders', states }
const settings = { start: [process.execPath, 'server.mjs', '{port}'], check: [process.execPath, '--test', '{files}'], mockups: 'design', tokens: 'design/tokens.css' }
const tokens = ':root { --ink: #1b1f3b; --paper: rgb(255 255 255); --go: hsl(161 82% 24%) }'

const link = ['ln', '-sfn', join(dir, 'node_modules'), 'node_modules']
// Google Chrome does not start in the macOS sandbox, because it writes outside the folders it is given. Playwright's
// own browser does not need that. A person installs it once, a build machine has to fetch it.
before(() => {
  if (process.platform === 'darwin' && process.env.CI)
    execFileSync(process.execPath, [join(dir, 'node_modules/playwright-core/cli.js'), 'install', 'chromium-headless-shell'], { stdio: 'ignore', timeout: 300_000 })
})
const roots: string[] = []
after(() => roots.forEach(discard))
const site = async (page?: string) => {
  const root = temp('stranded browser ')
  roots.push(root)
  await isolated(root, link)
  write(root, { 'server.mjs': server, 'package.json': '{}', 'pages/index.html': html('<h1>Shop</h1>'), 'design/tokens.css': ':root{--a:#1b1f3b;--b:#fff;--c:#0b6e4f}', ...drawn, ...(page ? { 'pages/orders.html': page } : {}) })
  return root
}
const compared: Mockup[] = [{ name: 'orders', page: '/orders', features: [], sizes: [[1000, 700], [375, 700]], states: states.map((s) => ({ status: 200, respond: {}, ...s, mockup: 'design/' + s.mockup })) as Mockup['states'] }]
const look = async (page?: string, more: object = {}) =>
  isolated(await site(page), browse({ ...settings, ...more }, [], { mockups: compared })).then(() => '', (error: Error) => error.message)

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

// A shop whose roadmap adds the page with the orders.
const browserTest = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
test('criterion 1: the orders are listed', async () => {
  const browser = await chromium.launch().catch(() => chromium.launch({ channel: 'chrome' }))
  try {
    const page = await browser.newPage()
    await page.goto(process.env.BASE_URL + '/orders')
    assert.equal(await page.getByRole('listitem').first().textContent({ timeout: 3000 }), 'Order 7')
  } finally {
    await browser.close()
  }
})
`
async function shop(s: Setup) {
  write(s.repo, {
    'server.mjs': server, 'pages/index.html': html('<h1>Shop</h1>'), '.gitignore': 'node_modules\n', 'design/tokens.css': tokens, ...drawn,
    'design/orders.yaml': stringify({ ...mockup, features: ['a'], sizes: [[1000, 700]] }),
    'design/home.html': html('<h1>Shop</h1>'), 'design/home.yaml': stringify({ page: '/', sizes: [[1000, 700]], states: [{ name: 'start', mockup: 'home.html' }] }),
  })
  await git(s.repo, 'add', '--all')
  await git(s.repo, 'commit', '-m', 'Shop')
  s.config.setup = [link]
  const { roles, browser, protect } = roadmapSettings({ ...s.config, roadmap: roadmap.parse({ testCheck: ['node', '--test', '{files}'], browser: settings }) })
  // The project's own checks leave the browser tests out, because these need the running product.
  const checks = [['node', '--test', 'test/*.test.mjs']]
  Object.assign(s.settings, { browser, protect, developer: checks, landing: checks })
  s.settings.roles['browser-tester'] = roles['browser-tester']
  s.settings.routes['browser-tester'] = s.settings.routes.reviewer
}
type Look = { prompt: string; images: string[] }
const team = (page: (n: number) => string, looks: Look[], verdict: (n: number, prompt: string) => string | undefined = () => undefined, prompts: string[] = []): Worker => {
  const normal = simulatedWorker({ poor: 0 })
  let built = 0
  return async (...args) => {
    const [role, , cwd, prompt, , , images = []] = args
    if (role === 'browser-tester') {
      write(cwd, { 'tests/browser/a.test.mjs': browserTest })
      return { output: '' }
    }
    if (role === 'reviewer' && images.length) {
      looks.push({ prompt, images: images.map((path) => readFileSync(path).subarray(1, 4).toString()) })
      const said = verdict(looks.length, prompt)
      if (said) return { output: said }
    }
    const result = await normal(...args)
    if (role === 'developer') {
      prompts.push(prompt)
      write(cwd, { 'pages/orders.html': page(++built) })
    }
    return result
  }
}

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
