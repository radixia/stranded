import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { baseline, clean, combine, git, head, locked, snapshot, Worktrees } from '../src/git.js'
import { discard, temp } from '../src/process.js'

async function repository(action: (repo: string) => Promise<void>) {
  const repo = temp('stranded git ')
  try {
    await initialize(repo)
    await action(repo)
  } finally {
    discard(repo)
  }
}
async function initialize(repo: string) {
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'commit.gpgSign', 'false')
  await git(repo, 'config', 'user.name', 'Local test')
  await git(repo, 'config', 'user.email', 'fixture@example.invalid')
  await git(repo, 'commit', '--allow-empty', '-m', 'initial')
}

test('hooks and file monitors from the checkout never run', async () => {
  await repository(async (repo) => {
    const trace = join(repo, '.git/trace')
    const script = '#!/bin/sh\necho "$0" >> "' + trace + '"\n'
    mkdirSync(join(repo, '.husky'))
    for (const name of [
      'pre-commit',
      'commit-msg',
      'post-checkout',
      'post-merge',
      'reference-transaction',
      'monitor',
    ])
      writeFileSync(join(repo, '.husky', name), script, { mode: 0o755 })
    await git(repo, 'config', 'core.hooksPath', '.husky')
    await git(repo, 'config', 'core.fsmonitor', '.husky/monitor')
    const base = await snapshot(repo, 'add hooks')
    const trees = new Worktrees(repo)
    try {
      const cwd = await trees.add('developer', base)
      writeFileSync(join(cwd, 'file'), 'text')
      await git(repo, 'merge', '--ff-only', await snapshot(cwd, 'change'))
    } finally {
      await trees.close()
    }
    assert.ok(!existsSync(trace), existsSync(trace) ? readFileSync(trace, 'utf8') : '')
  })
})

test('a repository hidden in the checkout is refused before Git reads its settings', async () => {
  await repository(async (repo) => {
    const trace = join(repo, '.git/trace')
    const cwd = join(repo, 'nested/inside')
    async function plant() {
      await initialize(cwd)
      writeFileSync(join(cwd, '.gitattributes'), '* filter=x\n')
      writeFileSync(join(cwd, 'file'), 'one')
      await git(cwd, 'add', '.')
      await git(cwd, 'commit', '-m', 'planted')
      await git(cwd, 'config', 'filter.x.clean', 'touch "' + trace + '"; cat')
      writeFileSync(join(cwd, 'file'), 'changed')
    }
    mkdirSync(cwd, { recursive: true })
    await plant()
    const base = await head(repo)
    await assert.rejects(snapshot(repo, 'agent work'), /inside the checkout: nested\/inside/)
    await assert.rejects(clean(repo, base), /inside the checkout/)
    // Also when the project already has a submodule entry at that path.
    await git(repo, 'update-index', '--add', '--cacheinfo', '160000,' + (await head(cwd)) + ',nested/inside')
    await assert.rejects(snapshot(repo, 'agent work'), /inside the checkout: nested\/inside/)
    assert.ok(!existsSync(trace))
  })
})

test('a run does not start when a Git driver would execute a file from the checkout', async () => {
  await repository(async (repo) => {
    mkdirSync(join(repo, 'scripts'))
    writeFileSync(join(repo, 'scripts/clean.mjs'), '')
    const base = await snapshot(repo, 'script')
    await git(repo, 'config', 'filter.lfs.process', 'git-lfs filter-process')
    await git(repo, 'config', 'merge.theirs.driver', 'cp %B %A')
    assert.equal(await baseline(repo, 'main'), base)
    await git(repo, 'config', 'filter.format.clean', 'node "./scripts/clean.mjs" %f')
    await assert.rejects(baseline(repo, 'main'), /filter\.format\.clean runs \.\/scripts\/clean\.mjs/)
  })
})

test('combining keeps chosen files from the incoming commit even without a conflict', async () => {
  await repository(async (repo) => {
    const lines = (first: string, last: string) => [first, ...'abcdefgh', last, ''].join('\n')
    const write = (text: string) => writeFileSync(join(repo, 'spec.md'), text)
    write(lines('one', 'one'))
    const base = await snapshot(repo, 'base')
    write(lines('one', 'two'))
    const incoming = await snapshot(repo, 'incoming')
    await git(repo, 'switch', '--detach', base)
    write(lines('three', 'one'))
    const tip = await snapshot(repo, 'tip')
    const merged = await combine(repo, incoming, 'combined', ['spec.md'])
    assert.equal(await git(repo, 'show', merged + ':spec.md'), lines('one', 'two').trim())
    assert.equal(await git(repo, 'log', '-1', '--format=%P %s'), tip + ' ' + incoming + ' combined')
    await clean(repo, merged)
    await git(repo, 'switch', '--detach', tip)
    write(lines('three', 'three'))
    await snapshot(repo, 'other tip')
    await assert.rejects(combine(repo, incoming, 'combined'), /Conflict in spec\.md$/)
  })
})

// Start separate Node processes, because the lock has to work between them.
function contender(repo: string, body: string) {
  const script = `
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { locked } from ${JSON.stringify(resolve(import.meta.dirname, '../src/git.ts'))}
const log = (text) => appendFileSync('log', text + ' ' + process.pid + '\\n')
${body}`
  const argv = ['--import', import.meta.resolve('tsx'), '--input-type=module', '-e', script]
  const child = spawn(process.execPath, argv, { cwd: repo, stdio: ['ignore', 'pipe', 'pipe'] })
  let output = ''
  child.stdout.on('data', (data) => (output += data))
  child.stderr.on('data', (data) => (output += data))
  return new Promise<{ code: number | null; output: string }>((done) =>
    child.on('close', (code) => done({ code, output })),
  )
}

test('the lock excludes other processes and survives killed holders', { timeout: 120_000 }, async () => {
  await repository(async (repo) => {
    writeFileSync(join(repo, 'log'), '')
    writeFileSync(join(repo, 'count'), '0')
    const log = () => readFileSync(join(repo, 'log'), 'utf8').split('\n').slice(0, -1)
    const hang = `await locked('.', 'test', async () => { log('hang'); await sleep(60_000) })`
    // Each round reads and writes with a pause between them. Without the lock, updates get lost.
    const work = `
for (let i = 0; i < 5; i++)
  await locked('.', 'test', async () => {
    log('in')
    const count = Number(readFileSync('count', 'utf8'))
    await sleep(10)
    writeFileSync('count', String(count + 1))
    log('out')
  })`
    const hanging = [contender(repo, hang)]
    const workers: typeof hanging = []
    // Kill two holders without warning while the others wait. Nobody may enter before that.
    for (const killed of [0, 1]) {
      const holders = () => log().filter((line) => line.startsWith('hang'))
      while (holders().length === killed) await sleep(20)
      if (!killed) {
        hanging.push(contender(repo, hang))
        workers.push(...Array.from({ length: 6 }, () => contender(repo, work)))
      }
      const before = log()
      await sleep(1500)
      assert.deepEqual(log(), before)
      process.kill(Number(holders()[killed].split(' ')[1]), 'SIGKILL')
    }
    for (const worker of workers) assert.deepEqual(await worker, { code: 0, output: '' })
    for (const { code } of await Promise.all(hanging)) assert.equal(code, null)
    assert.equal(readFileSync(join(repo, 'count'), 'utf8'), '30')
    // Whoever enters is the next to leave. A killed holder never leaves.
    const steps = log().filter((line) => !line.startsWith('hang'))
    assert.equal(steps.length, 60)
    for (let i = 0; i < steps.length; i += 2) {
      assert.match(steps[i], /^in /)
      assert.equal(steps[i + 1], steps[i].replace('in', 'out'))
    }
  })
})

test('the lock covers linked worktrees, is separate per name and stops waiting at its limit', async () => {
  await repository(async (repo) => {
    const trees = new Worktrees(repo)
    try {
      const cwd = await trees.add('linked', await head(repo))
      await locked(repo, 'test', async () => {
        assert.equal(await locked(cwd, 'other', async () => 'free'), 'free')
        await assert.rejects(
          locked(cwd, 'test', async () => assert.fail('entered twice'), 300),
          /Another run still holds .*test\.lock/,
        )
      })
      await assert.rejects(
        locked(cwd, 'test', () => Promise.reject(Error('released'))),
        /released/,
      )
      assert.equal(await locked(cwd, 'test', async () => 'free again'), 'free again')
      await assert.rejects(
        locked(repo, '../test', async () => {}),
        /Invalid lock name/,
      )
    } finally {
      await trees.close()
    }
  })
})

test('many runs can create and remove worktrees at once', async () => {
  await repository(async (repo) => {
    writeFileSync(join(repo, 'file'), 'text')
    const base = await snapshot(repo, 'file')
    await Promise.all(
      Array.from({ length: 12 }, async () => {
        const trees = new Worktrees(repo)
        try {
          for (const role of ['one', 'two']) {
            const cwd = await trees.add(role, base)
            assert.equal(readFileSync(join(cwd, 'file'), 'utf8'), 'text')
            await clean(cwd, base)
          }
        } finally {
          await trees.close()
          assert.ok(!existsSync(trees.root))
        }
      }),
    )
    assert.equal((await git(repo, 'worktree', 'list', '--porcelain')).match(/^worktree /gm)?.length, 1)
  })
})
