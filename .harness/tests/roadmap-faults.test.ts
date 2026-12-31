// Spending, interrupts, outages, damaged files and several runs at once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { StepError, discard, temp } from '../src/process.js'
import { git } from '../src/git.js'
import { render, roadmapMain } from '../src/roadmap/cli.js'
import { Engine, Halt, type Deps } from '../src/roadmap/engine.js'
import { Journal, readJournal } from '../src/roadmap/journal.js'
import { demoFeatures, simulatedWorker } from '../src/roadmap/simulate.js'
import { fold } from '../src/roadmap/state.js'
import { but, events, one, product, start, yes, type Setup } from './roadmap-setup.js'

const resume = (s: Setup, run: string, retry: string[], deps: Partial<Deps> = {}) =>
  Engine.resume(s.config, s.settings, run, s.runs, retry, { worker: simulatedWorker({ poor: 0 }), approve: yes, backoffMs: 1, ...deps })
test('the limit works when no route has a price', () => product(async (s) => {
  s.settings.budgetUsd = 0.01
  for (const list of Object.values(s.settings.routes)) for (const r of list) delete r.cost
  await assert.rejects(start(s, [one('a')]), /spending limit needs an estimated cost/)
}))
test('steps cut off by a crash count towards the limit', () => product(async (s) => {
  s.settings.budgetUsd = 100
  const first = await start(s, [one('a')], { worker: but('architect', async () => new Promise(() => {})) })
  void first.run()
  while (!events(s, first.state.run).some((e) => e.type === 'step.started')) await new Promise((r) => setTimeout(r, 20))
  // As after a crash: the call never got an answer, and another process takes over the journal.
  ;(first as unknown as { journal: Journal }).journal.close()
  const again = resume(s, first.state.run, [])
  assert.equal(again.state.spent, 1)
  await again.run()
}))
test('a halt ends the run while a question is open', { timeout: 30_000 }, () => product(async (s) => {
  const engine: Engine = await start(s, [one('a')], { approve: () => {
    setTimeout(() => engine.halt(new Halt('Stopped by the user')), 50)
    return new Promise(() => {})
  } })
  assert.deepEqual([(await engine.run()).outcome, events(s, engine.state.run).some((e) => e.type === 'spec.decided')], ['paused', false])
}))
test('Ctrl+C does not fail features', { timeout: 60_000 }, () => product(async (s) => {
  const file = join(import.meta.dirname, 'roadmap-interrupt.ts')
  const p = spawn(process.execPath, ['--import', 'tsx', file, s.repo, s.runs], { cwd: join(import.meta.dirname, '..'), detached: true })
  let out = ''; p.stdout.on('data', (d) => { out += d; if (String(d).includes('SETUP')) setTimeout(() => process.kill(-p.pid!, 'SIGINT'), 700) }); p.stderr.on('data', (d) => (out += d))
  await new Promise((r) => p.on('close', r))
  const st = fold(readJournal(join(s.runs, readdirSync(s.runs)[0], 'journal.jsonl')).events)
  assert.equal(st.features.get('a')!.status, 'approved', st.features.get('a')!.detail + '\n' + out.slice(-300))
}))
test('a temporary setup failure is not a failed feature', () => product(async (s) => {
  const flag = join(s.repo, '..', 'down')
  s.config.setup = [['sh', '-c', 'test ! -e "' + flag + '"']]
  const r = await (await start(s, [one('a'), one('b')], { watch: (e) => { if (e.type === 'base.checked') writeFileSync(flag, '') } })).run()
  assert.equal(r.failed, 0, JSON.stringify([r.outcome, r.failed]))
}))

test('only one of several processes opens a journal', { timeout: 60_000 }, async () => {
  const root = temp()
  try {
    let bad = 0
    for (let round = 0; round < 3; round++) {
      const file = join(root, 'r' + round, 'journal.jsonl'); mkdirSync(join(root, 'r' + round))
      const code = "import('" + join(import.meta.dirname, '../src/roadmap/journal.ts') + "').then(({Journal})=>{while(Date.now()<" + (Date.now() + 2000) + ");try{Journal.open('" + file + "');gc();console.log('OPEN')}catch(e){console.log('no')};process.stdin.resume()})"
      // All of them stay alive until the last one has answered, however slow the machine is.
      const all = [1, 2, 3].map(() => spawn(process.execPath, ['--expose-gc', '--import', 'tsx', '-e', code], { cwd: join(import.meta.dirname, '..') }))
      const outs = await Promise.all(all.map((p) => new Promise<string>((r) => { let o = ''; p.stdout.on('data', (d) => { o += d; r(o) }); p.stderr.on('data', (d) => (o += d)); p.on('close', () => r(o)) })))
      for (const p of all) p.kill()
      if (outs.filter((o) => o.includes('OPEN')).length !== 1) { bad++; console.log('# G1', JSON.stringify(outs)) }
    }
    assert.equal(bad, 0, bad + ' of 3 rounds had several writers')
  } finally { discard(root) }
})
test('a failed write does not damage the journal for good', () => {
  const root = temp()
  try {
    // A file size limit cuts the second event off in the middle, as a full disk does.
    const code = `const { Journal } = await import(${JSON.stringify(join(import.meta.dirname, '../src/roadmap/journal.ts'))})
      const { journal } = Journal.open(process.argv[1])
      journal.append({ type: 'run.started', run: 'r', name: 'n', base: 'b', branch: 'x', merge: false, features: [] })
      for (const text of ['x'.repeat(100_000), 'y'])
        try { journal.append({ type: 'spec.proposed', feature: 'a', text, sha: '' }); console.log('written') } catch { console.log('refused') }`
    const out = execFileSync(
      'bash',
      ['-c', 'trap "" XFSZ; ulimit -f 40; exec "$0" "$@"', process.execPath, '--import', 'tsx', '--input-type=module', '-e', code, join(root, 'journal.jsonl')],
      { cwd: join(import.meta.dirname, '..'), encoding: 'utf8' },
    )
    assert.equal(out, 'refused\nrefused\n')
    assert.equal(readJournal(join(root, 'journal.jsonl')).events.length, 1)
  } finally { discard(root) }
})

test('two runs on one repository, 5 MB answers', { timeout: 120_000 }, () => product(async (s) => {
  const big = 'x\x1b\0'.repeat(1_700_000)
  const w = () => { let n = 0; return but('reviewer', async (role, route, cwd, prompt, f, normal) => n++ ? normal(role, route, cwd, prompt, f) : { output: big }) }
  const [a, b] = await Promise.all([start(s, demoFeatures(6), { worker: w() }), start(s, demoFeatures(6), { worker: w() })])
  const r = await Promise.all([a.run(), b.run()])
  assert.deepEqual(r.map((x) => x.landed), [6, 6], JSON.stringify(r.map((x) => x.detail)))
}))
test('a mix of failing, conflicting and dependent features ends', { timeout: 300_000 }, () => product(async (s) => {
  s.settings.agents = 8; s.settings.checks = 3; s.settings.attempts = 12
  const normal = simulatedWorker(); let n = 0
  const r = await (await start(s, demoFeatures(20), { worker: async (role, ...rest) => {
    if (++n % 11 === 0) throw Error('529'); if (role === 'reviewer' && n % 7 === 0) return { output: 'no' }
    return normal(role, ...rest) } })).run()
  assert.equal(r.landed, 20, JSON.stringify([r.outcome, r.failed, r.blocked, r.detail]))
}))
test('the report says why a feature failed', () => product(async (s) => {
  s.settings.attempts = 2
  const worker = but('developer', async () => {
    throw new StepError('Agent stopped: out of time', { usage: { inputTokens: 1, outputTokens: 1 }, kind: 'stopped' })
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.failed, 1, r.detail)
  assert.match(render(r), /failed  a  No passing result after 2 failed attempts.* Last problem: .*out of time/)
}))
test('a refused change to a protected file is kept as a patch for the owner', () => product(async (s) => {
  const worker = but('developer', async (role, route, cwd, prompt, features, normal) => {
    const answer = await normal(role, route, cwd, prompt, features)
    writeFileSync(join(cwd, '.npmrc'), prompt.includes('not accepted') ? '' : 'fund=false\n\n')
    if (prompt.includes('not accepted')) rmSync(join(cwd, '.npmrc'))
    return answer
  })
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.ok(render(r).includes(r.features[0].patch!))
  await git(s.repo, 'apply', r.features[0].patch!)
  assert.equal(readFileSync(join(s.repo, '.npmrc'), 'utf8'), 'fund=false\n\n')
}))
test('a person can change a no into a yes', () => product(async (s) => {
  const first = await (await start(s, [one('a')], { approve: async () => false })).run()
  assert.equal(first.rejected, 1)
  assert.equal((await resume(s, first.run, ['a']).run()).landed, 1)
}))
test('checkouts a killed run left behind never get in the way, and those of others stay', () => product(async (s) => {
  const lost = join(s.repo, '..', 'unplugged')
  await git(s.repo, 'worktree', 'add', '--detach', lost)
  const engine = await start(s, [one('a')])
  const root = join(homedir(), '.codex/worktrees/stranded-' + engine.state.run)
  // Registered but missing, registered and present, and one that appears while the run is active.
  const stray = (name: string) => git(s.repo, 'worktree', 'add', '--detach', join(root, name, 'product'))
  await stray('1-spec')
  rmSync(join(root, '1-spec'), { recursive: true })
  await stray('2-spec')
  rmSync(lost, { recursive: true })
  engine['deps'].watch = (e) => { if (e.type === 'spec.asked') execFileSync('git', ['-C', s.repo, 'worktree', 'add', '-q', '--detach', join(root, '3-a', 'product')]) }
  assert.equal((await engine.run()).landed, 1)
  const list = await git(s.repo, 'worktree', 'list')
  assert.ok(!list.includes(root) && list.includes('unplugged'), list)
  assert.ok(!existsSync(root))
  await git(s.repo, 'worktree', 'prune')
}))
test('no real run starts or continues without a spending limit', async () => {
  const never = () => async () => assert.fail('no agent may start')
  for (const command of ['run', 'resume'])
    await assert.rejects(roadmapMain([command, 'roadmap.yaml'], never), /Set a spending limit first/)
})
const paid = (costUsd: number) => ({ inputTokens: 1, outputTokens: 1, costUsd })
test('the limit holds with many calls in flight after calls that cost far less than estimated', { timeout: 60_000 }, () => product(async (s) => {
  s.settings.budgetUsd = 20
  s.settings.agents = 200
  let calls = 0, open = 0, most = 0
  const worker = but('architect', async (role, route, cwd, prompt, features, normal) => {
    most = Math.max(most, ++open)
    // The first call costs $0.02 instead of $1. The others cost what was estimated.
    const costUsd = ++calls === 1 ? 0.02 : 1
    if (calls > 1) await new Promise((r) => setTimeout(r, 1500))
    open--
    return { ...(await normal(role, route, cwd, prompt, features)), usage: paid(costUsd) }
  })
  const features = Array.from({ length: 60 }, (_, i) => one('f' + i))
  const r = await (await start(s, features, { worker, approve: () => new Promise((r) => setTimeout(r, 4000, undefined)) })).run()
  assert.equal(r.outcome, 'paused')
  assert.ok(most <= 20, most + ' steps of $1 at once under a limit of $20')
  assert.ok(r.spentUsd <= 20, 'spent $' + r.spentUsd)
}))
test('steps wait for the reservations of others instead of stopping a run that has money left', () => product(async (s) => {
  // Two calls at a time fit. Each really costs a twentieth of its estimate.
  s.settings.budgetUsd = 2.5
  const normal = simulatedWorker({ poor: 0, ms: 50 })
  const worker: Deps['worker'] = async (...args) => ({ ...(await normal(...args)), usage: paid(0.05) })
  const r = await (await start(s, [one('a'), one('b'), one('c')], { worker })).run()
  assert.equal(r.landed, 3, r.detail)
}))
test('a failed call is booked at the cost it reports, and later reservations rise with it', () => product(async (s) => {
  s.settings.budgetUsd = 100
  s.settings.agents = 1
  let calls = 0
  const first = await start(s, [one('a')], { worker: but('architect', async () => {
    if (++calls === 1) throw Object.assign(new StepError('529 overloaded'), { usage: paid(7) })
    return new Promise(() => {})
  }) })
  void first.run()
  while (calls < 2) await new Promise((r) => setTimeout(r, 20))
  assert.equal(first.state.spent, 7)
  ;(first as unknown as { journal: Journal }).journal.close()
  // The second call was cut off. It is expected to cost as much as the most expensive one so far.
  const again = resume(s, first.state.run, [])
  assert.equal(again.state.spent, 14)
  await again.run()
}))
test('a step that could cost as much as the most expensive one does not start above the limit', () => product(async (s) => {
  s.settings.budgetUsd = 13
  let calls = 0
  const r = await (await start(s, [one('a')], { worker: but('architect', async () => {
    calls++
    throw Object.assign(new StepError('529 overloaded'), { usage: paid(7) })
  }) })).run()
  assert.deepEqual([r.outcome, calls, r.spentUsd], ['paused', 1, 7])
}))

// Runs architect calls only, with the given price for each, and counts what overlaps.
async function spending(s: Setup, count: number, cost: (call: number) => number) {
  const running = new Set<number>()
  let calls = 0, most = 0, dear = 0, seen = false
  const worker = but('architect', async (role, route, cwd, prompt, features, normal) => {
    const call = ++calls
    running.add(call)
    most = Math.max(most, running.size)
    // Calls that turn out dearer than anything before, and that started before anyone could know.
    if (cost(call) > cost(1) && !seen) dear++
    await new Promise((r) => setTimeout(r, 150 + (call % 7) * 20))
    running.delete(call)
    if (cost(call) > cost(1)) seen = true
    return { ...(await normal(role, route, cwd, prompt, features)), usage: paid(cost(call)) }
  })
  const features = Array.from({ length: count }, (_, i) => one('f' + i))
  const r = await (await start(s, features, { worker, approve: () => new Promise((r) => setTimeout(r, 20_000, undefined)) })).run()
  return { r, calls, most, dear }
}
test('an estimate that is three times too low does not multiply the limit', { timeout: 60_000 }, () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 20, agents: 200 })
  const { r, calls } = await spending(s, 40, () => 3)
  assert.equal(r.outcome, 'paused')
  // Two calls start on the estimate of $1. The first to end shows $3, and from then on every call reserves
  // that. So 6 calls fit under $20, and never a seventh.
  assert.equal(calls, 6)
  assert.equal(r.spentUsd, 18)
}))
test('when prices rise late, only calls already in flight can cross the limit', { timeout: 60_000 }, () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 60, agents: 200 })
  const { r, dear } = await spending(s, 80, (call) => (call <= 30 ? 1 : 4))
  assert.equal(r.outcome, 'paused')
  assert.ok(dear > 0 && dear <= 30)
  assert.ok(r.spentUsd <= 60 + dear * 3, 'spent $' + r.spentUsd + ' with ' + dear + ' calls in flight at the rise')
}))
test('a limit does not hold back hundreds of agents for long', { timeout: 60_000 }, () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 10_000, agents: 200 })
  const count = 200
  const rounds: number[] = []
  let waiting: (() => void)[] = []
  let done = 0
  // Hold every call until as many run together as the slow start allows. If it allowed fewer, this would
  // never go on, whatever the speed of the machine.
  const worker = but('architect', async (role, route, cwd, prompt, features, normal) => {
    await new Promise<void>((go) => {
      waiting.push(go)
      if (waiting.length < Math.min(2 + 4 * done, count - done)) return
      rounds.push(waiting.length)
      for (const next of waiting.splice(0)) next()
    })
    const answer = await normal(role, route, cwd, prompt, features)
    done++
    return { ...answer, usage: paid(1) }
  })
  const features = Array.from({ length: count }, (_, i) => one('f' + i))
  const approve = async () => { while (done < count) await new Promise((r) => setTimeout(r, 50)); return undefined }
  await (await start(s, features, { worker, approve })).run()
  assert.equal(done, count)
  assert.equal(rounds[0], 2)
  assert.ok(Math.max(...rounds) > 100, rounds.join())
}))
test('the report tells estimates apart from measured cost', { timeout: 60_000 }, () => product(async (s) => {
  s.settings.budgetUsd = 100
  s.settings.agents = 1
  s.settings.routes.architect[0].price = { input: 1000, output: 0 }
  const normal = simulatedWorker({ poor: 0 })
  const worker: Deps['worker'] = async (role, ...rest) => {
    const { output } = await normal(role, ...rest)
    // Tokens with a price are computed, tokens without one and no usage at all are not.
    if (role === 'architect') return { output, usage: { inputTokens: 2000, outputTokens: 1 } }
    if (role === 'developer') return { output, usage: { inputTokens: 2000, outputTokens: 1 } }
    return { output }
  }
  const r = await (await start(s, [one('a')], { worker })).run()
  assert.equal(r.landed, 1, r.detail)
  assert.deepEqual(events(s, r.run).flatMap((e) => (e.type === 'step.finished' ? [[e.cost, e.source]] : [])),
    [[2, 'computed'], [1, 'estimated'], [1, 'estimated'], [1, 'estimated']])
  assert.deepEqual([r.spentUsd, r.estimatedSteps, r.estimatedUsd], [5, 3, 3])
  assert.deepEqual([r.routes['architect:cheap'].priced, r.routes['reviewer:strong'].priced], [1, 0])
  assert.match(render(r), /Cost \$5\.00, of which \$3\.00 for 3 steps is only your estimate/)
}))
test('a route that never reports its cost still gets to run many calls at once', { timeout: 60_000 }, () => product(async (s) => {
  Object.assign(s.settings, { budgetUsd: 1000, agents: 50 })
  const count = 50
  const rounds: number[] = []
  let waiting: (() => void)[] = []
  let done = 0
  // As above, hold every call until as many run together as the slow start allows.
  const worker = but('architect', async (role, route, cwd, prompt, features, normal) => {
    await new Promise<void>((go) => {
      waiting.push(go)
      if (waiting.length < Math.min(2 + 4 * done, count - done)) return
      rounds.push(waiting.length)
      for (const next of waiting.splice(0)) next()
    })
    const { output } = await normal(role, route, cwd, prompt, features)
    done++
    return { output }
  })
  const features = Array.from({ length: count }, (_, i) => one('f' + i))
  const approve = async () => { while (done < count) await new Promise((r) => setTimeout(r, 50)); return undefined }
  const r = await (await start(s, features, { worker, approve })).run()
  assert.equal(done, count)
  assert.equal(rounds[0], 2)
  assert.ok(Math.max(...rounds) > 20, rounds.join())
  assert.equal(r.estimatedUsd, 50)
}))
