// A person approves each specification. Nothing that is piped in, and no closed input, may stand in for one.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { stringify } from 'yaml'
import { dir } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { demoRepository } from '../src/roadmap/simulate.js'
import { terminal } from './terminal.js'

const question = 'Approve this specification?'

async function project() {
  const root = temp('stranded-terminal-')
  after(() => discard(root))
  const at = (...path: string[]) => join(root, ...path)
  for (const name of ['repo', 'bin', 'home', 'tmp']) mkdirSync(at(name))
  await demoRepository(at('repo'))
  mkdirSync(at('repo/docs'))
  writeFileSync(at('repo/docs/spec.md'), '# Spec\n')
  await git(at('repo'), 'add', '.')
  await git(at('repo'), 'commit', '-qm', 'Add a specification')
  writeFileSync(at('bin/claude'), '#!/bin/sh\necho "# Spec"\n')
  chmodSync(at('bin/claude'), 0o700)
  const role = { runner: 'headless', cli: 'claude', model: 'sonnet' }
  const gate = { maxRetries: 0, commands: [['node', '--test']] }
  writeFileSync(at('harness.yaml'), stringify({
    session: 'test', activeProfile: 'p', mainBranch: 'main', accounts: {}, setup: [], gates: { backend: gate, ui: gate, verifier: gate },
    profiles: { p: { architect: role, backend: role, ui: role, verifier: role } },
    roadmap: { budgetUsd: 5, testCheck: false, routes: Object.fromEntries(['architect', 'developer', 'reviewer'].map((name) => [name, [{ ...role, cost: 0.01 }]])) },
  }))
  writeFileSync(at('roadmap.yaml'), stringify({ name: 'One', features: [{ id: 'one', title: 'One', spec: 'docs/spec.md' }] }))
  const env = { ...process.env, PATH: at('bin') + ':' + process.env.PATH, HOME: at('home'), TMPDIR: at('tmp'), INIT_CWD: '', NODE_TEST_CONTEXT: '' }
  // With `answer`, it is given once the question is there. Without, the input is closed from the start.
  const controller = async (args: string[], { answer, person = false }: { answer?: string; person?: boolean } = {}) => {
    const argv = [process.execPath, '--import', 'tsx', 'pipeline.ts', ...args, '--repo', at('repo'), '--config', at('harness.yaml')]
    const [file, ...rest] = person ? terminal(argv) : argv
    const child = spawn(file, rest, { cwd: dir, env, stdio: ['pipe', 'pipe', 'pipe'] })
    child.stdin.on('error', () => {})
    let output = ''
    let given = false
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (chunk) => {
      output += chunk
      if (answer && !given && output.includes(question)) given = child.stdin.write(answer) || true
    })
    if (answer === undefined) child.stdin.end()
    const code = await new Promise((resolve) => child.once('close', resolve))
    const id = output.match(/^Run (\S+) on branch/m)?.[1]
    if (id) after(() => discard(join(dir, '.runs', id)))
    return { code, output, id }
  }
  const left = async () => ({
    branches: (await git(at('repo'), 'branch', '--list', 'stranded/*')).trim(),
    worktrees: (await git(at('repo'), 'worktree', 'list')).split('\n').length - 1,
    folders: existsSync(at('home/.codex/worktrees')) ? readdirSync(at('home/.codex/worktrees')).filter((name) => name.startsWith('stranded-')) : [],
  })
  return { at, controller, left }
}
const nothing = { branches: '', worktrees: 0, folders: [] }
const run = ['--skip-planning', 'Add one']

for (const [input, answer] of [['closed', undefined], ['piped', 'y\n']] as const)
  test('run with ' + input + ' input fails before it calls an agent', async () => {
    const p = await project()
    const { code, output } = await p.controller(run, { answer })
    assert.equal(code, 1, output)
    assert.match(output, /Approving a specification needs a terminal/)
    assert.doesNotMatch(output, /→ architect/)
    assert.deepEqual(await p.left(), nothing)
  })

test('run rejects the specification when a person ends the input', async () => {
  const p = await project()
  // Ctrl+D, while the output goes to a pipe as with `| tee`.
  const { code, output } = await p.controller(run, { person: true, answer: '\x04' })
  assert.equal(code, 1, output)
  assert.match(output, /Specification rejected/)
  assert.deepEqual(await p.left(), nothing)
})

test('run takes the answer of a person', async () => {
  const p = await project()
  const { output } = await p.controller(run, { person: true, answer: 'y\n' })
  // The stand-in agents write no code, so the run ends later for that reason.
  assert.match(output, /→ backend/)
})

test('a piped answer neither starts a roadmap nor approves in one that continues', async () => {
  const p = await project()
  const roadmap = ['--roadmap', 'run', '--skip-planning', p.at('roadmap.yaml')]
  const refused = await p.controller(roadmap, { answer: 'y\n' })
  assert.equal(refused.code, 1, refused.output)
  assert.match(refused.output, /Approving a specification needs a terminal/)
  assert.equal(refused.id, undefined)
  assert.deepEqual(await p.left(), nothing)

  const paused = await p.controller(roadmap, { person: true, answer: '\x04' })
  assert.match(paused.output, /paused\. Waiting for a person/)
  const resumed = await p.controller(['--roadmap', 'resume', paused.id!], { answer: 'y\n' })
  assert.equal(resumed.code, 1, resumed.output)
  assert.match(resumed.output, /paused\. Waiting for a person/)
  assert.doesNotMatch(resumed.output, /failed on/)
})
