// From an idea to a roadmap file, with scripted agents and a scripted owner.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stringify } from 'yaml'
import { dir } from '../src/config.js'
import { git } from '../src/git.js'
import { approveGuardrails, parseRules, readGuardrails } from '../src/plan/guardrails.js'
import { planMain } from '../src/plan/plan.js'
import { approvedRecords, findRecord, recordMain } from '../src/planning.js'
import { discard, StepError, temp } from '../src/process.js'
import type { Worker } from '../src/roadmap/engine.js'
import { readRoadmap } from '../src/roadmap/model.js'

const templates = resolve(import.meta.dirname, '../../.project/templates')
const rules = `# Principles

### G-001 (required) — Events between services
Services talk through events.

### G-002 (preferred) — PostgreSQL
Each service owns its tables.

### G-003 (ask me) — New languages
`
const prdBody = '## Problem and users\n\nX\n\n## Requirements\n\n- R1 — Orders.\n- R2 — Payments.\n\n## Acceptance criteria\n\n- [ ] R1 — Works.'
type Answers = Record<string, (prompt: string) => unknown>
// Which question a prompt asks. A test answers it with a value, or throws.
const kinds: [string, RegExp][] = [
  ['advise', /^Return just your points/], ['interview', /turn a .* into a product requirements/], ['revise', /^Revise this product/], ['rules', /^Write the design guardrails/],
  ['decisions', /^List the architecture decisions/], ['adr', /architecture decision record \(ADR\)/], ['review', /^Review this architecture/],
  ['conflicts', /^Find decisions that contradict/], ['features', /^Split this product/],
]
const covered = { covered: ['G-001'], breaks: [], subjects: [], problems: [] }
const usual: Answers = {
  interview: () => ({ title: 'Shop', body: prdBody }),
  decisions: () => ({ decisions: [{ key: 'bus', title: 'Event bus', question: 'Which?', dependsOn: [] }, { key: 'store', title: 'Storage', question: 'Which?', dependsOn: [] }] }),
  adr: () => ({ body: '## Context and decision drivers\n\nX', rules: ['G-001'], subjects: [] }),
  review: () => covered, conflicts: () => ({ conflicts: [] }),
  features: () => ({ features: [
    { id: 'orders', title: 'Orders', requirement: 'Build orders.', dependsOn: [], from: ['R1', 'ADR-0001'] },
    { id: 'payments', title: 'Payments', requirement: 'Build payments.', dependsOn: ['orders'], from: ['R2'] }] }),
}
const about = (prompt: string, title: string) => prompt.includes('<decision>\n' + title) || new RegExp('<adr>[^]*# ADR-\\d+ — ' + title).test(prompt)

async function project(action: (t: {
  repo: string; seen: string[]; shown: string[]
  plan: (args: string[], replies: (string | undefined)[], answers?: Answers) => Promise<string>
  put: (name: string, text: string) => void; adr: (n: number) => ReturnType<typeof findRecord>
}) => Promise<void>, options: { guardrails?: string; roles?: Record<string, string>; roadmap?: object } = {}) {
  const root = temp('stranded plan ')
  const repo = join(root, 'product')
  const put = (name: string, text: string) => (mkdirSync(join(repo, name, '..'), { recursive: true }), writeFileSync(join(repo, name), text))
  const seen: string[] = []
  const shown: string[] = []
  try {
    put('README.md', 'x')
    await git(repo, 'init', '-q', '-b', 'main')
    for (const [key, value] of [['user.name', 'T'], ['user.email', 't@example.invalid'], ['commit.gpgSign', 'false']]) await git(repo, 'config', key, value)
    await git(repo, 'add', '-A')
    await git(repo, 'commit', '-q', '-m', 'start')
    if (options.guardrails) {
      put('.project/guardrails.md', options.guardrails)
      approveGuardrails(repo, readGuardrails(repo, '.project/guardrails.md'))
    }
    const settings = readFileSync(join(dir, 'harness.yaml'), 'utf8').split(/^roadmap:/m)[0]
    const route = [{ runner: 'headless', cli: 'claude', model: 'sonnet', cost: 0.1 }]
    writeFileSync(join(root, 'harness.yaml'), settings + '\n' + stringify({ roadmap: { budgetUsd: 100, faults: 1, routes: { architect: route, developer: route, reviewer: route }, ...options.roadmap } }))
    for (const [name, text] of Object.entries(options.roles ?? {})) (mkdirSync(join(root, 'roles'), { recursive: true }), writeFileSync(join(root, 'roles', name + '.md'), text))
    await action({
      repo, seen, shown, put, adr: (n) => findRecord(repo, 'ADR-000' + n),
      async plan(args, replies, answers = {}) {
        const from = shown.length
        const worker: Worker = async (role, _route, cwd, prompt) => {
          assert.ok(existsSync(join(cwd, 'README.md')) && cwd !== repo, 'agents read a checkout of their own')
          const kind = kinds.find(([, pattern]) => pattern.test(prompt))?.[0] ?? assert.fail(prompt)
          seen.push(role + ' ' + kind)
          const value = await ({ ...usual, ...answers })[kind](prompt)
          return { output: typeof value === 'string' ? value : 'Here it is: ' + JSON.stringify(value), usage: { inputTokens: 1, outputTokens: 1, costUsd: 0.01 } }
        }
        await planMain([...args, '--repo', repo, '--config', join(root, 'harness.yaml')], () => ({
          worker, templates, folder: join(root, 'runs'), backoffMs: 1,
          owner: { show: (text) => void shown.push(text), ask: async (question) => {
            shown.push(question)
            assert.ok(replies.length, 'an unexpected question: ' + question)
            return replies.shift()
          } },
        }))
        assert.equal(replies.length, 0, 'not every reply was needed')
        return shown.slice(from).join('\n')
      },
    })
  } finally {
    discard(root)
  }
}

test('an idea becomes a PRD, decisions within the guardrails and a roadmap that builds', () => project(async ({ repo, plan, adr, seen }) => {
  let asked = 0
  const text = await plan(['A shop'], ['', 'y', '', 'y'], {
    interview: (prompt) => asked++ ? (assert.match(prompt, /Q: Who buys\?\nA: Yes, as you recommend: Consumers/), usual.interview('')) : { question: 'Who buys?', why: 'Scope', recommendation: 'Consumers' },
  })
  assert.match(text, /0 of 2 decisions needed you/)
  assert.equal(findRecord(repo, 'PRD-0001').status, 'approved')
  assert.match(adr(1).text, /accepted_by: guardrails/)
  assert.deepEqual(Object.keys(adr(2).rules!), ['G-001'])
  const roadmap = readRoadmap(readFileSync(join(repo, '.project/roadmaps/PRD-0001.yaml'), 'utf8'))
  assert.deepEqual(roadmap.adrs, ['ADR-0001', 'ADR-0002'])
  assert.deepEqual(roadmap.features[0].from, ['R1', 'ADR-0001'])
  assert.ok(seen.filter((step) => step.endsWith(' review')).every((step) => step === 'reviewer review'), 'nobody reviews their own decision')

  // What was planned is what a build accepts, until a rule changes.
  const commit = async () => (await git(repo, 'add', '-A'), await git(repo, 'commit', '-q', '-m', 'plan'))
  await commit()
  assert.equal((await approvedRecords(repo, 'HEAD', roadmap)).length, 3)
  writeFileSync(join(repo, '.project/guardrails.md'), rules.replace('through events', 'through queues'))
  approveGuardrails(repo, readGuardrails(repo, '.project/guardrails.md'))
  await commit()
  await assert.rejects(approvedRecords(repo, 'HEAD', roadmap), /ADR-0001 was accepted by guardrails that have changed/)
}, { guardrails: rules }))

test('whatever the rules leave open reaches the owner, with the reason', () => project(async ({ plan, adr }) => {
  const titles = ['Fine', 'Uncovered', 'Breaking', 'Secret', 'Hidden subject', 'Ask', 'Clash one', 'Clash two', 'Doubtful', 'Invented rule', 'Chosen']
  const text = await plan(['A shop'], ['y', '11', ...Array(10).fill('y'), 'y'], {
    decisions: () => ({ decisions: titles.map((title, i) => ({ key: 'd' + i, title, question: '?', dependsOn: [] })) }),
    adr: (prompt) => ({
      body: '## Context and decision drivers\n\nX', subjects: about(prompt, 'Secret') ? ['security'] : [],
      rules: about(prompt, 'Uncovered') ? [] : about(prompt, 'Ask') ? ['G-001', 'G-003'] : about(prompt, 'Invented rule') ? ['G-009'] : ['G-001'],
    }),
    review: (prompt) => ({
      covered: about(prompt, 'Doubtful') ? [] : ['G-001', 'G-003', 'G-009'].filter((id) => id === 'G-001' || (about(prompt, 'Ask') && id === 'G-003') || (about(prompt, 'Invented rule') && id === 'G-009')),
      breaks: about(prompt, 'Breaking') ? [{ rule: 'G-002', why: 'shares tables' }] : [], subjects: about(prompt, 'Hidden subject') ? ['paid-service'] : [], problems: [],
    }),
    conflicts: () => ({ conflicts: [{ adrs: ['ADR-0007', 'ADR-0008'], why: 'two buses' }] }),
  })
  for (const reason of [/No rule covers it/, /Breaks G-002: shares tables/, /Touches security/, /Touches paid-service/, /G-003 says to ask you/, /Contradicts ADR-0008: two buses/, /Contradicts ADR-0007: two buses/, /You asked to see it/])
    assert.match(text, reason)
  assert.match(text, /10 of 11 decisions needed you/)
  assert.match(adr(1).text, /accepted_by: guardrails/)
  for (let n = 2; n <= 9; n++) assert.match(adr(n).text, /accepted_by: owner/)
}, { guardrails: rules }))

test('decisions that do not depend on each other are written at once, the others in order', () => project(async ({ plan }) => {
  let [now, most] = [0, 0]
  const order: string[] = []
  await plan(['A shop'], ['y', '', 'y'], {
    decisions: () => ({ decisions: ['one', 'two', 'three', 'last'].map((key) => ({ key, title: key, question: '?', dependsOn: key === 'last' ? ['one', 'two', 'three'] : [] })) }),
    adr: async (prompt) => {
      most = Math.max(most, ++now)
      order.push(prompt.match(/<decision>\n(\w+)/)![1])
      // Meets the others here, so that nothing depends on the clock.
      if (order.length <= 3) while (order.length < 3) await new Promise((next) => setImmediate(next))
      now--
      if (order.at(-1) === 'last') assert.match(prompt, /<accepted-decisions>[^]*ADR-0003/)
      return usual.adr('')
    },
  })
  assert.equal(most, 3)
  assert.equal(order.at(-1), 'last')
}, { guardrails: rules }))

test('a plan stops at any question and goes on from there', () => project(async ({ repo, plan, seen, adr }) => {
  assert.match(await plan(['A shop'], [undefined]), /plan resume/)
  assert.equal(findRecord(repo, 'PRD-0001').status, 'draft')
  // Without guardrails everything reaches the owner. A change goes back to the author and is reviewed by the owner again.
  await plan(['resume'], ['y', '', ''])
  assert.equal(adr(1).status, 'proposed')
  let changed = false
  await plan(['resume'], ['Use queues', 'y', 'y', 'y'], { adr: (prompt) => ((changed = /<changes>\nUse queues/.test(prompt)), usual.adr('')) })
  assert.ok(changed)
  assert.equal(adr(2).status, 'accepted')
  assert.equal(seen.filter((step) => step === 'architect interview').length, 1)
  assert.equal(seen.filter((step) => step === 'architect adr').length, 3)
  await assert.rejects(plan(['resume'], []), /No unfinished plan/)
}))

test('it can start from a PRD, from decisions or from a list of features', () => project(async ({ repo, plan, put, adr }) => {
  const quiet: Answers = { decisions: () => ({ decisions: [] }), features: () => ({ features: [{ id: 'all', title: 'All', requirement: 'All.', from: ['R1', 'R2'] }] }) }
  put('list.md', '- orders\n- payments')
  assert.match(await plan(['--features', join(repo, 'list.md')], ['y', '', 'y'], { ...quiet, interview: (prompt) => (assert.match(prompt, /- orders\n- payments/), usual.interview('')) }), /no architecture decision/)
  await plan(['--prd', 'PRD-0001'], ['', 'y'], { ...quiet, interview: () => assert.fail('the PRD is already approved') })
  assert.ok(existsSync(join(repo, '.project/roadmaps/PRD-0001-2.yaml')), 'an earlier roadmap is never replaced')
  await recordMain(repo, templates, ['new', 'adr', 'Bus'], async () => '', () => {})
  await plan(['--adr', 'ADR-0001'], ['y', '', 'y', 'y'], quiet)
  assert.equal(adr(1).status, 'accepted')
  assert.deepEqual(readRoadmap(readFileSync(join(repo, '.project/roadmaps/PRD-0002.yaml'), 'utf8')).adrs, ['ADR-0001'])
  await assert.rejects(plan(['An idea', '--prd', 'PRD-0001'], []), /Start from one thing/)
}))

test('guardrails can be drafted from principles, or be a skill that only its author edits', () => project(async ({ repo, plan, put, adr }) => {
  await plan(['A shop'], ['y', 'Events everywhere', 'y', '', 'y'], { rules: (prompt) => (assert.match(prompt, /Events everywhere/), { text: rules }) })
  assert.equal(readGuardrails(repo, '.project/guardrails.md').rules.length, 3)

  put('.claude/skills/design/SKILL.md', '# Design\nSee the rules.')
  put('.claude/skills/design/rules.md', rules)
  assert.match(await plan(['guardrails', '.claude/skills/design'], ['y']), /Approved/)
  assert.equal(adr(1).status, 'accepted', 'the same rules in another place change nothing')
  put('.claude/skills/design/rules.md', rules.replace('Services talk', 'All services talk'))
  assert.match(await plan(['guardrails'], ['y']), /ADR-0001 is proposed again/)
  put('.claude/skills/design/rules.md', rules)
  assert.match(await plan(['Another idea'], ['y', 'shorter']), /yourself, then resume/)
  symlinkSync('/etc/hostname', join(repo, '.claude/skills/design/link.md'))
  assert.throws(() => readGuardrails(repo, '.claude/skills/design'), /is a link/)
}))

test('rules that cannot be read are refused instead of ignored', () => {
  assert.throws(() => parseRules('Be good.'), /No rules found/)
  assert.throws(() => parseRules('### G-001 — No level'), /Cannot read the rule/)
  assert.throws(() => parseRules('### G-001 (required) — A\n### G-001 (forbidden) — B'), /Two rules/)
})

test('a feature list that misses a requirement goes back once, and then the owner is told', () => project(async ({ plan }) => {
  let calls = 0
  const text = await plan(['A shop'], ['y', '', 'y'], {
    decisions: () => ({ decisions: [] }),
    features: (prompt) => (calls++ && assert.match(prompt, /No feature covers R2/), { features: [{ id: 'orders', title: 'Orders', requirement: 'Build.', from: ['R1'] }] }),
  })
  assert.equal(calls, 2)
  assert.match(text, /No feature covers these requirements: R2/)
}))

test('advisers are heard on the PRD and on the features', () => project(async ({ plan, seen }) => {
  await plan(['A shop'], ['y', '', 'y'], {
    decisions: () => ({ decisions: [] }), advise: () => 'Think of refunds.',
    revise: (prompt) => (assert.match(prompt, /## product-owner\nThink of refunds/), { body: prdBody }),
    features: (prompt) => (assert.match(prompt, /Think of refunds/), { features: [{ id: 'all', title: 'All', requirement: 'All.', from: ['R1', 'R2'] }] }),
  })
  assert.equal(seen.filter((step) => step === 'product-owner advise').length, 2)
}, { roles: { 'product-owner': '---\npurpose: P\nsteps: [advise]\n---\nYou are the owner.' } }))

test('unusable answers and failures pause the plan, and the spending limit holds', () => project(async ({ plan, seen }) => {
  assert.match(await plan(['A shop'], [], { interview: () => 'Sorry, no.' }), /no usable answer three times/)
  assert.equal(seen.length, 3)
  assert.match(await plan(['resume'], [], { interview: () => { throw new StepError('out of turns', { kind: 'stopped' }) } }), /out of turns/)
  assert.match(await plan(['resume'], [], { interview: () => { throw Error('down') } }), /down/)
  // Three answers cost $0.03. The three failed calls count as the $0.10 set aside for each.
  assert.match(await plan(['resume'], [], {}), /spending limit of \$0.4 is reached/)
}, { roadmap: { budgetUsd: 0.4 } }))
