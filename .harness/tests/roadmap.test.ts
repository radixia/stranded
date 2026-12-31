import { test } from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configure, roadmap, roadmapSettings, type Config } from '../src/config.js'
import { git, head } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { Engine, type Worker } from '../src/roadmap/engine.js'
import { Journal, readJournal } from '../src/roadmap/journal.js'
import { readRoadmap, sha256 } from '../src/roadmap/model.js'
import { demoFeatures, simulatedWorker } from '../src/roadmap/simulate.js'
import { choose, fold } from '../src/roadmap/state.js'
import { but, events, one, product, start, yes } from './roadmap-setup.js'

test('features that conflict, break each other or need a stronger route all land, and main is left alone', () =>
  product(async (s) => {
    const seen: string[] = []
    const worker = simulatedWorker()
    // Hold the first nine until all have started, so that they are certain to get in each other's way.
    const features = demoFeatures(10)
    let arrived = 0
    let open: () => void
    const together = new Promise<void>((resolve) => (open = resolve))
    const engine = await start(s, features, {
      worker: async (role, route, cwd, prompt, features) => {
        if (role === 'reviewer') seen.push(await head(cwd))
        if (role === 'developer' && ++arrived <= 9) {
          if (arrived === 9) open()
          await together
        }
        return worker(role, route, cwd, prompt, features)
      },
    })
    const result = await engine.run()
    assert.equal(result.outcome, 'complete', result.detail)
    assert.equal(result.landed, 10)
    assert.ok(result.returns > 0 && result.peakAgents >= 9, JSON.stringify(result))
    assert.equal(await head(s.repo), s.main)
    assert.equal(await git(s.repo, 'rev-parse', result.branch), result.tip)
    // Every state the branch ever had was reviewed as exactly that commit.
    for (const e of events(s, result.run)) if (e.type === 'landing.landed') assert.ok(seen.includes(e.candidate))
    assert.equal(await git(s.repo, 'for-each-ref', 'refs/stranded'), '')
  }))

test('of a batch that only fails together, everything before the culprit lands at once', () =>
  product(async (s) => {
    const ids = Array.from({ length: 10 }, (_, i) => 'f' + i)
    // f3 and f7 cannot exist together until f7 has been fixed.
    s.settings.batch = 10
    s.settings.landing = [['node', '-e', "const fs = require('fs'); if (fs.existsSync('src/f3.mjs') && fs.existsSync('src/f7.mjs') && !fs.existsSync('fixed')) process.exit(1)"]]
    let arrived = 0
    let open: () => void
    const all = new Promise<void>((resolve) => (open = resolve))
    // Every feature is ready before the queue takes its first batch.
    const worker = but('reviewer', async (role, route, cwd, prompt, features, normal) => {
      if (prompt.startsWith('Review this feature') && ++arrived === ids.length) open()
      await all
      return normal(role, route, cwd, prompt, features)
    })
    const fixing: Worker = async (role, route, cwd, prompt, features) => {
      const answer = await worker(role, route, cwd, prompt, features)
      if (role === 'developer' && prompt.includes('not accepted')) writeFileSync(join(cwd, 'fixed'), '')
      return answer
    }
    const engine = await start(s, ids.map((id) => one(id)), { worker: fixing })
    const result = await engine.run()
    assert.equal(result.landed, 10, JSON.stringify(result.features))
    assert.equal(result.returns, 1)
    const batches = events(s, result.run).flatMap((e) => (e.type === 'landing.landed' ? [e.features.length] : []))
    assert.ok(batches.length <= 5, batches.join())
  }))

test('dependent features start only after what they need has landed', () =>
  product(async (s) => {
    const result = await (await start(s, [one('c', ['b']), one('b', ['a']), one('a')])).run()
    const order = events(s, result.run).flatMap((e) => (e.type === 'landing.landed' ? e.features : []))
    assert.deepEqual(order, ['a', 'b', 'c'])
  }))

test('additive files merge without a developer, and only one feature at a time resolves a contested file', () =>
  product(async (s) => {
    const shares = Array.from({ length: 5 }, (_, i) => one('shares-' + i))
    const together = () => {
      let count = 0
      let open: () => void
      const all = new Promise<void>((resolve) => (open = resolve))
      return but('developer', async (role, route, cwd, prompt, features, normal) => {
        if (++count === shares.length) open()
        await all
        return normal(role, route, cwd, prompt, features)
      })
    }
    const contested = await (await start(s, shares, { worker: together() })).run()
    assert.equal(contested.landed, 5)
    // The second to the fifth each resolve it once. Nobody resolves it in vain.
    assert.equal(contested.returns, 4)
    s.settings.additive = ['src/index.mjs']
    const additive = await (await start(s, shares, { worker: together() })).run()
    assert.equal(additive.landed, 5)
    assert.equal(additive.returns, 0)
    const index = await git(s.repo, 'show', additive.branch + ':src/index.mjs')
    for (const f of shares) assert.equal(index.split(f.id + '.mjs').length, 2)
  }))

for (const [what, tamper] of Object.entries({
  'the approved specification': (cwd: string) => writeFileSync(join(cwd, 'docs/architecture/specs/a.md'), '# Easier'),
  'another specification': (cwd: string) => writeFileSync(join(cwd, 'docs/architecture/specs/b.md'), '# New'),
  'the test command': (cwd: string) =>
    writeFileSync(join(cwd, 'package.json'), readFileSync(join(cwd, 'package.json'), 'utf8').replace('node --test', 'true')),
  'the harness': (cwd: string) => (mkdirSync(join(cwd, '.harness'), { recursive: true }), writeFileSync(join(cwd, '.harness/harness.yaml'), 'x: 1')),
  'an environment file': (cwd: string) => writeFileSync(join(cwd, '.env'), 'KEY=1'),
}))
  test('a developer that changes ' + what + ' never lands', () =>
    product(async (s) => {
      s.settings.attempts = 2
      const result = await (await start(s, [one('a')], {
        worker: but('developer', async (role, route, cwd, prompt, features, normal) => {
          const answer = await normal(role, route, cwd, prompt, features)
          tamper(cwd)
          return answer
        }),
      })).run()
      assert.equal(result.failed, 1)
      assert.equal(await git(s.repo, 'rev-parse', result.branch), s.main)
    }))

test('a rejected review, a rejected specification and their dependents never land; the rest does', () =>
  product(async (s) => {
    s.settings.attempts = 2
    const engine = await start(s, [one('bad'), one('no'), one('after', ['no']), one('good')], {
      approve: async (f) => f.id !== 'no',
      worker: but('reviewer', async (role, route, cwd, prompt, features, normal) =>
        features.includes('bad') ? { output: 'Not good. {"verdict":"pass"}' } : normal(role, route, cwd, prompt, features)),
    })
    const result = await engine.run()
    assert.deepEqual([result.landed, result.failed, result.rejected, result.blocked], [1, 1, 1, 1])
    assert.equal(result.outcome, 'incomplete')
  }))

test('no answer is not an approval, and a resumed run asks again for the same text', () =>
  product(async (s) => {
    const first = await (await start(s, [one('a')], { approve: async () => undefined })).run()
    assert.equal(first.outcome, 'paused')
    assert.equal(first.agentSteps, 1)
    let shown = ''
    const engine = Engine.resume(s.config, s.settings, first.run, s.runs, [], {
      worker: but('architect', async () => assert.fail('The proposal was already written')),
      approve: async (f) => ((shown = f.text!), true),
    })
    assert.equal((await engine.run()).landed, 1)
    const asked = events(s, first.run).find((e) => e.type === 'spec.decided')
    assert.equal(asked?.type === 'spec.decided' && asked.sha, sha256(shown))
  }))

test('the spending limit pauses the run before it is crossed, and a higher one continues it', () =>
  product(async (s) => {
    s.settings.budgetUsd = 7
    const first = await (await start(s, [one('a'), one('b'), one('c')])).run()
    assert.equal(first.outcome, 'paused')
    assert.ok(first.spentUsd <= 7, String(first.spentUsd))
    s.settings.budgetUsd = 100
    const engine = Engine.resume(s.config, s.settings, first.run, s.runs, [], { worker: simulatedWorker({ poor: 0 }), approve: yes })
    assert.equal((await engine.run()).landed, 3)
  }))

test('temporary faults are retried, an outage pauses the run instead of failing features', () =>
  product(async (s) => {
    let faults = 0
    const flaky = but('developer', async (role, route, cwd, prompt, features, normal) => {
      if (faults++ < 2) throw Error('529 overloaded')
      return normal(role, route, cwd, prompt, features)
    })
    assert.equal((await (await start(s, [one('a')], { worker: flaky })).run()).landed, 1)
    s.settings.faults = 1
    const down = but('developer', async () => { throw Error('503 down') })
    const result = await (await start(s, [one('a'), one('b')], { worker: down })).run()
    assert.equal(result.outcome, 'paused')
    assert.equal(result.failed, 0)
  }))

test('a failed feature can be retried by a person', () =>
  product(async (s) => {
    s.settings.attempts = 1
    const first = await (await start(s, [one('a')], { worker: but('developer', async () => ({ output: '' })) })).run()
    assert.equal(first.failed, 1)
    assert.throws(() => Engine.resume(s.config, s.settings, first.run, s.runs, ['nope'], { worker: simulatedWorker(), approve: yes }))
    const engine = Engine.resume(s.config, s.settings, first.run, s.runs, ['a'], { worker: simulatedWorker({ poor: 0 }), approve: yes })
    assert.equal((await engine.run()).landed, 1)
  }))

test('nothing starts when the checks already fail', () =>
  product(async (s) => {
    s.settings.landing = [['false']]
    const engine = await start(s, [one('a')], { worker: async () => assert.fail('No agent may run') })
    await assert.rejects(engine.run(), /fail before any change/)
  }))

test('a branch moved by someone else stops the run', () =>
  product(async (s) => {
    const engine = await start(s, [one('a'), one('b')], {
      watch: () => {},
      worker: but('reviewer', async (role, route, cwd, prompt, features, normal) => {
        const other = await git(s.repo, 'commit-tree', '-m', 'other', '-p', s.main, s.main + '^{tree}')
        await git(s.repo, 'update-ref', 'refs/heads/' + engine.state.branch, other)
        return normal(role, route, cwd, prompt, features)
      }),
    })
    await assert.rejects(engine.run(), /changed by someone else/)
  }))

for (const mode of ['unchanged', 'moved', 'conflicting'])
  test('with --merge, main ' + mode, () =>
    product(async (s) => {
      s.config.merge = true
      let moved = false
      const engine = await start(s, [one('a')], {
        worker: but('reviewer', async (role, route, cwd, prompt, features, normal) => {
          if (mode !== 'unchanged' && !moved) {
            moved = true
            writeFileSync(join(s.repo, mode === 'moved' ? 'other.txt' : 'src/a.mjs'), 'by hand\n')
            await git(s.repo, 'add', '.')
            await git(s.repo, 'commit', '-m', 'By hand')
          }
          return normal(role, route, cwd, prompt, features)
        }),
      })
      const result = await engine.run()
      if (mode === 'conflicting') {
        assert.equal(result.outcome, 'incomplete')
        assert.match(result.detail!, /left alone/)
        assert.equal(readFileSync(join(s.repo, 'src/a.mjs'), 'utf8'), 'by hand\n')
      } else {
        assert.equal(await head(s.repo), result.tip)
        assert.equal(existsSync(join(s.repo, 'other.txt')), mode === 'moved')
      }
    }))

test('the journal drops a cut-off line, refuses damage and has one writer', () => {
  const root = temp()
  try {
    const file = join(root, 'run/journal.jsonl')
    const { journal } = Journal.open(file)
    journal.append({ type: 'run.started', run: 'r', name: 'n', base: 'b', branch: 'x', merge: false, features: [] })
    assert.throws(() => Journal.open(file), /already active/)
    journal.close()
    appendFileSync(file, '{"seq":2,"type":"base.che')
    const again = Journal.open(file)
    assert.equal(again.events.length, 1)
    again.journal.append({ type: 'run.resumed', cut: 0 })
    again.journal.close()
    assert.equal(fold(readJournal(file).events).run, 'r')
    // The operating system releases the lock of a dead process, so the file alone blocks nobody.
    assert.ok(existsSync(file + '.lock'))
    Journal.open(file).journal.close()
    writeFileSync(file, readFileSync(file, 'utf8').replace('"seq":1', '"seq":7'))
    assert.throws(() => Journal.open(file), /Missing journal entry/)
  } finally {
    discard(root)
  }
})

test('routes: cheapest first, climb after failures, and skip a route that rarely passes', () => {
  const routes = [{ name: 'small', cost: 1 }, { name: 'large', cost: 10 }]
  assert.equal(choose({ scores: {} }, 'developer', routes, {}, 2), 0)
  assert.equal(choose({ scores: {} }, 'developer', routes, { small: 1 }, 2), 0)
  assert.equal(choose({ scores: {} }, 'developer', routes, { small: 2 }, 2), 1)
  assert.equal(choose({ scores: {} }, 'developer', routes, { small: 2, large: 9 }, 2), 1)
  const scores = { 'developer:small': { tries: 60, passes: 1, calls: 60, spent: 60 } }
  assert.equal(choose({ scores }, 'developer', routes, {}, 2), 1)
})

test('a roadmap file is checked before anything runs', () => {
  const plan = (features: string) => readRoadmap('name: Test\nfeatures:\n' + features)
  assert.equal(plan('  - { id: a, title: A, requirement: Do a }').features[0].dependsOn.length, 0)
  assert.throws(() => plan('  - { id: a, title: A }'))
  assert.throws(() => plan('  - { id: a, title: A, spec: ../x.md }'))
  assert.throws(() => plan('  - { id: a, title: A, requirement: x, dependsOn: [b] }'), /unknown feature/)
  assert.throws(() => plan('  - { id: a, title: A, requirement: x }\n  - { id: a, title: B, requirement: x }'), /own id/)
  assert.throws(() => plan('  - { id: a, title: A, requirement: x, dependsOn: [b] }\n  - { id: b, title: B, requirement: x, dependsOn: [a] }'), /Circular/)
})

test('roadmap routes follow the same rules as the other steps', () => {
  const config = configure([])
  const routed = (route: object, agentcore?: object) =>
    roadmapSettings({ ...config, agentcore, roadmap: roadmap.parse({ routes: { developer: [route] } }) } as Config)
  const cloud = { runner: 'agentcore', cli: 'strands', model: 'amazon.nova-pro-v1:0', provider: 'bedrock', cost: 0.1 }
  assert.throws(() => routed(cloud), /needs an agentcore section/)
  const runtimeArn = 'arn:aws:bedrock-agentcore:eu-west-1:123456789012:runtime/stranded-abc'
  assert.equal(routed(cloud, { runtimeArn, region: 'eu-west-1' }).routes.developer[0].name, 'agentcore-amazon.nova-pro-v1:0')
  assert.throws(() => routed({ runner: 'headless', cli: 'codex', model: 'claude-sonnet' }), /matching CLI and model/)
})
