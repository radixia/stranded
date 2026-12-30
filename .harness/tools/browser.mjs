// Builds the product in the current folder, starts it, and looks at it in a real browser: with the project's own
// browser tests, and next to its mockups. Runs inside the sandbox. The first argument is the plan as JSON, the
// rest are test files. Exits with 1 and says what differs.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { Agent, get } from 'node:http'
import { createRequire } from 'node:module'
import { createServer } from 'node:net'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [given, ...files] = process.argv.slice(2)
const plan = JSON.parse(given)
const local = '127.0.0.1,localhost'
const env = { ...process.env, NEXT_TELEMETRY_DISABLED: '1' }
if (plan.browsers) env.PLAYWRIGHT_BROWSERS_PATH = process.env.PLAYWRIGHT_BROWSERS_PATH = plan.browsers
for (const name of ['NO_PROXY', 'no_proxy']) env[name] = [process.env[name], local].filter(Boolean).join(',')

const children = new Set()
function begin(argv, more = {}) {
  // A group of its own, because npm and npx start the real program as a child.
  const child = spawn(argv[0], argv.slice(1), { env: { ...env, ...more }, stdio: ['ignore', 'pipe', 'pipe'], detached: true })
  const state = { child, output: '', code: undefined }
  children.add(child)
  for (const stream of [child.stdout, child.stderr]) stream.on('data', (d) => (state.output = (state.output + d).slice(-100_000)))
  state.ended = new Promise((done) => {
    child.on('error', (error) => { state.output += error.message; state.code = 127; done(127) })
    child.on('close', (code, signal) => { children.delete(child); state.code = code ?? 128; if (signal) state.output += '\n' + signal; done(state.code) })
  })
  return state
}
const end = () => { for (const child of children) try { process.kill(-child.pid, 'SIGKILL') } catch {} }
process.on('exit', end)

const freePort = () => new Promise((done, fail) => {
  const server = createServer().on('error', fail).listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => done(port)) })
})
// Its own agent, so that no proxy setting applies.
const answers = (url) => new Promise((done) => {
  get(url, { agent: new Agent() }, (r) => { r.resume(); done(true) }).on('error', () => done(false)).setTimeout(5000, function () { this.destroy() })
})
class Problem extends Error {}

async function start() {
  if (plan.build) {
    const build = begin(plan.build)
    if (await build.ended) throw new Problem('The build fails:\n' + build.output)
  }
  const port = String(await freePort())
  const server = begin(plan.start.map((arg) => arg.replaceAll('{port}', port)), { PORT: port, HOSTNAME: '127.0.0.1' })
  const url = 'http://127.0.0.1:' + port
  for (const limit = Date.now() + 60_000; !(await answers(url)); await new Promise((d) => setTimeout(d, 100))) {
    if (server.code !== undefined) throw new Problem('The product stopped right after its start:\n' + server.output)
    if (Date.now() > limit) throw new Problem('The product does not answer on port ' + port + ' after 60 seconds:\n' + server.output)
  }
  return { url, server }
}

// What Playwright's test runner saw on the page when a test failed. The same file also quotes the test: leave that out.
function snapshots(folder) {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true }).filter((name) => String(name).endsWith('error-context.md')).slice(0, 5).map((name) =>
    readFileSync(join(folder, String(name)), 'utf8').match(/# Page snapshot\s+```ya?ml\n([\s\S]*?)\n```/)?.[1]).filter(Boolean)
}
const tests = (some, url) => begin(plan.check.flatMap((arg) => (arg === '{files}' ? some : [arg])), { BASE_URL: url, PLAYWRIGHT_TEST_BASE_URL: url })

const sample = '\u2042'
const elements = new Set(['heading', 'button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'switch', 'tab', 'img', 'slider', 'spinbutton', 'menuitem', 'columnheader'])
const tidy = (text) => String(text ?? '').replace(/\s+/g, ' ').trim()
// The parts of a page that people and screen readers get, in order.
function parts(nodes) {
  const found = { elements: [], texts: [] }
  const visit = (node) => {
    if (typeof node === 'string') return void found.texts.push(tidy(node))
    if (node.box && !(node.box.width > 0 && node.box.height > 0)) return
    if (elements.has(node.role))
      found.elements.push({ role: node.role, name: tidy(node.name ?? node.text), level: node.level, disabled: !!node.disabled, placeholder: tidy(node.placeholder) })
    else if (node.role === 'text' && node.name) found.texts.push(tidy(node.name))
    if (node.text) found.texts.push(tidy(node.text))
    for (const child of node.children ?? []) visit(child)
    if (elements.has(node.role) && !node.children && !node.text) found.texts.push(tidy(node.name))
  }
  ;[].concat(nodes).forEach(visit)
  return found
}
// Sample content in a mockup stands for any content.
const pattern = (text) => RegExp('^' + text.split(RegExp(sample + '+')).map((s) => s.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')).join('.*') + '$', 's')
const fits = (wanted, there) => (wanted.includes(sample) ? pattern(wanted).test(there) : wanted === there)
const named = (e) => e.role + (e.name ? ' "' + e.name.replaceAll(sample, '…') + '"' : '') + (e.level ? ' of level ' + e.level : '') + (e.disabled ? ', disabled' : '')

function compare(wanted, there) {
  const problems = []
  const left = [...there.elements]
  // Exact names first, so that sample content does not take their place.
  for (const e of [...wanted.elements].sort((a, b) => a.name.includes(sample) - b.name.includes(sample))) {
    const same = (o) => o.role === e.role && fits(e.name, o.name) && (e.level ?? o.level) === o.level && e.disabled === o.disabled && fits(e.placeholder, o.placeholder)
    const at = left.findIndex(same)
    if (at >= 0) left.splice(at, 1)
    else if (!(e.name.includes(sample) && there.elements.some(same))) {
      const near = left.find((o) => o.role === e.role && fits(e.name, o.name)) ?? left.find((o) => fits(e.name, o.name) && e.name)
      problems.push('missing: ' + named(e) + (e.placeholder ? ' with placeholder "' + e.placeholder + '"' : '') + (near ? '. The page has ' + named(near) + (near.placeholder ? ' with placeholder "' + near.placeholder + '"' : '') : ''))
    }
  }
  const all = tidy(there.texts.join(' '))
  const names = new Set(wanted.elements.map((e) => e.name))
  for (const text of new Set(wanted.texts))
    for (const piece of text.split(RegExp(sample + '+')).map(tidy))
      if (/[\p{L}\p{N}]/u.test(piece) && !names.has(text) && !all.includes(piece)) problems.push('missing text: "' + piece + '"')
  return problems
}

// Runs in the page. Colours come back as red, green and blue, whatever notation the style sheet uses.
function colours() {
  const pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true })
  const rgb = (value) => {
    const plain = value.match(/^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/)
    if (plain) return plain[4] === '0' ? undefined : plain.slice(1, 4).join()
    pen.clearRect(0, 0, 1, 1)
    pen.fillStyle = value
    pen.fillRect(0, 0, 1, 1)
    const [r, g, b, a] = pen.getImageData(0, 0, 1, 1).data
    return a ? [r, g, b].join() : undefined
  }
  const seen = {}
  for (const element of document.body.querySelectorAll('*')) {
    const style = getComputedStyle(element)
    const box = element.getBoundingClientRect()
    if (!box.width || !box.height || style.visibility !== 'visible' || style.opacity === '0') continue
    const used = { background: style.backgroundColor }
    if ([...element.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) used.text = style.color
    for (const side of ['Top', 'Right', 'Bottom', 'Left'])
      if (parseFloat(style['border' + side + 'Width']) && style['border' + side + 'Style'] !== 'none') used['border ' + side.toLowerCase()] = style['border' + side + 'Color']
    if (element instanceof SVGElement) for (const kind of ['fill', 'stroke']) if (style[kind] !== 'none' && !style[kind].startsWith('url')) used[kind] = style[kind]
    for (const [kind, value] of Object.entries(used)) {
      const colour = rgb(value)
      if (colour) seen[colour] ??= kind.split(' ')[0] + ' of <' + element.localName + '>' + (element.textContent.trim() ? ' "' + element.textContent.trim().replace(/\s+/g, ' ').slice(0, 40) + '"' : '')
    }
  }
  const html = rgb(getComputedStyle(document.body).backgroundColor)
  if (html) seen[html] ??= 'background of <body>'
  return seen
}
const hex = (rgb) => '#' + rgb.split(',').map((n) => Number(n).toString(16).padStart(2, '0')).join('')
const close = (a, b) => a.split(',').every((n, i) => Math.abs(n - b.split(',')[i]) <= 1)

async function look(url) {
  const near = createRequire(join(process.cwd(), 'package.json'))
  let playwright
  for (const name of ['playwright-core', 'playwright', '@playwright/test'])
    try { playwright ??= near(name) } catch {}
  if (!playwright) throw new Problem('Install @playwright/test in the project. The comparison with mockups uses its browser.')
  const { chromium } = playwright
  const args = ['--no-proxy-server']
  const browser = await chromium.launch({ args }).catch((own) => chromium.launch({ channel: 'chrome', args }).catch((chrome) => {
    throw new Problem('No browser starts. Install one with npx playwright install chromium.\nPlaywright\'s own: ' + own.message + '\nChrome: ' + chrome.message)
  }))
  const problems = []
  try {
    // A name for a colour can stand in a style sheet or in any shape of JSON.
    let allowed
    const probe = await browser.newPage()
    if (plan.tokens) {
      const found = readFileSync(plan.tokens, 'utf8').match(/#[\da-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\([^()]*\)/gi) ?? []
      await probe.setContent(found.map(() => '<p>x</p>').join(''))
      await probe.evaluate((list) => document.querySelectorAll('p').forEach((p, i) => (p.style.color = list[i])), found)
      allowed = Object.keys(await probe.evaluate(colours))
      if (!allowed.length) throw new Problem('No colours in ' + plan.tokens)
    }
    await probe.close()
    for (const mockup of plan.mockups) for (const state of mockup.states) for (const [width, height] of mockup.sizes) {
      const where = mockup.name + ', ' + state.name + ', ' + width + '×' + height
      const say = (text) => problems.push(where + ': ' + text)
      const context = await browser.newContext({ viewport: { width, height }, reducedMotion: 'reduce', deviceScaleFactor: 1 })
      try {
        const shot = async (page, kind) => {
          if (!plan.shots) return
          mkdirSync(plan.shots, { recursive: true })
          const name = [mockup.name, state.name, width + 'x' + height, kind].join('.') + '.png'
          // Models refuse very tall pictures.
          const tall = await page.evaluate(() => document.documentElement.scrollHeight)
          writeFileSync(join(plan.shots, name), await page.screenshot({ animations: 'disabled', ...(tall > 4000 ? { fullPage: true, clip: { x: 0, y: 0, width, height: 4000 } } : { fullPage: true }) }))
        }
        const drawing = await context.newPage()
        const isPage = /\.html?$/i.test(state.mockup)
        await drawing.goto(pathToFileURL(resolve(state.mockup)).href)
        let wanted = { elements: [], texts: [] }
        if (isPage) {
          await shot(drawing, 'mockup')
          await drawing.evaluate((mark) => {
            for (const element of document.querySelectorAll('[data-sample]')) {
              const walk = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
              while (walk.nextNode()) if (walk.currentNode.data.trim()) walk.currentNode.data = mark
              for (const e of [element, ...element.querySelectorAll('*')]) for (const name of ['alt', 'aria-label', 'placeholder', 'title']) if (e.hasAttribute(name)) e.setAttribute(name, mark)
            }
          }, sample)
          wanted = parts(await drawing.locator('body').ariaSnapshotJSON({ boxes: true }))
        }
        const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth + 1)
        const wide = isPage && (await sideways(drawing))

        const page = await context.newPage()
        page.on('pageerror', (error) => say('the page throws ' + tidy(error.message).slice(0, 300)))
        for (const [match, r] of Object.entries(state.respond ?? {}))
          await page.route(match, (route) => route.fulfill({ status: r.status, contentType: typeof r.body === 'string' ? 'text/plain' : 'application/json', body: typeof r.body === 'string' ? r.body : JSON.stringify(r.body ?? null) }))
        const path = state.page ?? mockup.page
        const response = await page.goto(url + path, { waitUntil: 'load' })
        await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {})
        if (response?.status() !== state.status) say(path + ' answers with status ' + response?.status() + ' instead of ' + state.status)
        // Content can still arrive, so look again for a while before calling it missing.
        let missing
        for (const limit = Date.now() + 5000; ; await page.waitForTimeout(250)) {
          missing = compare(wanted, parts(await page.locator('body').ariaSnapshotJSON({ boxes: true })))
          if (!missing.length || Date.now() > limit) break
        }
        missing.slice(0, 30).forEach(say)
        if (!wide && (await sideways(page))) say('the page scrolls sideways')
        // The mockup is approved too, down to the default colours of its form fields.
        const from = allowed || isPage ? [...(allowed ?? []), ...(isPage ? Object.keys(await drawing.evaluate(colours)) : [])] : undefined
        if (from)
          for (const [colour, use] of Object.entries(await page.evaluate(colours)))
            if (!from.some((other) => close(other, colour))) say('colour ' + hex(colour) + ' (' + use + ') is not in ' + [plan.tokens, isPage && 'the mockup'].filter(Boolean).join(' or '))
        await shot(page, 'page')
        if (!isPage && plan.shots) writeFileSync(join(plan.shots, [mockup.name, state.name, width + 'x' + height, 'mockup'].join('.') + '.png'), readFileSync(state.mockup))
      } finally {
        await context.close()
      }
    }
  } finally {
    await browser.close()
  }
  return problems
}

try {
  const { url, server } = await start()
  if (plan.each) {
    // Which test files pass here? Used where every one of them should fail.
    const passing = []
    for (const file of files) if (!(await tests([file], url).ended)) passing.push(file)
    console.log(JSON.stringify(passing))
  } else {
    const failures = []
    if (files.length) {
      const run = tests(files, url)
      if (await run.ended)
        failures.push('Browser tests fail:\n' + run.output + snapshots('test-results').map((s) => '\nThe page when a test failed:\n' + s).join('\n'))
    }
    if (plan.mockups?.length) {
      const problems = await look(url)
      if (problems.length) failures.push('The pages differ from their mockups:\n- ' + problems.join('\n- '))
    }
    if (server.code !== undefined) failures.push('The product stopped while it was being checked:\n' + server.output)
    if (failures.length) throw new Problem(failures.join('\n\n'))
  }
  process.exit(0)
} catch (error) {
  console.error(error instanceof Problem ? error.message : error.stack)
  process.exit(1)
}
