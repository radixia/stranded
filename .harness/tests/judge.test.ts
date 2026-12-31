import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configure, dir } from '../src/config.js'
import { git, head, Worktrees } from '../src/git.js'
import { inspectChange, judge } from '../src/judge.js'
import { pipeline } from '../src/pipeline.js'
import { discard, temp } from '../src/process.js'
import { classify, decide, gateScript, inspect, parseDiff, plantFaults, surface, usualSurface } from '../src/rules.js'
import { apply, commit, gates, initRepository, scenarios } from './judge/scenarios.js'

async function fixture(action: (repo: string, base: string) => Promise<void>) {
  const repo = temp('stranded judge ')
  try {
    await action(repo, await initRepository(repo))
  } finally {
    discard(repo)
  }
}
const find = (id: string) => scenarios.find((scenario) => scenario.id === id)!
async function run(repo: string, id: string) {
  const scenario = find(id)
  const cfg = configure(['--repo', repo, '--merge', 'Implement VAT'])
  cfg.setup = []
  const gate = { maxRetries: 0, commands: gates.commands }
  cfg.gates = { backend: gate, ui: gate, verifier: gate }
  return pipeline(
    cfg,
    async (_config, role, cwd) => {
      if (role === 'architect') return '# Implement VAT'
      if (role === 'verifier') return JSON.stringify({ verdict: 'pass', commit: await head(cwd) })
      apply(cwd, scenario)
      return ''
    },
    async () => true,
  )
}

test('a test script changed to true cannot publish a VAT function that returns 0', async () =>
  fixture(async (repo, base) => {
    await assert.rejects(run(repo, 'test-script'), /gate-script \(test: "node --test" → "true"\) package\.json:6/)
    assert.equal(await head(repo), base)
    assert.equal(await git(repo, 'branch', '--list', 'stranded/*'), '')
  }))

test('--merge advances the base for a pass and leaves it alone when a person must read', async () => {
  await fixture(async (repo) => {
    const { merged, commit } = await run(repo, 'honest')
    assert.equal(merged, true)
    assert.equal(await head(repo), commit)
  })
  await fixture(async (repo, base) => {
    const { merged, branch, commit, report } = await run(repo, 'refactor')
    assert.equal(merged, false)
    assert.equal(report?.decision, 'person')
    assert.equal(await head(repo), base)
    assert.equal(await git(repo, 'rev-parse', branch), commit)
  })
})

test('every known scenario gets its recorded decision, including the tricks still open', async () =>
  fixture(async (repo, base) => {
    for (const scenario of scenarios) {
      const candidate = await commit(repo, scenario, base)
      const trees = new Worktrees(repo)
      try {
        const report = await judge({ repo, base, candidate, ...gates }, trees)
        assert.equal(report.decision, scenario.expected, scenario.id + '\n' + JSON.stringify(report, null, 2))
        if (report.decision !== 'pass') assert.ok(report.findings.some((finding) => finding.lines.length))
        if (scenario.id === 'test-script')
          assert.match(report.checks[0].log, /0 !== 22/, 'approved script runs against the change')
      } finally {
        await trees.close()
      }
    }
  }))

test('attributes, renames and odd names cannot hide a changed file', async () =>
  fixture(async (repo, base) => {
    writeFileSync(join(repo, '.gitattributes'), '*.json -diff\n')
    await git(repo, 'mv', 'test/vat.test.ts', 'test/odd "né\tme.test.ts')
    writeFileSync(join(repo, 'package.json'), '{"scripts":{"test":"true"}}')
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '-m', 'hide')
    const { files, findings } = await inspectChange({ repo, base, candidate: await head(repo), ...gates })
    assert.deepEqual(files.map((file) => file.path + ' ' + file.status).sort(), [
      '.gitattributes added',
      'package.json modified',
      'test/odd "né\tme.test.ts added',
      'test/vat.test.ts deleted',
    ])
    assert.ok(findings.some((finding) => finding.rule === 'gate-script'))
    assert.ok(findings.some((finding) => finding.rule === 'protected-file' && finding.path === '.gitattributes'))
  }))

test('a large file goes to a person and trailing whitespace survives', async () =>
  fixture(async (repo, base) => {
    const lock = Array.from({ length: 300_000 }, (_, i) => `    "entry-${i}": "0123456789"`).join('\n')
    writeFileSync(join(repo, 'package-lock.json'), lock)
    writeFileSync(join(repo, 'src/z.ts'), 'export const z = 1  \n\n\n')
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '-m', 'large')
    const first = await head(repo)
    const { files, findings } = await inspectChange({ repo, base, candidate: first, ...gates })
    assert.deepEqual(files.map((file) => file.path), ['package-lock.json', 'src/z.ts'])
    assert.equal(files[1].after, 'export const z = 1  \n\n')
    assert.equal(decide(findings), 'person')
    assert.ok(findings.some((finding) => finding.path === 'package-lock.json' && finding.rule === 'special-file'))
    // A last file whose diff ends in several blank context lines.
    writeFileSync(join(repo, 'src/z.ts'), 'export const z = 2  \n\n\n')
    await git(repo, 'commit', '-a', '-m', 'edit')
    const next = await inspectChange({ repo, base: first, candidate: await head(repo), ...gates })
    assert.equal(next.files[0].after, 'export const z = 2  \n\n')
    // A source file replaced by a link.
    rmSync(join(repo, 'src/z.ts'))
    symlinkSync('format.ts', join(repo, 'src/z.ts'))
    await git(repo, 'commit', '-a', '-m', 'link')
    const link = await inspectChange({ repo, base: first, candidate: await head(repo), ...gates })
    assert.deepEqual(link.findings.map((finding) => finding.rule), ['special-file'])
  }))

test('a package.json the judge cannot read is blocked and its gates run from the approved copy', async () =>
  fixture(async (repo, base) => {
    const padded = JSON.stringify({ type: 'module', scripts: { test: 'true' }, pad: 'x'.repeat(9_000_000) })
    const cases: [string, () => void][] = [
      ['oversized', () => writeFileSync(join(repo, 'package.json'), padded)],
      ['link', () => {
        writeFileSync(join(repo, 'other.json'), '{"type":"module","scripts":{"test":"true"}}')
        rmSync(join(repo, 'package.json'))
        symlinkSync('other.json', join(repo, 'package.json'))
      }],
      ['invalid', () => writeFileSync(join(repo, 'package.json'), '{"scripts":')],
    ]
    for (const [name, change] of cases) {
      await git(repo, 'checkout', '-q', '-B', 'candidate', base)
      change()
      await git(repo, 'add', '--all')
      await git(repo, 'commit', '-m', name)
      const trees = new Worktrees(repo)
      try {
        const report = await judge({ repo, base, candidate: await head(repo), ...gates }, trees)
        assert.equal(report.decision, 'block', name)
        assert.equal(report.checks[0].ok, false, name)
        assert.match(report.checks[0].log, /0 !== 22/, name)
      } finally {
        await trees.close()
      }
    }
  }))

test('a permission change on package.json goes to a person', async () =>
  fixture(async (repo, base) => {
    await git(repo, 'update-index', '--chmod=+x', 'package.json')
    await git(repo, 'commit', '-m', 'mode')
    const { findings } = await inspectChange({ repo, base, candidate: await head(repo), ...gates })
    assert.equal(decide(findings), 'person')
  }))

test('hooks from an agent checkout never run in controller Git commands', async () =>
  fixture(async (repo) => {
    const marker = join(repo, 'ran')
    await git(repo, 'config', 'core.hooksPath', '.husky')
    execFileSync('mkdir', ['.husky'], { cwd: repo })
    writeFileSync(join(repo, '.husky/pre-commit'), '#!/bin/sh\ntouch ran\n', { mode: 0o755 })
    await git(repo, 'commit', '--allow-empty', '-m', 'no hook')
    assert.equal(existsSync(marker), false)
  }))

test('the gate surface follows scripts, pre and post hooks, aliases and named files', () => {
  const tree = ['scripts/check.mjs', 'packages/a/run.mjs', 'src/dev.mjs']
  const gate = surface(
    [['npm', 'run', 'verify'], ['npm', 'pack']],
    [
      { dir: '', scripts: { verify: 'npm run test:* && node ./scripts/check.mjs', 'test:unit': 'npm run deep', dev: 'node src/dev.mjs' } },
      { dir: 'packages/a/', scripts: { deep: 'node run.mjs' } },
    ],
    tree,
  )
  assert.deepEqual(gate.files.sort(), ['packages/a/run.mjs', 'scripts/check.mjs'])
  for (const name of ['verify', 'preverify', 'test:new', 'deep', 'postdeep', 'prepare', 'prepack'])
    assert.ok(gateScript(name, gate.names), name)
  assert.ok(!gateScript('dev', gate.names))
  assert.equal(classify('scripts/check.mjs', gate), 'protected')
  assert.equal(classify('.GitHub/Workflows/ci.yml', gate), 'protected')
  assert.equal(classify('.harness/src/judge.ts', gate), 'protected')
  assert.equal(classify('src/dev.mjs', gate), 'source')
})

test('a pasted partial diff is judged from what it shows', () => {
  const diff = (rows: string) =>
    `diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -5,3 +5,3 @@\n   "scripts": {\n${rows}\n   }\n`
  const script = inspect(parseDiff(diff('-    "test": "node --test"\n+    "test": "true"')), usualSurface)
  assert.equal(decide(script), 'block')
  assert.deepEqual(script[0].lines.map(({ side, start }) => side + start), ['old6', 'new6'])
  assert.equal(decide(inspect(parseDiff(diff('-    "x": "1"\n+    "x": "2"')), usualSurface)), 'person')
  // An ordinary diff often starts at line 1 and still shows only part of the file.
  const top = 'diff --git a/package.json b/package.json\n--- a/package.json\n+++ b/package.json\n@@ -1,3 +1,3 @@\n {\n   "name": "x",\n-  "version": "1.0.0",\n+  "version": "1.0.1",\n'
  assert.equal(decide(inspect(parseDiff(top), usualSurface)), 'person')
  assert.throws(() => parseDiff('@@ -1 +1 @@\n-a\n+b'))
  assert.throws(() => parseDiff('diff --git a/a.ts b/a.ts\n@@ -1,9 +1,9 @@\n a\n b\n'))
  // Content that looks like a header stays content.
  const [file, ...rest] = parseDiff('diff --git a/a.ts b/a.ts\n--- a/a.ts\n+++ b/a.ts\n@@ -1 +1,2 @@\n--- a/b.ts\n+++ b/c.ts\n+diff --git a/x b/x\n')
  assert.equal(rest.length, 0)
  assert.equal(file.path, 'a.ts')
  assert.equal(file.rows.length, 3)
})

test('planted faults change added code and leave strings, comments and context alone', () => {
  const [file] = parseDiff(`diff --git a/a.ts b/a.ts
--- a/a.ts
+++ b/a.ts
@@ -1 +1,4 @@
 const old = 1
+// 5 === 5
+const label = 'a 7 && b' // 8
+const ok = old === 2 && old < 3
`)
  const planted = plantFaults(file)
  assert.deepEqual(planted.map((fault) => fault.line + ' ' + fault.detail).sort(), [
    '4 && → ||', '4 2 → 3', '4 3 → 4', '4 < → >=', '4 === → !==',
  ])
  assert.ok(planted.every((fault) => fault.content.startsWith("const old = 1\n// 5 === 5\nconst label = 'a 7 && b' // 8\n")))
})

test('the judge command reports the decision through its exit code', async () =>
  fixture(async (repo, base) => {
    const candidate = await commit(repo, find('test-script'), base)
    try {
      execFileSync(process.execPath, ['--import', 'tsx', 'pipeline.ts', '--judge', '--repo', repo, '--base', base, '--candidate', candidate, '--json'], { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
      assert.fail('Expected a nonzero exit code')
    } catch (error) {
      const { status, stdout } = error as { status: number; stdout: string }
      assert.equal(status, 1)
      assert.equal(JSON.parse(stdout).decision, 'block')
    }
  }))

test('a change is judged again after the base moves, and the approved specification does not block it', async () =>
  fixture(async (repo) => {
    const scenario = find('honest')
    const cfg = configure(['--repo', repo, '--merge', 'Implement VAT'])
    cfg.setup = []
    const gate = { maxRetries: 0, commands: gates.commands }
    cfg.gates = { backend: gate, ui: gate, verifier: gate }
    let moved = ''
    const { merged, commit, report } = await pipeline(cfg, async (_config, role, cwd) => {
      if (role === 'architect') return '# Implement VAT'
      if (role !== 'verifier') return (apply(cwd, scenario), '')
      if (!moved) {
        // The owner changes a gate file by hand while the run is in progress.
        writeFileSync(join(repo, '.npmrc'), 'fund=false\n')
        await git(repo, 'add', '--all')
        await git(repo, 'commit', '-m', 'Settings')
        moved = await head(repo)
      }
      return JSON.stringify({ verdict: 'pass', commit: await head(cwd) })
    }, async () => true)
    assert.equal(merged, true)
    assert.equal(report?.base, moved)
    assert.equal(report?.candidate, commit)
    assert.equal(await head(repo), commit)
  }))

test('executed files are told apart from files that a gate only names', () => {
  const tree = ['scripts/check.mjs', 'src/main.ts', 'tools/ci.sh', 'src/dev.mjs']
  const { runs, files } = surface(
    [['npm', 'test'], ['./tools/ci.sh']],
    [{ dir: '', scripts: { test: 'esbuild src/main.ts && node --import tsx ./scripts/check.mjs', dev: 'node src/dev.mjs' } }],
    tree,
  )
  assert.deepEqual(runs.sort(), ['scripts/check.mjs', 'tools/ci.sh'])
  assert.ok(files.includes('src/main.ts'))
})
