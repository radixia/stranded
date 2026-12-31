// Tests come from other agents than the developer, and some of them stay out of the developer's sight.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { roadmap, roadmapSettings } from '../src/config.js'
import { git } from '../src/git.js'
import { isolated } from '../src/process.js'
import { Engine, type Worker } from '../src/roadmap/engine.js'
import { withoutLines } from '../src/roadmap/sealed.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import { but, events, one, product, start, yes, type Setup } from './roadmap-setup.js'

const check = ['node', '--test', '{files}']
const marker = 'zebra-crossing-4711'
const testers = (s: Setup, ...ids: string[]) => {
  const { roles, routes } = roadmapSettings({ ...s.config, roadmap: roadmap.parse({ testCheck: check }) })
  for (const id of ids) {
    s.settings.roles[id] = roles[id]
    s.settings.routes[id] = s.settings.routes.reviewer
  }
  assert.ok(routes[ids[0]].length)
}
const write = (cwd: string, path: string, text: string) => {
  mkdirSync(dirname(join(cwd, path)), { recursive: true })
  writeFileSync(join(cwd, path), text)
}
const testFile = (id: string, value: number, title = 'gives the agreed number') =>
  "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\n" +
  `test('${title}', async () => {\n  const product = await import('../../src/${id}.mjs') // ${marker}\n  const wanted = ${value}\n  assert.equal(product.${id}(), wanted)\n})\n`
const answer = (output = '') => ({ output, usage: { inputTokens: 1, outputTokens: 1, costUsd: 0 } })
// The simulated developer writes 100 plus the length of the name.
const right = (id: string) => 100 + id.length
type Call = { role: string; cwd: string; prompt: string; hide: string[] }
const team = (roles: Record<string, (call: Call, nth: number) => Promise<string | void> | string | void>, calls: Call[] = []): Worker => {
  const normal = simulatedWorker({ poor: 0 })
  const count: Record<string, number> = {}
  return async (...args) => {
    const [role, , cwd, prompt, [id], hide = []] = args
    const call = { role, cwd, prompt, hide }
    calls.push(call)
    const n = (count[role + id] = (count[role + id] ?? 0) + 1)
    if (roles[role]) return answer((await roles[role](call, n)) ?? '')
    const result = await normal(...args)
    if (roles['after ' + role]) await roles['after ' + role](call, n)
    return result
  }
}
const files = (repo: string, branch: string) => git(repo, 'ls-tree', '-r', '--name-only', branch).then((list) => list.split('\n'))

test('separate agents write the tests, and what the developer writes in their place is discarded', () => product(async (s) => {
  testers(s, 'unit-tester', 'acceptance-tester')
  const calls: Call[] = []
  const worker = team({
    'after developer': ({ cwd }) => {
      write(cwd, 'tests/unit/mine.test.mjs', testFile('a', 1))
      write(cwd, 'tests/acceptance/a.test.mjs', '')
    },
    'unit-tester': ({ cwd }) => {
      assert.ok(existsSync(join(cwd, 'src/a.mjs')), 'it sees the code')
      write(cwd, 'tests/unit/a.test.mjs', testFile('a', right('a')))
    },
    'acceptance-tester': ({ cwd }) => {
      assert.ok(!existsSync(join(cwd, 'src/a.mjs')), 'it does not see the code')
      assert.match(readFileSync(join(cwd, 'docs/architecture/specs/a.md'), 'utf8'), /Sample specification/)
      write(cwd, 'tests/acceptance/a.test.mjs', testFile('a', right('a')))
    },
  }, calls)
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(r.outcome, 'complete', r.detail)
  assert.deepEqual(r.testFiles, { 'unit-tester': 1, 'acceptance-tester': 1 })
  const all = await files(s.repo, r.branch)
  assert.deepEqual(all.filter((path) => path.startsWith('tests/')), ['tests/acceptance/a.test.mjs', 'tests/unit/a.test.mjs'])
  assert.match(calls.find((c) => c.role === 'developer')!.prompt, /Other agents write tests in tests\/unit\/\*\*, tests\/acceptance\/\*\*/)
  assert.doesNotMatch(calls.find((c) => c.role === 'developer')!.prompt, /with tests\./)
}))

test('a developer who searches the whole machine finds no hidden test, and learns only what was observed', () => product(async (s) => {
  testers(s, 'acceptance-tester')
  const found: string[] = []
  const prompts: string[] = []
  const search = async ({ cwd, hide }: Call) => {
    const places = [s.repo, dirname(s.runs), join(homedir(), '.codex/worktrees'), '/tmp', '/var/tmp', cwd]
    // Git compresses what it stores, so ask it for every object too.
    const script = `grep -rls ${marker} "$@"; for o in $(git cat-file --batch-all-objects --batch-check='%(objectname)'); do git cat-file -p $o | grep -q ${marker} && echo $o; done; true`
    found.push(await isolated(cwd, ['sh', '-c', script, 'sh', ...places], true, hide))
  }
  const worker = team({
    'acceptance-tester': ({ cwd }) => write(cwd, 'tests/acceptance/a.test.mjs', testFile('a', right('a'), 'criterion 2: gives the agreed number')),
    'after developer': async (call, n) => {
      prompts.push(call.prompt)
      // Wrong at first, so that the hidden test has run and failed before the second search.
      if (n === 1) {
        write(call.cwd, 'src/a.mjs', 'export const a = () => 7\n')
        write(call.cwd, 'test/a.test.mjs', '')
      }
      await search(call)
    },
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.deepEqual(found, ['', ''])
  assert.match(prompts[1], /Hidden tests of acceptance-tester fail/)
  assert.match(prompts[1], /criterion 2: gives the agreed number/)
  assert.match(prompts[1], /7 !== 101/)
  for (const line of testFile('a', right('a'), 'criterion 2: gives the agreed number').split('\n').filter((l) => /\w/.test(l)))
    assert.ok(!prompts[1].includes(line.trim()), line)
  // The sealed text is where only the controller looks.
  const sealed = events(s, r.run).find((e) => e.type === 'tests.sealed')
  assert.ok(sealed?.type === 'tests.sealed' && readFileSync(join(s.runs, r.run, 'sealed', Object.values(sealed.files)[0]), 'utf8').includes(marker))
}))

test('an author of hidden tests cannot read the code of the developers', () => product(async (s) => {
  testers(s, 'acceptance-tester')
  let ready = () => {}
  const built = new Promise<void>((done) => (ready = done))
  let seen = 'nothing ran'
  const worker = team({
    'after developer': async ({ cwd }) => {
      write(cwd, 'src/a.mjs', '// ' + marker + '\nexport const a = () => 101\n')
      ready()
      await new Promise((done) => setTimeout(done, 500))
    },
    'acceptance-tester': async ({ cwd, hide }) => {
      await built
      seen = await isolated(cwd, ['sh', '-c', `grep -rls ${marker} "$@"; true`, 'sh', join(homedir(), '.codex/worktrees'), dirname(s.runs)], true, hide)
      write(cwd, 'tests/acceptance/a.test.mjs', testFile('a', 101))
    },
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(seen, '')
}))

test('a test that asserts nothing goes back to its author', () => product(async (s) => {
  testers(s, 'unit-tester', 'acceptance-tester')
  const prompts: string[] = []
  const author = (folder: string) => ({ cwd, prompt }: Call, n: number) => {
    prompts.push(prompt)
    write(cwd, folder + '/a.test.mjs', n === 1 ? "import { test } from 'node:test'\ntest('works', () => {})\n" : testFile('a', right('a')))
  }
  const r = await (await start(s, [one('a')], { worker: team({ 'unit-tester': author('tests/unit'), 'acceptance-tester': author('tests/acceptance') }) })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(prompts.filter((p) => /also pass without the feature, so they test nothing: tests\/(unit|acceptance)\/a\.test\.mjs/.test(p)).length, 2)
}))

test('an author that never writes a usable test stops its feature and no other', () => product(async (s) => {
  testers(s, 'acceptance-tester')
  const worker = team({
    'acceptance-tester': ({ cwd, prompt }) => {
      const id = prompt.match(/specs\/(\w+)\.md/)![1]
      write(cwd, 'tests/acceptance/' + (id === 'a' ? 'other' : id) + '.test.mjs', testFile(id, right(id)))
    },
  })
  const r = await (await start(s, [one('a'), one('b')], { worker })).run()
  assert.equal(r.landed, 1)
  assert.equal(r.failed, 1)
  const failed = events(s, r.run).find((e) => e.type === 'feature.failed')
  assert.match(failed?.type === 'feature.failed' ? failed.detail : '', /acceptance-tester wrote no usable tests in three rounds[\s\S]*tests\/acceptance\/other\.test\.mjs/)
}))

test('a role with nothing to test says so, and one that says nothing is asked again', () => product(async (s) => {
  testers(s, 'integration-tester')
  let calls = 0
  const r = await (await start(s, [one('a')], { worker: team({ 'integration-tester': () => (++calls === 1 ? 'Done.' : 'I looked at the code first.\n\nNo tests: it touches one part.') }) })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(calls, 2)
}))

test('a wrong hidden test goes back to its author after the developer has failed twice', () => product(async (s) => {
  testers(s, 'acceptance-tester')
  const prompts: string[] = []
  const worker = team({
    'acceptance-tester': ({ cwd, prompt }, n) => {
      prompts.push(prompt)
      if (n > 1) assert.ok(existsSync(join(cwd, 'tests/acceptance/a.test.mjs')), 'it finds its earlier tests')
      write(cwd, 'tests/acceptance/a.test.mjs', testFile('a', n === 1 ? 5 : right('a')))
    },
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /This came back/)
}))

test('a wrong test goes back to its author when the developer changes that test and not the code', () => product(async (s) => {
  // The second one has no files yet when the change to the first is taken back.
  testers(s, 'unit-tester', 'integration-tester')
  const prompts: string[] = []
  const worker = team({
    'after developer': ({ cwd }, n) => { if (n > 1) write(cwd, 'tests/unit/a.test.mjs', testFile('a', 7)) },
    // It wants to help with the test of the other role, which is not its to change.
    'integration-tester': ({ cwd }, n) => {
      if (n > 1) write(cwd, 'tests/unit/a.test.mjs', testFile('a', 8))
      return 'No tests: it touches one part.'
    },
    'unit-tester': ({ cwd, prompt }, n) => {
      prompts.push(prompt)
      write(cwd, 'tests/unit/a.test.mjs', testFile('a', n === 1 ? 5 : right('a')))
    },
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.equal(prompts.length, 2)
  assert.match(prompts[1], /This came back/)
}))

test('a run that stops after the hidden tests are written uses them again', () => product(async (s) => {
  testers(s, 'acceptance-tester')
  let written = 0
  const worker = team({ 'acceptance-tester': ({ cwd }) => { written++; write(cwd, 'tests/acceptance/a.test.mjs', testFile('a', right('a'))) } })
  const engine = await start(s, [one('a')], {
    worker, watch: (event) => { if (event.type === 'feature.queued') engine.halt(Error('stop')) },
  })
  await engine.run().catch(() => {})
  const { run } = engine.state
  const r = await Engine.resume(s.config, s.settings, run, s.runs, [], { worker, approve: yes, backoffMs: 1 }).run()
  assert.equal(r.outcome, 'complete', r.detail)
  assert.equal(written, 1)
  assert.ok((await files(s.repo, r.branch)).includes('tests/acceptance/a.test.mjs'))
}))

test('several features land together with the hidden tests of each', () => product(async (s) => {
  testers(s, 'unit-tester', 'acceptance-tester')
  const names = ['a', 'bb', 'ccc', 'dddd']
  const author = (folder: string) => ({ cwd, prompt }: Call) => {
    const id = prompt.match(/specs\/(\w+)\.md/)![1]
    write(cwd, folder + '/' + id + '.test.mjs', testFile(id, right(id)))
  }
  const r = await (await start(s, names.map((n) => one(n)), {
    worker: team({ 'unit-tester': author('tests/unit'), 'acceptance-tester': author('tests/acceptance') }),
  })).run()
  assert.equal(r.outcome, 'complete', r.detail)
  assert.equal((await files(s.repo, r.branch)).filter((path) => path.startsWith('tests/')).length, 8)
}))

test('separate authors are the default, and a run needs to know how their tests run', () => product(async (s) => {
  const roles = (value: object) => roadmapSettings({ ...s.config, roadmap: roadmap.parse(value) }).roles
  assert.deepEqual(Object.keys(roles({})).filter((id) => id.endsWith('-tester')).sort(), ['acceptance-tester', 'integration-tester', 'unit-tester'])
  assert.deepEqual(Object.keys(roles({ testCheck: false })).sort(), ['architect', 'developer', 'reviewer'])
  assert.deepEqual(roles({ testCheck: check })['unit-tester'].check, check)
  for (const wrong of [['node', '--test'], ['{files}', 'x'], ['node', '{files}', '{files}']]) assert.throws(() => roadmap.parse({ testCheck: wrong }), /once after the command/)
  s.settings.roles = roles({})
  for (const id of Object.keys(s.settings.roles)) s.settings.routes[id] ??= s.settings.routes.reviewer
  await assert.rejects(start(s, [one('a')], { worker: but('x', async () => answer()) }), /Say how [a-z]+-tester runs the tests it writes: testCheck/)
}))

test('what a check printed loses every line of the test, however the tool dressed it up', () => {
  const source = ["test('adds', () => {", '  expect(total([1, 2])).toBe(4)', '})']
  const shown = ['FAIL adds', '  12|   expect(total([1, 2])).toBe(4)', '\x1b[31m    expect(total([1, 2])).toBe(4)\x1b[0m', 'Expected: 4', 'Received: 3'].join('\n')
  assert.equal(withoutLines(shown, source), 'FAIL adds\nExpected: 4\nReceived: 3')
  assert.equal(withoutLines('one\nect(total([1,\n[90 characters left out]\ntoBe(4)\ntwo', source), 'one\n[90 characters left out]\ntwo')
})
