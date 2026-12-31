import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { configure, roadmap, roadmapSettings, type Config, type Settings } from '../src/config.js'
import { git, head } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { Engine, type Deps, type Worker } from '../src/roadmap/engine.js'
import { readJournal } from '../src/roadmap/journal.js'
import type { Feature } from '../src/roadmap/model.js'
import type { Recorded } from '../src/roadmap/state.js'
import { demoRepository, simulatedWorker } from '../src/roadmap/simulate.js'

export type Setup = { config: Config; settings: Settings; repo: string; runs: string; main: string }
export async function product(action: (s: Setup) => Promise<void>) {
  const root = temp('stranded roadmap ')
  const repo = join(root, 'product')
  try {
    mkdirSync(repo)
    await demoRepository(repo)
    const config = { ...configure(['--repo', repo]), setup: [] as string[][] }
    const checks = [['node', '--test']]
    const cheap = { runner: 'headless' as const, cli: 'claude' as const, model: 'simulated' }
    const settings: Settings = {
      ...roadmapSettings({ ...config, roadmap: roadmap.parse({ testCheck: false }) }), agents: 16, checks: 4, developer: checks, landing: checks,
      routes: {
        architect: [{ ...cheap, name: 'cheap', cost: 1 }],
        developer: [{ ...cheap, name: 'cheap', cost: 1 }, { ...cheap, name: 'strong', cost: 10 }],
        reviewer: [{ ...cheap, name: 'strong', cost: 1 }],
      },
    }
    await action({ config, settings, repo, runs: join(root, 'runs'), main: await head(repo) })
    assert.equal((await git(repo, 'worktree', 'list')).split('\n').length, 1, 'no worktree is left')
  } finally {
    discard(root)
  }
}
export const yes = async () => true as boolean | undefined
export const one = (id: string, dependsOn: string[] = []): Feature => ({ id, title: 'Add ' + id, requirement: 'Add ' + id, dependsOn })
export const start = (s: Setup, features: Feature[], deps: Partial<Deps> = {}) =>
  Engine.start(s.config, s.settings, 'Test', features, s.runs, { worker: simulatedWorker({ poor: 0 }), approve: yes, backoffMs: 1, ...deps })
export const events = (s: Setup, run: string) => readJournal(join(s.runs, run, 'journal.jsonl')).events
// Trusts Git and the raw journal only. Git itself logs every commit the branch has ever pointed to.
export async function everyTipPassed(repo: string, branch: string, journal: Recorded[]) {
  const tips = (await git(repo, 'reflog', 'show', '--format=%H', 'refs/heads/' + branch, '--')).split('\n').reverse()
  const started = journal.find((e) => e.type === 'run.started')
  assert.equal(tips[0], started?.type === 'run.started' && started.base)
  for (const [i, tip] of tips.entries()) {
    if (!i) continue
    const checks = journal.filter((e) => e.type === 'landing.checked' && e.candidate === tip && !e.command)
    assert.ok(checks.length, 'commit ' + tip + ' was on the branch without a passing check')
    assert.equal(await git(repo, 'merge-base', tips[i - 1], tip), tips[i - 1], 'the branch only moves forward')
    const landed = journal.filter((e) => e.type === 'landing.landed' && e.candidate === tip && e.onto === tips[i - 1])
    assert.equal(landed.length, 1)
    assert.ok(checks[0].seq < landed[0].seq)
  }
  return tips.slice(1)
}
// Behaves normally except where the test overrides one role.
type Args = Parameters<Worker>
export const but = (role: string, change: (...args: [Args[0], Args[1], Args[2], Args[3], Args[4], Worker]) => ReturnType<Worker>): Worker => {
  const normal = simulatedWorker({ poor: 0 })
  return (...args) => (args[0] === role ? change(args[0], args[1], args[2], args[3], args[4], normal) : normal(...args))
}
