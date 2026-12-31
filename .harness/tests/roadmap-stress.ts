// LANES=3 TESTERS=1 npm run stress -- [kills] [features]. Kills a run again and again and proves nothing is lost or repeated.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { git } from '../src/git.js'
import { discard, isolated, temp } from '../src/process.js'
import { readJournal } from '../src/roadmap/journal.js'
import { demoFeatures, demoRepository } from '../src/roadmap/simulate.js'
import { fold } from '../src/roadmap/state.js'
import { everyTipPassed } from './roadmap-setup.js'

const child = join(import.meta.dirname, 'roadmap-child.ts')
function controller(args: string[], killAfter?: number) {
  return new Promise<{ code: number | null; signal: string | null; output: string; errors: string }>((resolve) => {
    const p = spawn(process.execPath, ['--import', 'tsx', child, ...args], { cwd: join(import.meta.dirname, '..') })
    let output = '', errors = ''
    p.stdout.on('data', (d) => (output += d))
    p.stderr.on('data', (d) => (errors += d))
    const timer = killAfter === undefined ? undefined : setTimeout(() => p.kill('SIGKILL'), killAfter)
    p.on('close', (code, signal) => (clearTimeout(timer), resolve({ code, signal, output, errors })))
  })
}
export async function crashRun(count: number, next: (attempt: number) => { point?: number | string; ms?: number } | undefined) {
  const root = temp('stranded-crash-')
  const repo = join(root, 'product'), runs = join(root, 'runs')
  try {
    mkdirSync(repo)
    await demoRepository(repo)
    const main = await git(repo, 'rev-parse', 'main')
    let run = 'new', kills = 0
    const where: Record<string, number> = {}
    for (let attempt = 0; ; attempt++) {
      const kill = next(attempt)
      const r = await controller([repo, runs, run, String(count), String(kill?.point ?? 0)], kill?.ms)
      if (r.signal === 'SIGKILL') {
        kills++
        const at = r.output.match(/killed (.*)/)?.[1] ?? 'by the clock'
        where[at] = (where[at] ?? 0) + 1
        const started = existsSync(runs) ? readdirSync(runs).find((d) => existsSync(join(runs, d, 'journal.jsonl'))) : undefined
        if (started && readJournal(join(runs, started, 'journal.jsonl')).events.length) run = started
        else if (started) discard(join(runs, started))
        continue
      }
      assert.equal(r.code, 0, r.output + r.errors)
      run = JSON.parse(r.output.trim().split('\n').at(-1)!).run
      break
    }
    // Trust only the repository and the raw events, not the engine's own summary.
    const { events } = readJournal(join(runs, run, 'journal.jsonl'))
    const state = fold(events)
    await everyTipPassed(repo, state.branch, events)
    const trail = events.filter((e) => e.type !== 'step.started' && e.type !== 'step.finished')
    assert.equal(state.outcome, 'complete', state.detail + '\n' + JSON.stringify(trail, null, 1))
    const landed = events.flatMap((e) => (e.type === 'landing.landed' ? e.features : []))
    const wanted = demoFeatures(count).map((f) => f.id)
    assert.deepEqual([...landed].sort(), [...wanted].sort(), 'every feature lands exactly once')
    assert.equal(await git(repo, 'rev-parse', state.branch), state.tip)
    if (process.env.OPEN) assert.ok(state.peakOpen <= Number(process.env.OPEN), state.peakOpen + ' features were open')
    assert.equal(await git(repo, 'rev-parse', 'main'), main, 'main is untouched')
    assert.equal(await git(repo, 'status', '--porcelain'), '')
    assert.equal((await git(repo, 'worktree', 'list')).split('\n').length, 1, 'no worktree is left')
    assert.ok(!existsSync(join(homedir(), '.codex/worktrees/stranded-' + run)))
    const subjects = (await git(repo, 'log', '--format=%s', main + '..' + state.branch)).split('\n')
    for (const f of wanted) assert.ok(subjects.filter((s) => s.startsWith('Land ' + f + ':')).length <= 1, f)
    const final = join(root, 'final')
    await git(repo, 'worktree', 'add', '--detach', final, state.branch)
    for (const f of wanted) assert.ok(existsSync(join(final, 'src', f + '.mjs')), f)
    if (process.env.TESTERS)
      for (const f of wanted) for (const kind of ['unit', 'integration', 'acceptance']) assert.ok(existsSync(join(final, 'tests', kind, f + '.test.mjs')), kind + ' ' + f)
    await isolated(final, ['node', '--test'])
    return { kills, where, steps: state.steps, discarded: state.discardedChecks }
  } finally {
    discard(root)
  }
}

if (process.argv[1] === import.meta.filename) {
  const target = Number(process.argv[2] ?? 1000), count = Number(process.argv[3] ?? 6)
  let kills = 0, runs = 0, discarded = 0, stop = false
  const where: Record<string, number> = {}
  const begin = Date.now()
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (kills < target && !stop) {
      try {
        // Mostly named points, sometimes just a moment in time. A few kills per run, then let it finish.
        const planned = 12
        const r = await crashRun(count, (n) =>
          n >= planned ? undefined
            : n === 3 ? { point: 'between branch and journal' }
            : Math.random() < 0.7 ? { point: 1 + Math.floor(Math.random() * 60) } : { ms: 350 + Math.random() * 1500 })
        kills += r.kills
        discarded += r.discarded
        runs++
        for (const [k, v] of Object.entries(r.where)) where[k] = (where[k] ?? 0) + v
        if (runs % 10 === 0) console.log(kills, 'kills in', runs, 'runs,', Math.round((Date.now() - begin) / 1000), 's')
      } catch (error) {
        stop = true
        throw error
      }
    }
  }))
  console.log(JSON.stringify({ lanes: Number(process.env.LANES ?? 1), kills, runs, discarded, seconds: Math.round((Date.now() - begin) / 1000), where }, null, 2))
}
