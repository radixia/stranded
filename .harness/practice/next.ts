// npm run practice. Three pages of a small Next.js shop, built as a roadmap: scripted agents, invented prices, but a
// real build, browser, sandbox and Git. It needs a browser: npx playwright install chromium.
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { stringify } from 'yaml'
import { configure, roadmap, roadmapSettings } from '../src/config.js'
import { git, head } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { render } from '../src/roadmap/cli.js'
import { Engine, type Worker } from '../src/roadmap/engine.js'
import type { Recorded } from '../src/roadmap/state.js'

const write = (root: string, files: Record<string, string>) => {
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
const pages = { orders: ['Orders', 'New order', 'The orders cannot be loaded.'], customers: ['Customers', 'New customer', 'The customers cannot be loaded.'], invoices: ['Invoices', 'New invoice', 'The invoices cannot be loaded.'] }
type Name = keyof typeof pages
const names = Object.keys(pages) as Name[]
const css = 'body{margin:0;font:16px/1.5 sans-serif;color:#1b1f3b;background:#fff}main{max-width:640px;margin:0 auto;padding:24px}button{background:#0b6e4f;color:#fff;border:0;padding:8px 16px;font:inherit}p{color:#b3261e}'
const drawing = (body: string) => '<!doctype html><html lang="en"><title>Mockup</title><style>' + css + '</style><main>' + body + '</main></html>\n'
const mockups = (name: Name) => {
  const [title, action, failed] = pages[name]
  return {
    [`design/mockups/${name}.html`]: drawing(`<h1>${title}</h1><button>${action}</button><ul><li data-sample>Something</li></ul>`),
    [`design/mockups/${name}-error.html`]: drawing(`<h1>${title}</h1><p role="alert">${failed}</p><button>Try again</button>`),
    [`design/mockups/${name}.yaml`]: stringify({
      page: '/' + name, features: [name],
      states: [{ name: 'list', mockup: name + '.html' }, { name: 'error', mockup: name + '-error.html', respond: { ['**/api/' + name]: { status: 500 } } }],
    }),
  }
}
// The faults that the first versions have, one for each page: a wrong route, no error state, a colour of its own.
const page = (name: Name, version: number) => {
  const [title, action, failed] = pages[name]
  const first = version === 1
  const folder = first && name === 'orders' ? 'order' : name
  const green = first && name === 'invoices' ? '#0b6e99' : 'var(--accent)'
  return {
    [`app/api/${name}/route.js`]: `export const dynamic = 'force-dynamic'\nexport const GET = () => Response.json(['${title} 7', '${title} 8'])\n`,
    [`app/${folder}/page.jsx`]: `'use client'
import { useCallback, useEffect, useState } from 'react'
const button = { background: '${green}', color: 'var(--paper)', border: 0, padding: '8px 16px', font: 'inherit' }
export default function Page() {
  const [list, setList] = useState([])
  const [failed, setFailed] = useState(false)
  const load = useCallback(() => {
    setFailed(false)
    fetch('/api/${name}').then((r) => (r.ok ? r.json() : Promise.reject())).then(setList, () => setFailed(${!(first && name === 'customers')}))
  }, [])
  useEffect(load, [load])
  if (failed) return <main><h1>${title}</h1><p role="alert" style={{ color: 'var(--alert)' }}>${failed}</p><button style={button} onClick={load}>Try again</button></main>
  return <main><h1>${title}</h1><button style={button}>${action}</button><ul>{list.map((item) => <li key={item}>{item}</li>)}</ul></main>
}
`,
  }
}
const browserTest = (name: Name) => `import { test, expect } from '@playwright/test'
test('criterion 1: ${name} are listed', async ({ page }) => {
  await page.goto('/${name}')
  await expect(page.getByRole('listitem')).toHaveText(['${pages[name][0]} 7', '${pages[name][0]} 8'])
})
`

const root = temp('stranded practice ')
try {
  const repo = join(root, 'shop')
  cpSync(join(import.meta.dirname, 'next'), repo, { recursive: true, filter: (path) => !/node_modules|\.next$/.test(path) })
  write(repo, Object.assign({}, ...names.map(mockups)))
  await git(repo, 'init', '-b', 'main')
  for (const [key, value] of [['user.name', 'Practice'], ['user.email', 'practice@example.invalid'], ['commit.gpgSign', 'false']]) await git(repo, 'config', key, value)
  await git(repo, 'add', '--all')
  await git(repo, 'commit', '-m', 'Practice shop')
  const base = configure(['--repo', repo])
  const config = {
    ...base, setup: [['npm', 'ci', '--no-audit', '--no-fund', '--prefer-offline']],
    roadmap: roadmap.parse({
      agents: 6, checks: 2, testCheck: ['node', '--test', '{files}'], developer: [['npm', 'test']], landing: [['npm', 'test']],
      browser: { build: ['npx', 'next', 'build'], start: ['npx', 'next', 'start', '-p', '{port}'], mockups: 'design/mockups', tokens: 'design/tokens.css' },
    }),
  }
  const settings = roadmapSettings(config)
  // Only the roles that this is about.
  for (const id of ['unit-tester', 'integration-tester', 'acceptance-tester']) delete settings.roles[id]
  for (const id of Object.keys(settings.routes)) settings.routes[id] = [{ runner: 'headless', cli: 'claude', model: 'scripted', name: 'scripted', cost: 0.01 }]
  const versions = new Map<string, number>()
  let pictures = 0
  const worker: Worker = async (role, _route, cwd, _prompt, [id], _hide, images) => {
    const name = id as Name
    const usage = { inputTokens: 1000, outputTokens: 100, costUsd: 0.01 }
    if (role === 'architect') return { output: '# ' + pages[name][0] + '\n\nCriterion 1: the ' + name + ' are listed at /' + name + '.', usage }
    if (role === 'browser-tester') write(cwd, { ['tests/browser/' + name + '.spec.mjs']: browserTest(name) })
    else if (role === 'developer') {
      const version = (versions.get(name) ?? 0) + 1
      versions.set(name, version)
      discard(join(cwd, 'app/order'))
      write(cwd, page(name, version))
    } else {
      pictures += images?.length ?? 0
      return { output: JSON.stringify({ verdict: 'pass', commit: await head(cwd) }), usage }
    }
    return { output: '', usage }
  }
  const begin = Date.now()
  const log: Recorded[] = []
  const engine = await Engine.start(config, settings, 'Practice', names.map((id) => ({ id, title: pages[id][0], requirement: 'A page with the ' + id, dependsOn: [] })), join(root, 'runs'), {
    worker, approve: async () => true, watch: (event) => {
      log.push(event)
      if (event.type === 'work.failed') console.log(event.feature + ' goes back:\n  ' + event.detail.split('\n').filter((line) => /missing|colour|status|criterion/.test(line)).slice(0, 4).join('\n  '))
      if (event.type === 'landing.landed') console.log((event.features.join(', ') || 'the hidden tests') + ' landed after ' + Math.round((Date.now() - begin) / 1000) + ' s')
    },
  })
  const result = await engine.run()
  console.log('\n' + render(result) + '\nPictures shown to reviewers: ' + pictures)
  const failed = new Set(log.flatMap((e) => (e.type === 'work.failed' ? [e.feature] : [])))
  if (result.outcome !== 'complete' || failed.size !== names.length) process.exitCode = 1
} finally {
  discard(root)
}
