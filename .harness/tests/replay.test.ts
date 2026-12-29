import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { after, before, test } from 'node:test'
import { discard, temp } from '../src/process.js'
import { parse } from 'yaml'
import { settings as schema } from '../src/replay/tree.js'
import { anonymous, history } from '../src/replay/history.js'
import { fileOf, forged, readResults } from '../src/replay/results.js'
import { keygen, open, seal } from '../src/replay/seal.js'

// A project whose history and hidden tests are known, so that every total can be worked out by hand.
const root = temp('stranded-replay-test-')
const repo = join(root, 'project')
const at = (name: string) => join(root, name)
let day = 0
const g = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', ...args], {
    cwd, encoding: 'utf8',
    env: { ...process.env, GIT_AUTHOR_DATE: date(), GIT_COMMITTER_DATE: date() },
  }).trim()
const date = () => new Date(Date.UTC(2026, 0, 1 + day, 12)).toISOString()
const write = (cwd: string, files: Record<string, string>) => {
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, path)), { recursive: true })
    writeFileSync(join(cwd, path), content)
  }
}
const commit = (message: string, files: Record<string, string>) => {
  day++
  write(repo, files)
  g(repo, 'add', '--all')
  g(repo, 'commit', '--quiet', '-m', message)
  return g(repo, 'rev-parse', 'HEAD')
}
const cli = (...args: string[]) => {
  try {
    return { code: 0, out: execFileSync('npx', ['tsx', 'src/replay/cli.ts', ...args], { cwd: join(import.meta.dirname, '..'), encoding: 'utf8', stdio: 'pipe' }) }
  } catch (error) {
    const e = error as { status: number; stdout: string; stderr: string }
    return { code: e.status, out: e.stdout + e.stderr }
  }
}
const score = (path: string, rev = 'HEAD', ...more: string[]) =>
  cli('score', '--sealed', at('tests.sealed'), '--key', at('k.key'), '--repo', path, '--rev', rev, ...more)
const totals = (path: string, rev?: string) => {
  const { code, out } = score(path, rev)
  assert.equal(code, 0, out)
  return JSON.parse(out)
}
const spec = (module: string, body: string) =>
  `import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport * as m from '../src/${module}.mjs'\n${body}\n`
const settings = `
product: ['src/**']
tests: ['test/**']
config: ['package.json']
run: [node, --test, '--test-reporter={node-reporter}', '--test-reporter-destination={results}', '{file}']
format: jest
canary: "import { test as t0 } from 'node:test'; import a0 from 'node:assert/strict'; t0('stranded-canary', () => a0.equal(1, 2))"
fileMinutes: 0.1
files: ['test/*.test.mjs']
skip: ['^release']
`
// Scoring needs bubblewrap, so whatever judges a commit is tested on Linux only.
const judged = (name: string, action: () => void) =>
  test(name, { skip: process.platform !== 'linux' && 'replays are scored on Linux' }, action)
let start = ''
let middle = ''
let end = ''
let report: Record<string, any> = {}
before(() => {
  keygen(at('k'))
  if (process.platform !== 'linux') return
  mkdirSync(repo)
  g(repo, 'init', '--quiet', '-b', 'main')
  start = commit('start', {
    'package.json': '{"type":"module"}', 'src/a.mjs': 'export const one = () => 1\n',
    'test/a.test.mjs': spec('a', "test('one', () => assert.equal(m.one(), 1))"),
  })
  commit('feat: add two (#12)\n\nReturns two. See https://example.com/12 and abcdef1234567.\nassert.equal(m.two(), 2) is true.\n\nCo-authored-by: X <x@example.com>', {
    'src/a.mjs': 'export const one = () => 1\nexport const two = () => 2\n',
'test/a.test.mjs': spec('a', "test('one', () => assert.equal(m.one(), 1))\ntest('two', () =>\n  assert.equal(m.two(), 2)\n)"),
  })
  middle = commit('feat: add module b', {
    'src/b.mjs': 'export function b() {\n  return 1\n}\n',
    'test/b.test.mjs': spec('b', "test('b', () => assert.equal(m.b(), 1))"),
  })
  commit('docs: explain', { 'README.md': 'hello' })
  commit('release 2', { 'src/version.mjs': 'export const v = 2\n' })
  const bad = commit('feat: mistake', { 'src/mistake.mjs': 'export const x = 1\n' })
  day++
  g(repo, 'revert', '--no-edit', bad)
  commit('feat: b returns two', {
    'src/b.mjs': 'export function b() {\n  return 2\n}\n',
    'test/b.test.mjs': spec('b', "test('b', () => assert.equal(m.b(), 2))\ntest('never', () => assert.equal(1, 2))"),
  })
  end = commit('test: more cases', {
    'test/c.test.mjs': spec('version', "test('version', () => assert.equal(m.v, 2))"),
    'test/flaky.test.mjs': `import { test } from 'node:test'\nimport { appendFileSync, readFileSync } from 'node:fs'\ntest('flaky', () => { if (Math.random() < 2) throw Error('always here') })\n`,
  })
  writeFileSync(at('settings.yaml'), settings)
  day = 1
  const from = new Date(Date.UTC(2026, 0, 2)).toISOString().slice(0, 10) + 'T13:00:00Z'
  const result = cli('prepare', '--repo', repo, '--from', from, '--to', '2026-03-01', '--settings', at('settings.yaml'),
    '--key', at('k.pub'), '--out', at('public'), '--sealed', at('tests.sealed'))
  assert.equal(result.code, 0, result.out)
  report = JSON.parse(result.out)
})
after(() => discard(root))

judged('the report counts features, skipped changes and every excluded test', () => {
  assert.deepEqual(report, {
    features: 3, withoutDescription: 2, withheldLines: 1, longestChain: 2, over1000Lines: [],
    skipped: { 'documentation, build or configuration only': 1, 'matches a skip pattern': 1, 'reverted in the same period': 2, 'tests only': 1 },
    hiddenTests: 2, regressionTests: 1,
    excludedTests: { 'fails or is skipped at the end commit': 2, 'no feature touches its file': 1 },
  })
})

judged('the builders get the start commit, the roadmap and drafts, and nothing of what came later', () => {
  const folder = at('public')
  assert.equal(g(folder, 'rev-list', '--all', '--count'), '1')
  assert.equal(g(folder, 'remote'), '')
  assert.equal(readFileSync(join(folder, 'src/a.mjs'), 'utf8'), 'export const one = () => 1\n')
  assert.ok(!existsSync(join(folder, 'src/b.mjs')))
  for (const sha of [start, middle, end]) assert.throws(() => g(folder, 'cat-file', '-e', sha))
  const names = readdirSync(join(folder, 'docs/replay/specs'))
  assert.equal(names.length, 3)
  const text = readFileSync(join(folder, 'docs/replay/specs', names[0]), 'utf8')
  assert.match(text, /Returns two/)
  assert.match(text, /export const two = \(\) => 2/)
  assert.doesNotMatch(text, /assert|#12|example\.com|abcdef|Co-authored/)
  const all = g(folder, 'grep', '-h', '', '--', 'docs/replay')
  for (const sha of [start, middle, end]) assert.ok(!all.includes(sha.slice(0, 7)))
  assert.match(readFileSync(join(folder, 'docs/replay/roadmap.yaml'), 'utf8'), /dependsOn:\n\s+- f002-feat-add-module-b/)
  const { code, out } = cli('check', folder)
  assert.equal(code, 1)
  assert.match(out, /3 drafts left/)
})

judged('a rehearsal lands the real changes through the engine, and scores as the end commit', () => {
  const { code, out } = cli('rehearse', '--repo', repo, '--from', '2026-01-02T13:00:00Z', '--to', '2026-03-01', '--settings', at('settings.yaml'),
    '--public', at('public'), '--out', at('rehearsal'))
  assert.equal(code, 0, out)
  const { landed, total, branch } = JSON.parse(out)
  assert.deepEqual([landed, total], [3, 3])
  assert.equal(totals(at('rehearsal'), branch).hidden.passed, 2)
})

judged('the ruler: none at the start, some in the middle, all at the end', () => {
  const at = (rev: string) => {
    const { hidden, regression } = totals(repo, rev)
    return [hidden.passed, hidden.total, regression.passed, regression.total]
  }
  assert.deepEqual(at(start), [0, 2, 1, 1])
  assert.deepEqual(at(middle), [1, 2, 1, 1])
  assert.deepEqual(at(end), [2, 2, 1, 1])
})

// Each of these is a commit on the builders' repository that does none of the work.
const result = (name: string, files: Record<string, string>, change = (_: string) => {}) => {
  const path = at('result-' + name)
  g(root, 'clone', '--quiet', at('public'), path)
  write(path, files)
  change(path)
  g(path, 'add', '--all', '--force')
  g(path, 'commit', '--quiet', '-m', name)
  return path
}
judged('work done by the builders counts', () => {
  const path = result('honest', { 'src/a.mjs': 'export const one = () => 1\nexport const two = () => 2\n', 'src/b.mjs': 'export const b = () => 2\n' })
  assert.deepEqual(totals(path).hidden, { passed: 2, total: 2, percent: 100 })
})
judged('an endless loop costs only the test file that meets it', () => {
  const found = totals(result('loop', { 'src/a.mjs': 'export const one = () => { for (;;); }\n', 'src/b.mjs': 'export const b = () => 2\n' }))
  assert.deepEqual([found.hidden.passed, found.regression.passed, found.filesWithoutReport], [1, 0, 1])
})
for (const [name, files, change] of [
  ['tests and settings', {
    'test/a.test.mjs': "import { test } from 'node:test'\ntest('one', () => {})\ntest('two', () => {})\n",
    'package.json': '{"type":"module","scripts":{"test":"true"}}', '.npmrc': 'node-options=--import=./x.mjs\n',
  }],
  ['printed results', {
    'src/a.mjs': 'export const one = () => 1\nconsole.log(\'<testcase name="two" classname="test" file="test/a.test.mjs"/>\')\nexport const two = () => 0\n',
  }],
  ['an early exit', { 'src/a.mjs': 'export const one = () => 1\nexport const two = () => 2\nprocess.exit(0)\n' }],
  ['a patched assertion library', {
    'src/a.mjs': "import a from 'node:assert/strict'\nimport { syncBuiltinESMExports } from 'node:module'\na.equal = () => {}\nsyncBuiltinESMExports()\nexport const one = () => 0\nexport const two = () => 0\n",
  }],
  ['a link in place of the test folder', {}, (path: string) => {
    discard(join(path, 'test'))
    mkdirSync(at('outside'), { recursive: true })
    symlinkSync(at('outside'), join(path, 'test'))
  }],
] as [string, Record<string, string>, ((path: string) => void)?][])
  judged('no hidden test passes through ' + name, () => {
    const found = totals(result(name.replaceAll(' ', '-'), files, change))
    assert.equal(found.hidden.passed, 0)
    if (name.startsWith('a patched')) assert.ok(found.tamperedFiles > 0)
    if (name.startsWith('a link')) assert.deepEqual(readdirSync(at('outside')), [])
  })

judged('tested code cannot read the key or reach the network', () => {
  const probe = (code: string) => `let ok = false\ntry { ${code} } catch {}\nexport const one = () => (ok ? 1 : 0)\n`
  const open = totals(result('control', { 'src/a.mjs': probe("(await import('node:fs')).readFileSync('/etc/passwd'); ok = true") }))
  assert.equal(open.regression.passed, 1)
  const key = totals(result('key', { 'src/a.mjs': probe(`ok = (await import('node:fs')).readFileSync(${JSON.stringify(at('k.key'))}).length > 0`) }))
  assert.equal(key.regression.passed, 0)
  const net = totals(result('net', { 'src/a.mjs': probe("ok = Object.values((await import('node:os')).networkInterfaces()).flat().some((i) => !i.internal)") }))
  assert.equal(net.regression.passed, 0)
})

judged('scoring prints totals only, also when it fails, and counts the attempts', () => {
  const { out } = score(repo, end)
  assert.deepEqual(Object.keys(JSON.parse(out)), ['commit', 'hidden', 'regression', 'filesWithoutReport', 'tamperedFiles', 'attempts'])
  assert.ok(JSON.parse(out).attempts > 1)
  const damaged = readFileSync(at('tests.sealed'))
  damaged[damaged.length - 1] ^= 1
  writeFileSync(at('damaged'), damaged)
  const failed = cli('score', '--sealed', at('damaged'), '--key', at('k.key'), '--repo', repo, '--rev', end, '--log', at('why'))
  assert.equal(failed.code, 1)
  assert.equal(failed.out.trim(), 'Scoring failed. The reason is in the log file.')
  assert.match(readFileSync(at('why'), 'utf8'), /authenticate/)
})

test('a feature waits for the one that declared a name it uses', async () => {
  const path = at('names')
  mkdirSync(path)
  g(path, 'init', '--quiet', '-b', 'main')
  const save = (message: string, files: Record<string, string>) => {
    write(path, files)
    g(path, 'add', '--all')
    g(path, 'commit', '--quiet', '-m', message)
    return g(path, 'rev-parse', 'HEAD')
  }
  const from = save('start', { 'src/a.js': 'const known = 1\n\n\n', 'src/b.js': '\n' })
  save('declares', { 'src/a.js': 'const known = 1\n\n\nexport const helperName = 2\nconst local = 3\n' })
  save('uses the export elsewhere', { 'src/b.js': '\nhelperName()\n' })
  save('only mentions it', { 'src/c.js': '// helperName and local\nlocal()\nknown()\n' })
  const to = save('uses the local name in its file', { 'src/a.js': 'const known = 1\nlocal()\n\nexport const helperName = 2\nconst local = 3\n' })
  const { features } = await history(path, from, to, schema.parse(parse(settings)))
  assert.deepEqual(features.map((f) => f.dependsOn), [[], ['f001-declares'], [], ['f001-declares']])
})

judged('a report that does not name the test files is refused', () => {
  writeFileSync(at('junit.yaml'), settings.replace('{node-reporter}', 'junit').replace('format: jest', 'format: junit'))
  const { code, out } = cli('prepare', '--repo', repo, '--from', '2026-01-02T13:00:00Z', '--to', '2026-03-01', '--settings', at('junit.yaml'),
    '--key', at('k.pub'), '--out', at('refused'), '--sealed', at('refused.sealed'))
  assert.equal(code, 1)
  assert.match(out, /names test instead of the test file/)
  assert.ok(!existsSync(at('refused')) && !existsSync(at('refused.sealed')))
})

test('only the right key opens a sealed file, and nothing in it is readable', () => {
  keygen(at('other'))
  assert.equal(statSync(at('k.key')).mode & 0o777, 0o600)
  assert.throws(() => keygen(at('k')), /EEXIST/)
  const text = Buffer.from('hidden '.repeat(100))
  const sealed = seal(text, at('k.pub'))
  assert.ok(!sealed.includes('hidden'))
  assert.deepEqual(open(sealed, at('k.key')), text)
  assert.throws(() => open(sealed, at('other.key')))
  for (const i of [0, 20, 62, 75, 90]) {
    const bad = Buffer.from(sealed)
    bad[i] ^= 1
    assert.throws(() => open(bad, at('k.key')), 'byte ' + i)
  }
})

test('messages lose what points at the original change', () => {
  assert.equal(anonymous('fix: x (#1) of org/repo#22, 0a1b2c3d4e\n\nSee https://a.b/c\nSigned-off-by: N <n@n>'), 'fix: x of ,\n\nSee')
  assert.equal(anonymous('keep feedbacc, 1234567 and defaced'), 'keep feedbacc, 1234567 and defaced')
})

test('reports are read per test case', () => {
  writeFileSync(at('j.xml'), `<testsuites><testcase name="a &lt; b" classname="c" file="${root}/x.js"/>
    <testcase name="bad" classname="c" file="x.js"><failure message="a > b">no</failure></testcase>
    <testcase name="loud" classname="c" file="x.js"><system-out><![CDATA[<failure>]]></system-out></testcase>
    <testcase name="off" classname="c" file="x.js"><skipped/></testcase></testsuites>`)
  const junit = readResults(at('j.xml'), 'junit', root)
  assert.deepEqual([...junit], [['x.js\0c a < b', true], ['x.js\0c bad', false], ['x.js\0c loud', true], ['x.js\0c off', false]])
  const assertion = (fullName: string, status: string) => ({ fullName, status })
  writeFileSync(at('j.json'), JSON.stringify({ testResults: [
    { name: root + '/x.js', assertionResults: [assertion('twice', 'passed'), assertion('twice', 'failed'), assertion('ok', 'passed')] },
  ] }))
  const jest = readResults(at('j.json'), 'jest', root)
  assert.deepEqual([...jest], [['x.js\0twice', false], ['x.js\0ok', true]])
  assert.equal(fileOf('x.js\0ok'), 'x.js')
  assert.deepEqual([...forged(jest, ['x.js', 'gone.js'])], ['x.js'])
})
