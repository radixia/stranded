import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { measure, window, type Options } from '../src/measure/throughput.js'
import { discard, temp } from '../src/process.js'

// Two windows of 28 days. Day 0 is the first day of the before window, day 28 of the after window.
const before = window('2026-03-02..2026-03-30', 'before')
const after = window('2026-03-30..2026-04-27', 'after')
const now = Date.parse('2026-06-01T00:00:00Z')
const at = (day: number, seconds = 0) => new Date(before.start + day * 86_400_000 + (43_200 + seconds) * 1000).toISOString()

type Who = { name?: string; email?: string; authored?: string; lines?: number }
class Repo {
  readonly path = temp('stranded measure ')
  private files = 0
  constructor() {
    this.git(at(-30), 'init', '-q', '-b', 'main')
    this.commit(-30, 'start')
  }
  git(date: string, ...args: string[]) {
    const { name = 'Local test', email = 'fixture@example.invalid', authored = date } = this.who
    const env = {
      ...{ PATH: process.env.PATH, HOME: this.path, GIT_CONFIG_NOSYSTEM: '1' },
      ...{ GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: email, GIT_AUTHOR_DATE: authored },
      ...{ GIT_COMMITTER_NAME: 'Merger', GIT_COMMITTER_EMAIL: 'merger@example.invalid', GIT_COMMITTER_DATE: date },
    }
    return execFileSync('git', args, { cwd: this.path, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
  }
  private who: Who = {}
  // Each commit gets its own file, so that branches never conflict.
  commit(day: number | string, message: string, who: Who = {}) {
    const date = typeof day === 'string' ? day : at(day)
    this.who = who
    appendFileSync(join(this.path, 'f' + this.files++), 'line\n'.repeat(who.lines ?? 10))
    this.git(date, 'add', '--all')
    this.git(date, 'commit', '-q', '-m', message)
    this.who = {}
    return this.git(date, 'rev-parse', 'HEAD')
  }
  merge(day: number, messages: string[], message: string, who?: Who) {
    this.git(at(day), 'switch', '-q', '-c', 'topic')
    messages.forEach((text) => this.commit(day, text, who))
    this.git(at(day), 'switch', '-q', 'main')
    this.git(at(day), 'merge', '-q', '--no-ff', '-m', message, 'topic')
    this.git(at(day), 'branch', '-q', '-D', 'topic')
    return this.git(at(day), 'rev-parse', 'HEAD')
  }
}
async function fixture(action: (repo: Repo, run: (more?: Partial<Options>) => ReturnType<typeof measure>) => Promise<void>) {
  const repo = new Repo()
  try {
    await action(repo, (more) => measure({ repo: repo.path, before, after, people: 2, now, ...more }))
  } finally {
    discard(repo.path)
  }
}

test('a squash merge, a merge commit and a rebase merge are one change each', async () => {
  await fixture(async (repo, run) => {
    repo.commit(1, 'Add search (#1)\n\n* wip\n\n* more')
    repo.merge(2, ['one', 'two', 'three'], 'Merge pull request #2 from someone/topic\n\nAdd export')
    // As GitHub's rebase merge leaves them: one committer, seconds apart, written earlier.
    for (const i of [0, 1, 2]) repo.commit(at(3, i), 'Step ' + i, { authored: at(1, i) })
    let result = await run()
    assert.equal(result.before.accepted, 3)
    assert.deepEqual(result.before.changedLines, { median: 30, p90: 30 })
    assert.equal(result.before.plainCommits, 0)

    // Direct pushes and quick squash merges are not a rebase merge.
    repo.commit(at(4, 0), 'Direct one')
    repo.commit(at(4, 1), 'Direct two')
    repo.commit(at(5, 0), 'Queued one (#3)', { authored: at(4) })
    repo.commit(at(5, 1), 'Queued two (#4)', { authored: at(4) })
    result = await run()
    assert.equal(result.before.accepted, 7)
    assert.equal(result.before.plainCommits, 2)
    assert.match(result.warnings.join('\n'), /2 of 7 accepted changes in the before window are single commits/)
  })
})

test('changes on main are still seen after main was merged into another branch', async () => {
  await fixture(async (repo, run) => {
    repo.git(at(1), 'switch', '-q', '-c', 'stranded/roadmap-x')
    repo.commit(1, 'Land a: feature (#1)')
    repo.git(at(1), 'switch', '-q', 'main')
    repo.commit(2, 'Someone else (#2)')
    repo.commit(2, 'Someone else again (#3)')
    repo.git(at(3), 'switch', '-q', 'stranded/roadmap-x')
    repo.git(at(3), 'merge', '-q', '--no-ff', '-m', 'Merge main into the roadmap', 'main')
    repo.git(at(3), 'branch', '-f', 'main', 'HEAD')
    const result = await run()
    assert.equal(result.before.accepted, 3)
    assert.equal(result.before.excluded.sync, 1)
  })
})

test('a reverted change is not accepted, however the revert names it', async () => {
  await fixture(async (repo, run) => {
    const sha = repo.commit(1, 'By hash (#1)')
    repo.commit(1, 'By number (#2)')
    repo.commit(1, 'By title')
    const merged = repo.merge(1, ['inner'], 'Merge pull request #4 from someone/topic\n\nBy merge')
    repo.commit(1, 'Stays (#5)')
    assert.equal((await run()).before.accepted, 5)

    repo.commit(2, 'Revert "By hash (#1)"\n\nThis reverts commit ' + sha + '.')
    repo.commit(2, 'Undo it (#7)\n\nReverts someone/project#2')
    repo.commit(2, 'revert: "By title" (#8)')
    const undo = 'Revert "By merge"\n\nThis reverts commit ' + merged + ', reversing\nchanges made to ' + sha + '.'
    repo.merge(2, [undo], 'Merge pull request #9 from someone/revert-4\n\nRevert "By merge"')
    // A squash message that lists a revert from inside its own branch reverts nothing on main.
    repo.commit(3, 'Tidy (#10)\n\n* Revert "x"\n\nThis reverts commit ' + 'a'.repeat(40) + '.')
    const { before: side } = await run()
    assert.equal(side.reverted, 4)
    // "Undo it" has an ordinary title, so it counts as work of its own.
    assert.equal(side.accepted, 3)
    assert.equal(side.excluded.revert, 3)
    assert.equal(side.unmatchedReverts, 0)
  })
})

test('a revert counts until the grace period ends, equally for both windows', async () => {
  await fixture(async (repo, run) => {
    for (const day of [26, 54]) {
      const early = repo.commit(day, 'Early ' + day)
      const late = repo.commit(day, 'Late ' + day)
      repo.commit(day + 10, 'Revert "Early"\n\nThis reverts commit ' + early + '.')
      repo.commit(day + 20, 'Revert "Late"\n\nThis reverts commit ' + late + '.')
    }
    const counts = async (more?: Partial<Options>) => {
      const result = await run(more)
      return [result.before.reverted, result.after.reverted, result.graceDays]
    }
    assert.deepEqual(await counts(), [1, 1, 14])
    assert.deepEqual(await counts({ grace: 0 }), [0, 0, 0])
    assert.deepEqual(await counts({ grace: 30 }), [2, 2, 30])
    // Only five days have passed since the after window. The before window gets no more than that.
    const soon = after.end + 5 * 86_400_000
    assert.deepEqual(await counts({ now: soon }), [0, 0, 5])
    assert.match((await run({ now: soon })).warnings.join('\n'), /followed for 5 days/)
  })
})

test('reverting a revert brings the change back, and an unknown revert is reported', async () => {
  await fixture(async (repo, run) => {
    const sha = repo.commit(1, 'Cache (#1)')
    const revert = repo.commit(2, 'Revert "Cache (#1)" (#2)\n\nThis reverts commit ' + sha + '.')
    repo.commit(3, 'Reapply "Cache (#1)" (#3)\n\nThis reverts commit ' + revert + '.')
    repo.commit(4, 'Revert "Something nobody knows"')
    const { before: side, warnings } = await run()
    assert.deepEqual([side.accepted, side.reverted, side.excluded.revert, side.unmatchedReverts], [1, 0, 3, 1])
    assert.match(warnings.join('\n'), /1 reverts .* name no change/)
  })
})

test('dependency updates, releases and bots are reported apart from the headline', async () => {
  await fixture(async (repo, run) => {
    const dependabot = { name: 'dependabot[bot]', email: '1+dependabot[bot]@users.noreply.github.com' }
    repo.commit(1, 'chore(deps): bump zod from 4.0.0 to 4.1.0 (#1)')
    repo.commit(1, 'Bump actions/checkout from 4 to 5 (#2)')
    repo.merge(1, ['Update lock file'], 'Merge pull request #3 from dependabot/npm\n\nUpdate lock file', dependabot)
    repo.commit(1, '1.2.3')
    repo.commit(1, 'chore(main): release 1.3.0 (#4)')
    repo.commit(1, 'Fix typos (#5)', { name: 'helper[bot]' })
    repo.git(at(1), 'commit', '-q', '--allow-empty', '-m', 'Trigger the build')
    repo.commit(2, 'Release the lock when a build fails (#6)')
    repo.commit(2, 'Update timeout to 30 seconds (#7)')
    const { before: side, warnings } = await run()
    assert.equal(side.accepted, 2)
    assert.deepEqual(side.excluded, { revert: 0, dependency: 3, release: 2, bot: 1, sync: 0, empty: 1 })
    assert.match(warnings.join('\n'), /1 changes by bot accounts are left out/)
  })
})

test('rates are per person and week, and the target is exact', async () => {
  await fixture(async (repo, run) => {
    for (let i = 0; i < 4; i++) repo.commit(1 + i, 'Before ' + i + ' (#' + i + ')')
    for (let i = 0; i < 12; i++) repo.commit(29 + i, 'After ' + i + ' (#1' + i + ')')
    let result = await run()
    assert.equal(result.before.perPersonWeek, 0.5)
    assert.equal(result.after.perPersonWeek, 1.5)
    assert.deepEqual([result.ratio, result.meetsTarget], [3, true])
    result = await run({ peopleAfter: 3 })
    assert.deepEqual([result.after.perPersonWeek, result.meetsTarget], [1, false])
    // 12 changes in 14 days are twice the weekly rate of 12 in 28.
    result = await run({ after: window('2026-03-30..2026-04-13', 'after') })
    assert.equal(result.after.perPersonWeek, 3)
    assert.match(result.warnings.join('\n'), /after window is 14 days/)
    result = await run({ before: window('2026-02-15..2026-02-28', 'before') })
    assert.deepEqual([result.ratio, result.meetsTarget], [null, null])
  })
})

test('size is reported and a much smaller median gives a warning', async () => {
  await fixture(async (repo, run) => {
    for (const lines of [10, 20, 30, 200]) repo.commit(1, 'Change', { lines })
    for (const lines of [20, 25, 25, 30]) repo.commit(30, 'Change', { lines })
    let result = await run()
    assert.deepEqual(result.before.changedLines, { median: 25, p90: 200 })
    assert.doesNotMatch(result.warnings.join('\n'), /shrank/)
    for (let i = 0; i < 9; i++) repo.commit(31, 'Piece', { lines: 2 })
    result = await run()
    assert.match(result.warnings.join('\n'), /shrank from 25 to 2 lines/)
  })
})

test('windows that overlap, are reversed or lie in the future are refused', async () => {
  await fixture(async (_, run) => {
    await assert.rejects(run({ after: window('2026-03-29..2026-04-27', 'after') }), /overlap/)
    await assert.rejects(run({ before: after, after: before }), /comes after/)
    await assert.rejects(run({ now: after.end - 1 }), /in the future/)
    await assert.rejects(run({ people: 0 }), /people/)
    await assert.rejects(run({ branch: 'missing' }), /No local branch missing/)
    for (const text of ['2026-02-30..2026-03-30', '2026-03-02', '2026-03-02..2026-03-02', '2026-03-02..2026-03-30..2026-04-01'])
      assert.throws(() => window(text, 'before'), /--before/)
  })
})

test('a window before the end of a shallow clone is refused', async () => {
  await fixture(async (repo, run) => {
    for (let day = -5; day < 50; day += 5) repo.commit(day, 'Day ' + day)
    const clone = temp('stranded shallow ')
    try {
      const copy = (depth: number) => {
        discard(clone)
        repo.git(at(60), 'clone', '-q', '--depth', String(depth), 'file://' + repo.path, clone)
      }
      copy(8)
      await assert.rejects(run({ repo: clone }), /shallow.*stops at 2026-03-12.*unshallow/)
      // Deep enough to begin before the window, so nothing is missing.
      copy(11)
      assert.equal((await run({ repo: clone })).before.accepted, (await run()).before.accepted)
    } finally {
      discard(clone)
    }
  })
})

test('a stale local branch gives a warning', async () => {
  await fixture(async (repo, run) => {
    repo.commit(1, 'Old')
    const tip = repo.commit(30, 'Not pulled yet')
    repo.git(at(30), 'update-ref', 'refs/remotes/origin/main', tip)
    repo.git(at(30), 'reset', '-q', '--hard', 'HEAD~1')
    const text = (await run()).warnings.join('\n')
    assert.match(text, /lacks 1 commits that origin\/main has/)
    assert.match(text, /newest commit is from 2026-03-03/)
  })
})

test('the command needs a headcount, names nobody and claims no cause', async () => {
  await fixture(async (repo) => {
    repo.commit(1, 'Secret title', { name: 'Ada Example' })
    repo.commit(30, 'Another', { name: 'Ada Example' })
    const harness = resolve(import.meta.dirname, '..')
    const cli = (...args: string[]) =>
      spawnSync(process.execPath, ['--import', 'tsx', 'src/measure/cli.ts', ...args], {
        ...{ cwd: harness, encoding: 'utf8' },
        env: { ...process.env, INIT_CWD: repo.path },
      })
    const windows = ['--repo', '.', '--before', '2026-03-02..2026-03-30', '--after', '2026-03-30..2026-04-27']
    const refused = cli(...windows)
    assert.equal(refused.status, 1)
    assert.match(refused.stderr, /never guessed/)
    const text = cli(...windows, '--people', '2')
    assert.equal(text.status, 0, text.stderr)
    assert.match(text.stdout, /Ratio 1\.00\. The target of 3 is not met\./)
    assert.match(text.stdout, /does not show what caused/)
    const json = cli(...windows, '--people', '2', '--json')
    assert.equal(JSON.parse(json.stdout).ratio, 1)
    for (const output of [text.stdout, json.stdout]) assert.doesNotMatch(output, /Ada|example|Secret/i)
  })
})
