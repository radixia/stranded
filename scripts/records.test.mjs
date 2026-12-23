import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'stranded records '))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const project = join(root, '.project')
  for (const folder of ['adrs', 'prds', 'issues/todo', 'issues/in-progress', 'issues/done']) {
    mkdirSync(join(project, folder), { recursive: true })
  }
  cpSync(resolve(import.meta.dirname, '../.project/templates'), join(project, 'templates'), { recursive: true })
  const script = join(root, 'scripts', 'records.mjs')
  cpSync(join(import.meta.dirname, 'records.mjs'), script)
  return (...args) => join(root, execFileSync(process.execPath, [script, ...args], {
    encoding: 'utf8', stdio: 'pipe', cwd: project,
  }).trim())
}

test('each record type gets its own sequence and lifecycle', (t) => {
  const run = fixture(t)
  for (const [kind, folder, status] of [
    ['adr', 'adrs', 'proposed'], ['prd', 'prds', 'draft'], ['issue', 'issues/todo', null],
  ]) {
    const file = run('new', kind, 'Handle API failures')
    const id = kind.toUpperCase() + '-0001'
    assert.ok(file.endsWith(join('.project', folder, id + '-handle-api-failures.md')))
    const text = readFileSync(file, 'utf8')
    assert.ok(text.includes('# ' + id + ' — Handle API failures'))
    assert.doesNotMatch(text, /{{.*}}/)
    if (status) assert.ok(text.includes('status: ' + status))
    else assert.doesNotMatch(text, /^status:/m)
  }
})

test('moving and reopening preserve the issue and the sequence spans all folders', (t) => {
  const run = fixture(t)
  let file = run('new', 'issue', 'Add health check')
  const original = readFileSync(file, 'utf8')
  for (const stage of ['in-progress', 'done', 'todo']) {
    const next = run('move', 'ISSUE-0001', stage)
    assert.equal(existsSync(file), false)
    assert.ok(next.endsWith(join(stage, 'ISSUE-0001-add-health-check.md')))
    assert.equal(readFileSync(next, 'utf8'), original)
    if (stage === 'done') assert.match(run('new', 'issue', 'Next task'), /ISSUE-0002-/)
    file = next
  }
})

test('invalid moves and ambiguous issue IDs leave files untouched', (t) => {
  const run = fixture(t)
  const file = run('new', 'issue', 'One')
  assert.throws(() => run('move', 'ISSUE-0001', '../done'))
  assert.throws(() => run('move', 'ISSUE-9999', 'done'))
  const duplicate = resolve(file, '../../done/ISSUE-0001-two.md')
  writeFileSync(duplicate, 'duplicate')
  assert.throws(() => run('move', 'ISSUE-0001', 'done'))
  assert.ok(existsSync(file))
  assert.equal(readFileSync(duplicate, 'utf8'), 'duplicate')
})
