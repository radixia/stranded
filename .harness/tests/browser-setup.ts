// A shop in a real browser, for the browser tests. They are in several files, because the time limit counts per file.
import { after, before } from 'node:test'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { dir, roadmap, roadmapSettings } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, isolated, temp } from '../src/process.js'
import type { Worker } from '../src/roadmap/engine.js'
import { browse, type Mockup } from '../src/roadmap/mockups.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import type { Setup } from './roadmap-setup.js'

export const write = (root: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
export const style = 'body{margin:0;color:#1b1f3b;background:#fff}button{background:#0b6e4f;color:white;border:0}'
export const html = (body: string, css = style) => '<!doctype html><html lang="en"><title>Shop</title><style>' + css + '</style><body>' + body + '</body></html>'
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
export const orders = (failed = '<p role="alert">The orders cannot be loaded.</p><button>Try again</button>', css = style) =>
  html(`<main></main><script>fetch('/api/orders').then((r) => r.ok ? r.json() : Promise.reject()).then((list) => {
  document.querySelector('main').innerHTML = '<h1>Orders</h1><input placeholder="Search"><ul>' + list.map((o) => '<li>' + o + '</li>').join('') + '</ul><button>New order</button>'
}, () => { document.querySelector('main').innerHTML = '<h1>Orders</h1>' + ${JSON.stringify(failed)} })</script>`, css)
export const drawn = {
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
export const look = async (page?: string, more: object = {}) =>
  isolated(await site(page), browse({ ...settings, ...more }, [], { mockups: compared })).then(() => '', (error: Error) => error.message)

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
export async function shop(s: Setup) {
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
export type Look = { prompt: string; images: string[] }
export const team = (page: (n: number) => string, looks: Look[], verdict: (n: number, prompt: string) => string | undefined = () => undefined, prompts: string[] = []): Worker => {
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
