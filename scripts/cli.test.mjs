import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

const root = resolve(import.meta.dirname, '..')
const read = path => readFileSync(path, 'utf8')

function project(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'stranded project '))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const cli = (...args) => execFileSync(process.execPath, [join(root, 'dist/stranded.mjs'), ...args], {
    cwd, encoding: 'utf8', stdio: 'pipe',
  }).trim()
  return { cli, cwd, harness: join(cwd, '.harness') }
}

test('help, version, invalid arguments and preview leave the target untouched', t => {
  const { cli, cwd } = project(t)
  assert.equal(cli('--version'), JSON.parse(read(join(root, 'package.json'))).version)
  assert.match(cli('init', '--help'), /stranded init/)
  assert.match(cli('init', cwd, '--dry-run'), /src\/pipeline.ts/)
  assert.throws(() => cli('init', '--force'))
  assert.throws(() => cli('init', '.', '.'))
  assert.throws(() => cli('check'), /stranded init/)
  assert.deepEqual(readdirSync(cwd), [])
})

test('init installs the same runtime with starter gates and no local state', t => {
  const { cli, harness, cwd } = project(t)
  writeFileSync(join(cwd, 'package.json'), '{}')
  cli('init', cwd)
  assert.deepEqual(readdirSync(cwd).sort(), ['.harness', 'package.json'])
  assert.equal(read(join(cwd, 'package.json')), '{}')
  // The AWS guides use every file in agentcore/, so a new one must be added to the build too.
  const aws = readdirSync(join(root, '.harness/agentcore')).map(name => 'agentcore/' + name)
  for (const name of ['src/pipeline.ts', 'src/runner.ts', 'pipeline.ts', 'package-lock.json', ...aws]) {
    assert.equal(read(join(harness, name)), read(join(root, '.harness', name)))
  }
  for (const name of ['.env', '.runs', 'tests', 'templates', 'node_modules', '.project']) {
    assert.equal(existsSync(join(harness, name)), false)
  }
  for (const name of ['tools/fs.sh', 'start-herdr.sh']) assert.ok(statSync(join(harness, name)).mode & 0o100)
  assert.match(read(join(harness, '.gitignore')), /^\.env$/m)
  const yaml = read(join(harness, 'harness.yaml'))
  assert.match(yaml, /pure_strands/)
  assert.match(yaml, /verifier:\s+maxRetries: 0/)
  assert.doesNotMatch(yaml, /test:cli|test:unit/)
  assert.throws(() => cli('check'), /npm --prefix .harness ci/)
})

test('repeating init preserves local edits and refuses symlinks', t => {
  const { cli, harness } = project(t)
  cli('init')
  writeFileSync(join(harness, 'harness.yaml'), 'edited')
  assert.throws(() => cli('init'), /left unchanged/)
  assert.equal(read(join(harness, 'harness.yaml')), 'edited')
  const other = project(t)
  symlinkSync(other.cwd, other.harness)
  assert.throws(() => other.cli('init'), /left unchanged/)
  assert.deepEqual(readdirSync(other.cwd), ['.harness'])
})
