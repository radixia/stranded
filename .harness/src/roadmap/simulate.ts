import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { git, head } from '../git.js'
import type { Worker } from './engine.js'
import { sha256, type Feature } from './model.js'

// Scripted workers for trying the engine without a model. They write real files, and the real
// checks, sandbox and Git run on them. They say nothing about how well a model would do.
const number = (text: string) => parseInt(sha256(text).slice(0, 8), 16) / 2 ** 32
export const demoFeatures = (count: number): Feature[] =>
  Array.from({ length: count }, (_, i) => {
    const kind = i === 0 ? 'changes' : i % 8 === 1 ? 'uses' : i % 5 === 2 ? 'shares' : 'adds'
    return {
      id: kind + '-' + (i + 1),
      title: {
        changes: 'Change how prices are returned', uses: 'Add a total built on the shared price helper',
        shares: 'Add a function to the shared index', adds: 'Add an independent function',
      }[kind] + ' (' + (i + 1) + ')',
      requirement: 'Sample requirement ' + (i + 1),
      dependsOn: i >= 8 && i % 7 === 0 ? ['adds-' + (i % 5 === 0 ? 4 : 5)] : [],
    }
  })

export async function demoRepository(repo: string) {
  await git(repo, 'init', '-b', 'main')
  for (const [key, value] of [
    ['commit.gpgSign', 'false'], ['user.name', 'Stranded demo'], ['user.email', 'demo@example.invalid'],
  ]) await git(repo, 'config', key, value)
  for (const folder of ['src', 'test']) mkdirSync(join(repo, folder))
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ name: 'demo', private: true, scripts: { test: 'node --test' } }) + '\n')
  writeFileSync(join(repo, 'src/index.mjs'), '// Shared index\n')
  writeFileSync(join(repo, 'src/price.mjs'), 'export const cents = (euro) => euro * 100\n')
  writeFileSync(join(repo, 'test/price.test.mjs'), priceTest('cents(2)'))
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'Sample product')
}
const imports = "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n"
const priceTest = (use: string) =>
  imports + "import { cents } from '../src/price.mjs'\ntest('price', () => assert.equal(" + use + ', 200))\n'

export function simulatedWorker(options: { ms?: number; poor?: number } = {}): Worker {
  const { ms = 0, poor = 0.5 } = options
  const calls = new Map<string, number>()
  return async (role, route, cwd, prompt, features) => {
    const [name] = features
    const call = (calls.get(role + name) ?? 0) + 1
    calls.set(role + name, call)
    if (ms) await sleep(ms * (0.5 + number(role + name + call)))
    const usage = { inputTokens: 1000, outputTokens: 100, costUsd: route.cost ?? 0 }
    if (role === 'architect') return { output: '# ' + name + '\n\nSample specification.', usage }
    if (role === 'reviewer') return { output: JSON.stringify({ verdict: 'pass', commit: await head(cwd) }), usage }
    const id = name.replaceAll('-', '_')
    const at = (path: string) => join(cwd, path)
    const file = (path: string) => readFileSync(at(path), 'utf8')
    if (role.endsWith('-tester')) {
      const folder = at('tests/' + role.slice(0, -'-tester'.length))
      mkdirSync(folder, { recursive: true })
      writeFileSync(join(folder, name + '.test.mjs'), imports + 'import { ' + id + " } from '../../src/" + name + ".mjs'\ntest('" + name + " as agreed', () => assert.equal(" + id + '(), ' + (100 + name.length) + '))\n')
      return { output: '', usage }
    }
    // Keep both sides of a conflict in the shared index.
    if (file('src/index.mjs').includes('<<<<<<<'))
      writeFileSync(at('src/index.mjs'), file('src/index.mjs').replace(/^(?:<{7}|={7}|>{7}).*\n/gm, ''))
    const expected = 100 + name.length
    // The cheap route gets some features wrong, always the same ones. Its own test catches it.
    const wrong = route.name === 'cheap' && number(name) < poor
    let body = 'export const ' + id + ' = () => ' + (wrong ? 0 : expected) + '\n'
    if (name.startsWith('changes')) {
      writeFileSync(at('src/price.mjs'), "export const cents = (euro) => ({ amount: euro * 100, currency: 'EUR' })\n")
      writeFileSync(at('test/price.test.mjs'), priceTest('cents(2).amount'))
      // Whatever already uses the old form has to change with it.
      for (const user of readdirSync(at('src')).filter((f) => f.startsWith('uses')))
        writeFileSync(at('src/' + user), file('src/' + user).replace('cents(1) +', 'cents(1).amount +'))
    }
    if (name.startsWith('uses')) {
      const field = file('src/price.mjs').includes('amount') ? '.amount' : ''
      body = "import { cents } from './price.mjs'\nexport const " + id + ' = () => cents(1)' + field + ' + ' + (wrong ? 0 : name.length) + '\n'
    }
    writeFileSync(at('src/' + name + '.mjs'), body)
    writeFileSync(
      at('test/' + name + '.test.mjs'),
      imports + 'import { ' + id + " } from '../src/" + name + ".mjs'\ntest('" + name + "', () => assert.equal(" + id + '(), ' + expected + '))\n',
    )
    const line = "export * from './" + name + ".mjs'\n"
    if (name.startsWith('shares') && !file('src/index.mjs').includes(line))
      writeFileSync(at('src/index.mjs'), file('src/index.mjs') + line)
    return { output: '', usage }
  }
}
