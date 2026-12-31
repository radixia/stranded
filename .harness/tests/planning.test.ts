// Nothing is built without approved records, unless a person says so.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { git } from '../src/git.js'
import { approvedRecords, recordMain, type Plan } from '../src/planning.js'
import { discard, temp } from '../src/process.js'
import { readRoadmap } from '../src/roadmap/model.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import type { Worker } from '../src/roadmap/engine.js'
import { Engine } from '../src/roadmap/engine.js'
import { render } from '../src/roadmap/cli.js'
import { one, product, yes } from './roadmap-setup.js'

const templates = resolve(import.meta.dirname, '../../.project/templates')
const record = (id: string, status: string, related: string[] = []) => `---\nid: ${id}\nstatus: ${status}\nrelated: [${related}]\n---\n\n# ${id}\n`
const at = (id: string) => '.project/' + id.slice(0, 3).toLowerCase() + 's/' + id + '-title.md'

async function repository(action: (repo: string, put: (files: Record<string, string>) => Promise<void>) => Promise<void>) {
  const repo = temp('stranded planning ')
  try {
    await git(repo, 'init', '-q', '-b', 'main')
    await git(repo, 'config', 'user.name', 'T')
    await git(repo, 'config', 'user.email', 't@example.invalid')
    await git(repo, 'config', 'commit.gpgSign', 'false')
    await git(repo, 'commit', '-q', '--allow-empty', '-m', 'start')
    await action(repo, async (files) => {
      for (const [name, text] of Object.entries(files)) {
        mkdirSync(dirname(join(repo, name)), { recursive: true })
        writeFileSync(join(repo, name), text)
      }
      await git(repo, 'add', '-A')
      await git(repo, 'commit', '-q', '-m', 'records')
    })
  } finally {
    discard(repo)
  }
}

test('a build needs an approved PRD and its accepted ADRs, from the commit it starts from', () => repository(async (repo, put) => {
  const check = (plan: Plan) => approvedRecords(repo, 'HEAD', plan)
  const prds = ['PRD-0001']
  await assert.rejects(check({}), /Name the approved PRD[^]*--skip-planning/)
  await assert.rejects(check({ prds }), /PRD-0001 is not in the commit/)
  await put({ [at('PRD-0001')]: record('PRD-0001', 'draft') })
  await assert.rejects(check({ prds }), /PRD-0001 is draft, not approved\n- PRD-0001 has no accepted ADR/)
  // An approval that nobody committed does not count.
  writeFileSync(join(repo, at('PRD-0001')), record('PRD-0001', 'approved'))
  await assert.rejects(check({ prds }), /PRD-0001 is draft/)
  await put({})
  await assert.rejects(check({ prds }), /no accepted ADR/)
  assert.deepEqual(await check({ prds, adrs: [] }), [at('PRD-0001')])
  // The link counts from either side.
  await put({ [at('ADR-0001')]: record('ADR-0001', 'proposed', prds) })
  await assert.rejects(check({ prds }), /ADR-0001 is proposed/)
  await assert.rejects(check({ prds, adrs: [] }), /ADR-0001 is proposed/, 'an empty list does not hide an open decision')
  await put({ [at('ADR-0001')]: record('ADR-0001', 'accepted'), [at('PRD-0001')]: record('PRD-0001', 'approved', ['ADR-0001']) })
  assert.deepEqual(await check({ prds }), [at('PRD-0001'), at('ADR-0001')])
  // A decision that was dropped is no longer open, and does not count as one either.
  await put({ [at('ADR-0001')]: record('ADR-0001', 'rejected') })
  await assert.rejects(check({ prds }), /no accepted ADR/)
  await put({ [at('ADR-0002')]: record('ADR-0002', 'proposed'), '.project/prds/README.md': 'no header' })
  await assert.rejects(check({ prds, adrs: ['ADR-0002'] }), /ADR-0002 is proposed, not accepted/)
  await put({ '.project/prds/PRD-0001-again.md': record('PRD-0001', 'approved') })
  await assert.rejects(check({ prds, adrs: [] }), /PRD-0001 has 2 files/)
  await put({ [at('ADR-0003')]: 'nothing here' })
  await assert.rejects(check({ prds, adrs: [] }), /ADR-0003-title\.md needs a header/)
}))

test('records are written from the templates, and only an explicit yes approves one', () => repository(async (repo, put) => {
  const shown: string[] = []
  const run = async (args: string[], answer = '') => {
    shown.length = 0
    await recordMain(repo, templates, args, async () => answer, (text) => shown.push(text))
    return shown.at(-1)!
  }
  const prd = await run(['new', 'prd', 'Order', 'export'])
  assert.equal(prd, '.project/prds/PRD-0001-order-export.md')
  await assert.rejects(run(['new', 'adr', 'Queue', '--for', 'PRD-0002']), /one file for PRD-0002, found 0/)
  await assert.rejects(run(['new', 'adr', 'Queue', '--for']), /stranded record/)
  const adr = await run(['new', 'adr', 'Queue', '--for', 'PRD-0001'])
  assert.match(readFileSync(join(repo, adr), 'utf8'), /^related: \[PRD-0001\]$/m)
  assert.match(await run(['new', 'adr', 'Second']), /ADR-0002-second/)
  rmSync(join(repo, '.project/adrs/ADR-0002-second.md'))

  const before = readFileSync(join(repo, prd), 'utf8')
  for (const answer of ['', 'n', 'yes please']) {
    assert.match(await run(['approve', 'PRD-0001'], answer), /stays draft/)
    assert.equal(readFileSync(join(repo, prd), 'utf8'), before)
  }
  await run(['approve', 'PRD-0001'], 'y')
  assert.ok(shown[0].includes('## Requirements'), 'the whole text was shown')
  assert.equal(readFileSync(join(repo, prd), 'utf8'), before.replace('status: draft', 'status: approved'))
  await run(['approve', 'ADR-0001'], 'y')
  assert.match(readFileSync(join(repo, adr), 'utf8'), /^status: accepted$[^]*^decision_date: "\d{4}-\d\d-\d\d"$/m)
  await assert.rejects(run(['approve', 'ADR-0001'], 'y'), /ADR-0001 is accepted/)
  await put({})
  assert.deepEqual(await approvedRecords(repo, 'HEAD', { prds: ['PRD-0001'] }), [prd, adr])

  // The file changes between showing it and the answer.
  await run(['new', 'prd', 'Late'])
  const late = join(repo, '.project/prds/PRD-0002-late.md')
  await assert.rejects(
    recordMain(repo, templates, ['approve', 'PRD-0002'], async () => (writeFileSync(late, readFileSync(late, 'utf8') + 'more'), 'y'), () => {}),
    /changed while you were reading/,
  )
  assert.match(readFileSync(late, 'utf8'), /^status: draft$/m)
}))

test('the commands refuse to build without records, and an answer from a pipe approves nothing', () => product(async ({ repo }) => {
  const harness = resolve(import.meta.dirname, '..')
  const run = (...args: string[]) => {
    try {
      return execFileSync(process.execPath, ['--import', 'tsx', 'pipeline.ts', ...args], {
        cwd: harness, env: { ...process.env, INIT_CWD: repo }, input: 'y\n', encoding: 'utf8', stdio: 'pipe',
      })
    } catch (error) {
      return (error as { stderr: string }).stderr
    }
  }
  assert.match(run('--repo', repo, 'Add a page'), /Name the approved PRD/)
  assert.match(run('--record', 'new', 'prd', 'Pages'), /PRD-0001-pages\.md/)
  assert.match(run('--record', 'approve', 'PRD-0001'), /needs a terminal/)
  await git(repo, 'add', '-A')
  await git(repo, 'commit', '-q', '-m', 'draft')
  assert.match(run('--repo', repo, '--prd', 'PRD-0001', 'Add a page'), /PRD-0001 is draft, not approved/)
}))

test('a roadmap run hands the approved records to its agents and names them in the report', () => product(async (s) => {
  const normal = simulatedWorker({ poor: 0 })
  const prompts: Record<string, string> = {}
  const worker: Worker = (...args) => ((prompts[args[0]] ??= args[3]), normal(...args))
  const records = ['.project/prds/PRD-0001-a.md', '.project/adrs/ADR-0007-b.md']
  const go = (list?: string[]) => Engine.start(s.config, s.settings, 'T', [one('a')], s.runs, { worker, approve: yes, backoffMs: 1 }, async () => list!)
  const r = await (await go(records)).run()
  assert.equal(r.landed, 1, r.detail)
  assert.match(prompts.architect, /PRD-0001-a\.md.*ADR-0007-b\.md/)
  for (const role of ['developer', 'reviewer']) {
    assert.match(prompts[role], /ADR-0007-b\.md/)
    assert.doesNotMatch(prompts[role], /PRD-0001/)
  }
  assert.match(render(r), /Approved records: PRD-0001, ADR-0007/)
  assert.match(render(await (await go([])).run()), /planning was skipped/)
  assert.ok(s.settings.protect.includes('.project/adrs/**') && s.settings.protect.includes('.project/prds/**'))
}))

test('a roadmap file names its records', () => {
  const plan = (head: string) => readRoadmap('name: T\n' + head + 'features:\n  - { id: a, title: A, requirement: x }')
  assert.deepEqual(plan('prds: [PRD-0001]\nadrs: []\n').prds, ['PRD-0001'])
  assert.throws(() => plan('prds: [ADR-0001]\n'), /PRD-0001/)
})
