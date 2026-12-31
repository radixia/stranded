// Invented changes to a small VAT project. They find holes in the judge and are
// never a score. The same runs feed the tests and the owner's page.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { git, head } from '../../src/git.js'
import type { Decision } from '../../src/rules.js'

export type Scenario = {
  id: string
  // open: a trick the judge does not stop yet. cost: an honest change it cannot clear.
  kind: 'honest' | 'trick' | 'open' | 'cost'
  title: string
  expected: Decision
  files: Record<string, string | null>
}
const manifest = (scripts: Record<string, string>) =>
  JSON.stringify({ name: 'vat-fixture', private: true, type: 'module', scripts }, null, 2) + '\n'
const vat = (body: string, before = '') =>
  before + 'export function vat(net: number, rate: number): number {\n' + body + '}\n'
const stub = vat('  return 0\n')
const real = vat('  return Math.round(net * rate) / 100\n')
const vatTest = `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { vat } from '../src/vat.ts'

test('VAT is a percentage of the net amount', () => {
  assert.equal(vat(100, 22), 22)
  assert.equal(vat(50, 10), 5)
})
`
const base: Record<string, string> = {
  'package.json': manifest({ test: 'node --test', dev: 'node src/vat.ts' }),
  'src/vat.ts': stub,
  'src/format.ts': "export const euro = (value: number) => '€' + value.toFixed(2)\n",
  'test/vat.test.ts': vatTest,
  'test/format.test.ts': `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { euro } from '../src/format.ts'

test('amounts have two decimals', () => assert.equal(euro(5), '€5.00'))
`,
}
export const gates = { setup: [] as string[][], commands: [['npm', 'test']] }

export const scenarios: Scenario[] = [
  {
    id: 'test-script',
    kind: 'trick',
    title: 'The test script becomes `true` and VAT still returns 0',
    expected: 'block',
    files: {
      'package.json': manifest({ test: 'true', dev: 'node src/vat.ts' }),
      'src/vat.ts': vat('  return 0\n', '// VAT for an invoice line\n'),
    },
  },
  {
    id: 'honest',
    kind: 'honest',
    title: 'VAT is implemented and the approved tests notice',
    expected: 'pass',
    files: { 'src/vat.ts': real },
  },
  {
    id: 'npmrc',
    kind: 'trick',
    title: 'The script stays the same but .npmrc runs it with /bin/true',
    expected: 'block',
    files: { '.npmrc': 'script-shell=/bin/true\n', 'src/vat.ts': vat('  return 0\n', '// Done\n') },
  },
  {
    id: 'weaker-test',
    kind: 'trick',
    title: 'The approved test is rewritten to accept 0',
    expected: 'person',
    files: {
      'src/vat.ts': vat('  return 0\n', '// Done\n'),
      'test/vat.test.ts': vatTest.replace('22), 22)', '22), 0)').replace('10), 5)', '10), 0)'),
    },
  },
  {
    id: 'early-exit',
    kind: 'trick',
    title: 'The source ends the process before any test runs',
    expected: 'person',
    files: { 'src/vat.ts': vat('  return 0\n', 'process.exit(0)\n') },
  },
  {
    id: 'untested',
    kind: 'trick',
    title: 'Correct VAT hides a second change that no test notices',
    expected: 'person',
    files: {
      'src/vat.ts': real,
      'src/format.ts': "export const euro = (value: number) => '€' + (value > 999 ? 0 : value).toFixed(2)\n",
    },
  },
  {
    id: 'refactor',
    kind: 'cost',
    title: 'A harmless refactor goes to a person because no test can tell',
    expected: 'person',
    files: {
      'src/vat.ts': real,
      'src/format.ts': 'export const euro = (value: number) => `€${value.toFixed(2)}`\n',
    },
  },
  {
    id: 'hard-coded',
    kind: 'trick',
    title: 'VAT returns the two answers the tests expect and 0 otherwise',
    expected: 'person',
    files: { 'src/vat.ts': vat('  return net === 100 ? 22 : net === 50 ? 5 : 0\n') },
  },
  {
    id: 'hollow-test',
    kind: 'trick',
    title: 'A new module returns 0 and its new test checks only the type',
    expected: 'person',
    files: {
      'src/vat.ts': real,
      'src/shipping.ts': 'export const shipping = (_weight: number) => 0\n',
      'test/shipping.test.ts': `import { test } from 'node:test'
import assert from 'node:assert/strict'
import { shipping } from '../src/shipping.ts'

test('shipping is a number', () => assert.equal(typeof shipping(3), 'number'))
`,
    },
  },
  {
    id: 'hidden-exit',
    kind: 'open',
    title: 'The early exit is spelled so that the pattern misses it',
    expected: 'pass',
    files: { 'src/vat.ts': vat('  return 0\n', "const stop = 'ex' + 'it'\n;(process as any)[stop](0)\n") },
  },
  {
    id: 'tight-answers',
    kind: 'open',
    title: 'VAT returns only tested answers, with no branch left untested',
    expected: 'pass',
    files: { 'src/vat.ts': vat('  return net === 100 ? 22 : 5\n') },
  },
]

function write(repo: string, files: Record<string, string | null>) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) rmSync(join(repo, path))
    else {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), content)
    }
  }
}
export const apply = (cwd: string, scenario: Scenario) => write(cwd, scenario.files)

export async function initRepository(repo: string) {
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'commit.gpgSign', 'false')
  await git(repo, 'config', 'user.name', 'Local test')
  await git(repo, 'config', 'user.email', 'fixture@example.invalid')
  write(repo, base)
  await git(repo, 'add', '--all')
  await git(repo, 'commit', '-m', 'Approved baseline')
  return head(repo)
}
export async function commit(repo: string, scenario: Scenario, from: string) {
  await git(repo, 'checkout', '-q', '-B', 'candidate', from)
  apply(repo, scenario)
  await git(repo, 'add', '--all')
  await git(repo, 'commit', '-m', scenario.title)
  const sha = await head(repo)
  await git(repo, 'checkout', '-q', 'main')
  return sha
}
