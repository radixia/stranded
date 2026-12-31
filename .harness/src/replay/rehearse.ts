import { execFile } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { configure, roadmap, roadmapSettings } from '../config.js'
import { git, head } from '../git.js'
import { discard, environment, StepError, temp } from '../process.js'
import { Engine, type Worker } from '../roadmap/engine.js'
import { readRoadmap, specFile } from '../roadmap/model.js'
import type { Change } from './history.js'
import { product, type Settings } from './tree.js'

const raw = (cwd: string, args: string[], env: NodeJS.ProcessEnv = {}) =>
  new Promise<string>((done, fail) => execFile('git', args, { cwd, env: { ...environment(), ...env }, maxBuffer: 64 * 1024 * 1024 },
    (error, stdout, stderr) => (error ? fail(Error(stderr)) : done(stdout))))

// Lands the real changes through the real engine, with a scripted developer that already has each
// answer. It costs nothing, and says nothing about models. What it shows is how much of the score is
// lost in ordering and joining the changes alone. Only the preparing side can run it.
export async function rehearse(source: string, folder: string, out: string, features: Change[], s: Settings, agents: number, seconds: number) {
  const commits = new Map(features.map((f) => [f.id, f.commit]))
  await git(process.cwd(), 'clone', '--quiet', '--no-hardlinks', folder, out)
  for (const [key, value] of [['user.name', 'Rehearsal'], ['user.email', 'rehearsal@localhost'], ['commit.gpgsign', 'false']])
    await git(out, 'config', key, value)
  const objects = resolve(source, await git(source, 'rev-parse', '--git-path', 'objects'))
  const patches = temp('stranded-rehearsal-')
  const overlaps = new Set<string>()
  const guessed = new Set<string>()
  const show = (rev: string, file: string) => raw(source, ['show', rev + ':' + file]).catch(() => undefined)
  // A file as the original history would have it with exactly these changes: redo them in the original
  // order. Where one is missing in between, keep both sides. A model would do better than that.
  const rebuild = async (cwd: string, id: string, file: string) => {
    const changes = features.filter((f) => f.files.includes(file))
    let text = await show(changes[0].commit + '^1', file)
    for (const f of changes.filter((f) => f.id === id || existsSync(join(cwd, specFile(f.id))))) {
      const [before, after] = [await show(f.commit + '^1', file), await show(f.commit, file)]
      if (text === before) text = after
      else if (text !== undefined && before !== undefined && after !== undefined) {
        const names = ['ours', 'base', 'theirs'].map((n) => join(patches, n + randomUUID()))
        ;[text, before, after].forEach((part, i) => writeFileSync(names[i], part))
        text = await raw(cwd, ['merge-file', '-p', '--union', ...names])
        guessed.add(id)
      }
    }
    if (text === undefined) rmSync(join(cwd, file), { force: true })
    else writeFileSync(join(cwd, file), text)
  }
  const settle = async (cwd: string, id: string) => {
    const files = (await git(cwd, 'diff', '--name-only', '-z', '--diff-filter=U')).split('\0').filter(Boolean)
    for (const file of files) await rebuild(cwd, id, file)
    if (files.length) overlaps.add(id)
    return files.length > 0
  }
  const worker: Worker = async (role, _route, cwd, _prompt, [id]) => {
    const usage = { inputTokens: 0, outputTokens: 0, costUsd: 0 }
    if (role === 'reviewer') return { output: JSON.stringify({ verdict: 'pass', commit: await head(cwd) }), usage }
    if (seconds) await new Promise((r) => setTimeout(r, seconds * 1000 * (0.5 + Math.random())))
    if (await settle(cwd, id)) return { output: '', usage }
    const change = features.find((f) => f.id === id)!
    const patch = join(patches, id + randomUUID())
    await git(source, 'diff', '--binary', '--full-index', '-M', '--output=' + patch, change.commit + '^1', change.commit, '--', ...product(s))
    // The versions a three-way patch refers to are in the source repository only.
    await raw(cwd, ['apply', '--3way', '--whitespace=nowarn', patch], { GIT_ALTERNATE_OBJECT_DIRECTORIES: objects }).catch((error: Error) => {
      if (/^error: /m.test(error.message)) throw new StepError('Agent stopped: ' + error.message.slice(-1000), { kind: 'stopped' })
    })
    await settle(cwd, id)
    return { output: '', usage }
  }
  try {
    const config = { ...configure(['--repo', out]), setup: [] as string[][], mainBranch: 'main' }
    const cheap = { runner: 'headless' as const, cli: 'claude' as const, model: 'scripted', name: 'scripted', cost: 0 }
    const all = roadmapSettings({ ...config, roadmap: roadmap.parse({ testCheck: false }) })
    const settings = {
      // The original changes bring their own tests.
      ...all,
      // They are also history that a person accepted, so they may change what the checks run.
      protect: all.protect.filter((p) => p !== 'checks#files'),
      agents, checks: 4, budgetUsd: undefined, developer: s.rehearsal, landing: s.rehearsal,
      routes: { architect: [cheap], developer: [cheap], reviewer: [cheap] },
    }
    const plan = readRoadmap(readFileSync(join(out, 'docs/replay/roadmap.yaml'), 'utf8'))
    const engine = await Engine.start(config, settings, plan.name, plan.features, join(patches, 'runs'), { worker, approve: async () => true })
    const { landed, total, elapsedMs, peakAgents, branch, features: ends, outcome, detail } = await engine.run()
    return {
      outcome, detail, branch, landed, total, minutes: Math.round(elapsedMs / 6000) / 10, peakAgents,
      overlapping: overlaps.size, guessed: guessed.size,
      notLanded: ends.filter((f) => f.status !== 'landed').map((f) => f.id + ': ' + f.status + ' ' + (f.detail ?? '').slice(0, 1500)),
    }
  } finally {
    discard(patches)
  }
}
