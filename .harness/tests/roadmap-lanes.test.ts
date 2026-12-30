// Several candidates checked at once, unreliable checks, and what the report says about landing.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { git, head } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { render } from '../src/roadmap/cli.js'
import { Limit } from '../src/roadmap/checkout.js'
import { Engine, Halt, type Deps, type Worker } from '../src/roadmap/engine.js'
import { Journal, readJournal } from '../src/roadmap/journal.js'
import { demoFeatures, simulatedWorker } from '../src/roadmap/simulate.js'
import { fold, summary, type Event } from '../src/roadmap/state.js'
import { but, events, everyTipPassed, one, product, start, yes, type Setup } from './roadmap-setup.js'
import { crashRun } from './roadmap-stress.js'

type Seen = { commit: string; files: string[]; time: number }
// The landing check asks the test what to answer. So the test holds its own record of what was checked,
// and can answer differently for the same commit. `time` counts the runs on one commit.
async function judged(s: Setup, judge: (seen: Seen) => boolean | Promise<boolean>, action: (passed: Set<string>) => Promise<void>) {
  const passed = new Set<string>()
  const times = new Map<string, number>()
  const server = createServer((socket) => {
    socket.on('error', () => {})
    socket.once('data', async (data) => {
      const [commit, ...files] = String(data).trim().split(' ')
      times.set(commit, (times.get(commit) ?? 0) + 1)
      const good = await judge({ commit, files, time: times.get(commit)! })
      if (good) passed.add(commit)
      socket.end(good ? 'pass' : 'fail')
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address() as AddressInfo
  s.settings.landing = [['node', '-e', `
    const commit = require('child_process').execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
    const files = require('fs').readdirSync('src').map((f) => f.replace('.mjs', ''))
    const socket = require('net').connect(${port}, '127.0.0.1', () => socket.write([commit, ...files].join(' ')))
    let answer = ''
    socket.on('data', (d) => (answer += d)).on('close', () => process.exit(answer === 'pass' ? 0 : 1))`]]
  try {
    await action(passed)
  } finally {
    server.close()
  }
}
// Features enter the queue in the given order, all at nearly the same time.
function inOrder(s: Setup, ids: string[], worker: Worker = simulatedWorker({ poor: 0 })): Worker {
  let ready = 0
  const queued = (id: string) => readdirSync(s.runs).some((run) =>
    readFileSync(join(s.runs, run, 'journal.jsonl'), 'utf8').includes('"type":"feature.queued","feature":"' + id + '"'))
  return async (role, route, cwd, prompt, features) => {
    const answer = await worker(role, route, cwd, prompt, features)
    if (role === 'reviewer' && prompt.startsWith('Review this feature') && ready < ids.length) {
      const i = ids.indexOf(features[0])
      ready++
      const end = Date.now() + 60_000
      while (ready < ids.length || (i && !queued(ids[i - 1]))) {
        assert.ok(Date.now() < end, features[0] + ' still waits for its turn')
        await pause(10)
      }
      // Enough for the queue to act on the one before.
      if (i) await pause(150)
    }
    return answer
  }
}
const fixing = (worker: Worker): Worker => async (role, route, cwd, prompt, features) => {
  const answer = await worker(role, route, cwd, prompt, features)
  if (role === 'developer' && prompt.includes('not accepted')) writeFileSync(join(cwd, 'src/fixed.mjs'), '')
  return answer
}
const resume = (s: Setup, run: string, deps: Partial<Deps> = {}) =>
  Engine.resume(s.config, s.settings, run, s.runs, [], { worker: simulatedWorker({ poor: 0 }), approve: yes, backoffMs: 1, ...deps })
const of = <T extends Event['type']>(list: Event[], type: T) => list.filter((e) => e.type === type) as Extract<Event, { type: T }>[]
async function sound(s: Setup, branch: string, run: string, passed: Set<string>) {
  const tips = await everyTipPassed(s.repo, branch, events(s, run))
  for (const tip of tips) assert.ok(passed.has(tip), 'the check itself never passed on ' + tip)
  return tips
}
const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

test('a bad candidate in the middle takes the ones built on it with it, even if they passed', () => product((s) => {
  Object.assign(s.settings, { lanes: 3, batch: 1 })
  let third = ''
  return judged(s, async ({ commit, files }) => {
    // Without a correction, f1 fails unless f2 hides it. So the third candidate passes on top of a bad one.
    if (files.includes('f2') && files.includes('f1') && !files.includes('fixed')) return (third ||= commit), true
    if (files.includes('f1') && !files.includes('fixed')) return false
    if (files.includes('f0') && !files.includes('f1') && !files.includes('f2')) await pause(1500)
    return true
  }, async (passed) => {
    const reviewed: string[] = []
    const worker = fixing(inOrder(s, ['f0', 'f1', 'f2']))
    const engine = await start(s, ['f0', 'f1', 'f2'].map((id) => one(id)), { worker: async (role, route, cwd, ...rest) => {
      if (role === 'reviewer') reviewed.push(await head(cwd))
      return worker(role, route, cwd, ...rest)
    } })
    const r = await engine.run()
    assert.equal(r.landed, 3, r.detail)
    assert.ok(third && passed.has(third), 'the third candidate passed its own check')
    const tips = await sound(s, r.branch, r.run, passed)
    assert.ok(!tips.includes(third))
    assert.ok(!(await git(s.repo, 'rev-list', r.branch)).includes(third), 'nor is it anywhere in the history')
    const log = events(s, r.run)
    assert.deepEqual(of(log, 'landing.discarded').map((e) => [e.candidate, e.features, e.checked, e.reviewed]), [[third, ['f2'], true, false]])
    assert.ok(!reviewed.includes(third), 'no review was paid for it')
    assert.deepEqual(of(log, 'landing.returned').map((e) => e.feature), ['f1'])
    assert.equal(r.discardedChecks, 1)
  })
}))

test('two features that merge cleanly and break together do not both land from two lanes', () => product((s) => {
  Object.assign(s.settings, { lanes: 2, batch: 1 })
  return judged(s, ({ files }) => !(files.includes('a') && files.includes('b')) || files.includes('fixed'), async (passed) => {
    const r = await (await start(s, [one('a'), one('b')], { worker: fixing(inOrder(s, ['a', 'b'])) })).run()
    assert.equal(r.landed, 2, r.detail)
    const log = events(s, r.run)
    const [first, second] = of(log, 'landing.landed')
    assert.deepEqual([first.features, second.features, r.returns], [['a'], ['b'], 1])
    // The one sent back starts from the tip that holds the other.
    assert.equal(of(log, 'landing.returned')[0].onto, first.candidate)
    assert.equal(await git(s.repo, 'merge-base', of(log, 'work.recorded').at(-1)!.revision, first.candidate), first.candidate)
    await sound(s, r.branch, r.run, passed)
  })
}))

test('lanes check at once, but no more than the setting allows, and land in order', () => product((s) => {
  Object.assign(s.settings, { lanes: 3, batch: 2 })
  let now = 0, most = 0
  return judged(s, async ({ files }) => {
    if (files.length <= 2) return true
    most = Math.max(most, ++now)
    // The first checks wait for each other, however slow the machine is. A fourth would have time to start.
    for (const end = Date.now() + 30_000; most < 3 && Date.now() < end; ) await pause(20)
    await pause(600)
    now--
    return true
  }, async (passed) => {
    const ids = Array.from({ length: 10 }, (_, i) => 'f' + i)
    const r = await (await start(s, ids.map((id) => one(id)), { worker: inOrder(s, ids) })).run()
    assert.equal(r.landed, 10, r.detail)
    assert.equal(most, 3)
    assert.deepEqual(of(events(s, r.run), 'landing.landed').flatMap((e) => e.features), ids)
    await sound(s, r.branch, r.run, passed)
  })
}))

test('a mix of failing, conflicting and dependent features lands from three lanes', { timeout: 300_000 }, () => product(async (s) => {
  Object.assign(s.settings, { lanes: 3, batch: 3, agents: 10, attempts: 12 })
  const normal = simulatedWorker()
  let n = 0
  const r = await (await start(s, demoFeatures(20), { worker: async (role, ...rest) =>
    role === 'reviewer' && ++n % 7 === 0 ? { output: 'no' } : normal(role, ...rest) })).run()
  assert.equal(r.landed, 20, JSON.stringify([r.outcome, r.failed, r.blocked, r.detail]))
  await everyTipPassed(s.repo, r.branch, events(s, r.run))
}))

test('with --merge and lanes, main moves only to a commit that passed, also if it moved meanwhile', () => product((s) => {
  Object.assign(s.settings, { lanes: 3, batch: 1 })
  s.config.merge = true
  return judged(s, () => true, async (passed) => {
    const ids = ['f0', 'f1', 'f2']
    let moved = false
    const r = await (await start(s, ids.map((id) => one(id)), { worker: but('architect', async (role, route, cwd, prompt, features, normal) => {
      if (!moved) {
        moved = true
        writeFileSync(join(s.repo, 'other.txt'), 'by hand\n')
        await git(s.repo, 'add', '.')
        await git(s.repo, 'commit', '-m', 'By hand')
      }
      return normal(role, route, cwd, prompt, features)
    }) })).run()
    assert.equal(r.outcome, 'complete', r.detail)
    assert.equal(await head(s.repo), r.tip)
    const tips = await sound(s, r.branch, r.run, passed)
    assert.equal(tips.length, 4)
  })
}))

test('the limit stops speculative reviews, keeps the one being paid for and continues later', () => product((s) => {
  // Nine calls build three features. The tenth is the review of the first candidate.
  Object.assign(s.settings, { lanes: 3, batch: 1, budgetUsd: 10 })
  let queued = 0
  return judged(s, async ({ files }) => {
    // Nothing lands before all three are built and paid for.
    while (files.length > 2 && queued < 3) await pause(20)
    return true
  }, async (passed) => {
    const engine = await start(s, ['f0', 'f1', 'f2'].map((id) => one(id)), { watch: (e) => { if (e.type === 'feature.queued') queued++ } })
    const first = await engine.run()
    assert.deepEqual([first.outcome, first.landed, first.spentUsd], ['paused', 1, 10], first.detail)
    assert.match(first.detail!, /spending limit/)
    await sound(s, first.branch, first.run, passed)
    s.settings.budgetUsd = 100
    const r = await resume(s, first.run).run()
    assert.deepEqual([r.landed, r.spentUsd], [3, 12])
    await sound(s, r.branch, r.run, passed)
  })
}))

test('a review that was discarded still counts as spent', () => product((s) => {
  Object.assign(s.settings, { lanes: 2, batch: 1 })
  return judged(s, () => true, async (passed) => {
    let combined = 0
    let both!: () => void
    const second = new Promise<void>((r) => (both = r))
    const worker = inOrder(s, ['a', 'b'])
    const r = await (await start(s, [one('a'), one('b')], { worker: async (role, route, cwd, prompt, features) => {
      if (prompt.startsWith('Review this combined')) {
        // The first candidate is refused only once the review of the second one has begun.
        if (++combined === 2) both()
        await second
        if (combined === 2 && features[0] === 'a') return { output: 'No', usage: { inputTokens: 1, outputTokens: 1, costUsd: 1 } }
      }
      return worker(role, route, cwd, prompt, features)
    } })).run()
    assert.equal(r.landed, 2, r.detail)
    assert.deepEqual([r.discardedReviews, r.discardedChecks, r.returns], [1, 1, 1])
    const log = events(s, r.run)
    const paid = of(log, 'step.finished').reduce((sum, e) => sum + e.cost!, 0)
    assert.equal(r.spentUsd, paid)
    assert.equal(r.costPerLandedUsd, paid / 2)
    await sound(s, r.branch, r.run, passed)
  })
}))

test('a stop during paid reviews still lands what they accept, in order', () => product((s) => {
  Object.assign(s.settings, { lanes: 2, batch: 1 })
  return judged(s, () => true, async (passed) => {
    let combined = 0
    const worker = inOrder(s, ['a', 'b'])
    const engine: Engine = await start(s, [one('a'), one('b')], { worker: async (role, route, cwd, prompt, features) => {
      if (prompt.startsWith('Review this combined')) {
        if (++combined === 2) engine.halt(new Halt('Stopped by the user'))
        // The second review ends first.
        while (!engine['halted']) await pause(10)
        await pause(features[0] === 'a' ? 500 : 0)
      }
      return worker(role, route, cwd, prompt, features)
    } })
    const r = await engine.run()
    assert.deepEqual([r.outcome, r.landed], ['paused', 2])
    assert.deepEqual(of(events(s, r.run), 'landing.landed').flatMap((e) => e.features), ['a', 'b'])
    await sound(s, r.branch, r.run, passed)
  })
}))

test('a stop in the middle of the landing checks lands nothing', () => product((s) => {
  Object.assign(s.settings, { lanes: 2, batch: 1 })
  let engine: Engine
  return judged(s, ({ files }) => {
    if (files.length > 2) engine.halt(new Halt('Stopped by the user'))
    return true
  }, async (passed) => {
    engine = await start(s, [one('a'), one('b')])
    const first = await engine.run()
    assert.deepEqual([first.outcome, first.landed], ['paused', 0])
    assert.equal(await git(s.repo, 'rev-parse', first.branch), s.main)
    engine = { halt: () => {} } as unknown as Engine
    const r = await resume(s, first.run).run()
    assert.equal(r.landed, 2)
    await sound(s, r.branch, r.run, passed)
  })
}))

test('three lanes killed around every landing step lose nothing and land nothing twice', { timeout: 240_000 }, async () => {
  const points = [
    'after landing.checked', 'before landing.prepared', 'after landing.prepared', 'between branch and journal', 'after landing.landed',
    'before landing.returned', 'after landing.split', 'after landing.discarded',
  ]
  const before = { ...process.env }
  Object.assign(process.env, { LANES: '3', BATCH: '1' })
  try {
    // crashRun compares Git's own log of the branch with the recorded checks.
    const r = await crashRun(6, (n) => (n < points.length ? { point: points[n] } : undefined))
    for (const point of points.slice(0, 5)) assert.ok(r.where[point], point + ' was never reached')
  } finally {
    process.env = before
  }
})

for (const batch of [1, 4])
  test('a check that fails once and then passes on the same commit is reported and blames nobody, batch of ' + batch, () => product((s) => {
    Object.assign(s.settings, { batch })
    let failed = ''
    return judged(s, async ({ commit, files, time }) => {
      // The first one lands alone, slowly, so that the others are all ready when it is done.
      if (files.length === 3) await pause(1000)
      if (files.length > 3 && !failed) failed = commit
      return commit !== failed || time > 1
    }, async (passed) => {
      const told: string[] = []
      const ids = ['f0', 'f1', 'f2', 'f3']
      const worker = inOrder(s, ids)
      const r = await (await start(s, ids.map((id) => one(id)), { worker: (role, route, cwd, prompt, features) => {
        if (prompt.includes('failed once on this commit')) told.push(prompt)
        return worker(role, route, cwd, prompt, features)
      } })).run()
      assert.deepEqual([r.landed, r.returns, r.splits], [4, 0, 0], r.detail)
      assert.ok(r.features.every((f) => f.attempts === 0))
      const tips = await sound(s, r.branch, r.run, passed)
      assert.ok(tips.includes(failed), 'the commit that failed once is the one that landed')
      assert.deepEqual(Object.values(r.flakyChecks), [1])
      assert.equal(of(events(s, r.run), 'check.flaky')[0].features.length, batch === 1 ? 1 : 3)
      assert.equal(told.length, 1, 'the reviewer hears about it')
      assert.match(render(r), /Unreliable checks.*\n +1 × node -e/)
    })
  }))

test('a good feature whose own check is unreliable stays in the queue while the bad one goes back', () => product((s) => {
  s.settings.batch = 3
  return judged(s, async ({ files, time }) => {
    if (files.length === 3) await pause(1000)
    if (files.includes('bad') && !files.includes('fixed')) return false
    // On its own, f0 fails the first time.
    return !(files.includes('f0') && !files.includes('f2') && !files.includes('bad')) || time > 1
  }, async (passed) => {
    const ids = ['f1', 'f0', 'f2', 'bad']
    const worker = fixing(inOrder(s, ids))
    const r = await (await start(s, ids.map((id) => one(id)), { worker })).run()
    assert.equal(r.landed, 4, r.detail)
    const log = events(s, r.run)
    assert.deepEqual(of(log, 'check.flaky').map((e) => e.features), [['f0']])
    assert.deepEqual([...new Set(of(log, 'landing.returned').map((e) => e.feature))], ['bad'])
    await sound(s, r.branch, r.run, passed)
  })
}))

test('a journal without a version opens, and one from a newer version is refused', () => {
  const root = temp()
  const at = Date.now()
  const write = (name: string, v?: unknown) => {
    const file = join(root, name, 'journal.jsonl')
    mkdirSync(join(root, name))
    writeFileSync(file, JSON.stringify({ seq: 1, at, type: 'run.started', v, run: 'r', name: 'n', base: 'b', branch: 'x', merge: false, features: [one('a')] }) + '\n')
    return file
  }
  try {
    const old = Journal.open(write('old'))
    old.journal.close()
    const s = summary(fold(old.events))
    assert.deepEqual([s.total, s.idleForDependenciesMs, s.costPerLandedUsd], [1, null, null])
    Journal.open(write('current', 1)).journal.close()
    for (const v of [2, 'x']) {
      const file = write('new' + v, v)
      assert.throws(() => Journal.open(file), /newer Stranded, in journal format .*reads up to 1/)
      // The refusal releases the lock, and leaves the file as it was.
      assert.throws(() => readJournal(file), /newer Stranded/)
      assert.throws(() => Journal.open(file), /newer Stranded/)
    }
  } finally {
    discard(root)
  }
})

test('the report shows queue time, idle agents, the longest chain and the cost per feature', () => {
  let seq = 0
  const at = (time: number, event: Event) => ({ seq: ++seq, at: time, ...event })
  const ready = (time: number, feature: string) => [
    at(time, { type: 'spec.proposed', feature, text: 't', sha: 's' }), at(time, { type: 'spec.decided', feature, sha: 's', approved: true }),
  ]
  const queued = (time: number, feature: string) => at(time, { type: 'feature.queued', feature, revision: 'r', base: 'b', route: 'x' })
  const list = [
    at(0, { type: 'run.started', v: 1, run: 'r', name: 'n', base: 'b', branch: 'x', merge: false, agents: 3, features: [one('c', ['b']), one('a'), one('b', ['a']), one('d')] }),
    ...['a', 'b', 'c', 'd'].flatMap((f) => ready(0, f)),
    at(0, { type: 'step.started', step: 1, role: 'developer', route: 'x', features: ['a'] }),
    at(1000, { type: 'step.finished', step: 1, ms: 1000, cost: 3 }),
    queued(1000, 'a'),
    at(4000, { type: 'landing.returned', feature: 'a', onto: 'b', kind: 'conflict', detail: '' }),
    queued(5000, 'a'),
    // A stop of 10 seconds is nobody's waiting time.
    at(15_000, { type: 'run.resumed', cut: 0, agents: 3 }),
    at(16_000, { type: 'landing.landed', candidate: 'k1', onto: 'b', features: ['a'] }),
    queued(16_000, 'd'),
    at(20_000, { type: 'landing.landed', candidate: 'k2', onto: 'k1', features: ['d'] }),
  ]
  const s = summary(fold(list))
  assert.deepEqual(s.longestChain, ['a', 'b', 'c'])
  // a waited 3 s and 1 s, d 4 s. The run took 10 s, and the queue was empty for 2 s.
  assert.deepEqual(s.queue, { medianMs: 4000, p90Ms: 4000, maxMs: 4000, share: 0.8 })
  // b and c waited for others all the time. After a landed, only c did.
  assert.equal(s.idleForDependenciesMs, 6000 * 2 + 4000)
  assert.equal(s.costPerLandedUsd, 1.5)
  assert.match(render(s), /Longest chain of dependencies: 3 of 4 features.*a → b → c/)
  assert.match(render(s), /Cost per landed feature \$1\.50/)
  const unknown = summary(fold([
    ...list, at(20_000, { type: 'step.started', step: 2, role: 'developer', route: 'x', features: ['b'] }), at(20_000, { type: 'step.finished', step: 2, ms: 0 }),
  ]))
  assert.equal(unknown.costPerLandedUsd, null)
  assert.match(render(unknown), /Cost per landed feature unknown/)
})

// Many features start at once, and each needs its setup first.
test('checks of finished work go before the setup of features that have not started', () => product(async (s) => {
  const ids = Array.from({ length: 12 }, (_, i) => 'f' + i)
  s.settings.checks = 1
  s.config.setup = [['node', '-e', 'setTimeout(() => {}, 100)']]
  let begun = 0
  let before = -1
  const normal = simulatedWorker({ poor: 0 })
  const engine = await start(s, ids.map((id) => one(id)), {
    worker: async (role, ...rest) => {
      if (role === 'developer') begun++
      return normal(role, ...rest)
    },
    watch: (event) => void (event.type === 'feature.queued' && before < 0 && (before = begun)),
  })
  const r = await engine.run()
  assert.equal(r.landed, 12, r.detail)
  assert.ok(before <= 4, before + ' features had started before the first one was ready to land')
}))

test('a limit serves the lowest rank first, and equal ranks in turn', async () => {
  const limit = new Limit(1)
  const order: string[] = []
  const job = (name: string, rank?: number) => limit.run(async () => void order.push(name), rank)
  await Promise.all([job('running'), job('c1', 2), job('b1'), job('a1', 0), job('c2', 2), job('a2', 0), job('b2')])
  assert.deepEqual(order, ['running', 'a1', 'a2', 'b1', 'b2', 'c1', 'c2'])
})
