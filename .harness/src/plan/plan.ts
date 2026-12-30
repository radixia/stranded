// From an idea to an approved roadmap file. Agents ask, draft and review. A person approves the PRD, the
// guardrails, the feature list, and every decision that the guardrails do not cover.
import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stringify } from 'yaml'
import { z } from 'zod'
import { configure, dir, placesOf, roadmapSettings, type Config, type Settings } from '../config.js'
import { head, hold } from '../git.js'
import { adrId, findRecord, newRecord, prdId, readable, recordFiles, setHeader, settle, writeRecord } from '../planning.js'
import { StepError, redact } from '../process.js'
import { Checkouts, Limit } from '../roadmap/checkout.js'
import { type Worker } from '../roadmap/engine.js'
import { hidden, plain, readRoadmap } from '../roadmap/model.js'
import { approveGuardrails, findGuardrails, format, isApproved, parseRules, subjects, type Guardrails } from './guardrails.js'

export const planUsage = `stranded plan "idea" | --brief FILE | --prd PRD-0001 | --adr ADR-0001 | --features FILE
              [--guardrails PATH] [--repo PATH] [--profile NAME]
stranded plan resume [PLAN]
stranded plan guardrails [PATH]     Approve your design rules after changing them`

// `ask` returns undefined when the input is closed.
export type Owner = { ask: (question: string) => Promise<string | undefined>; show: (text: string) => void }
export class Pause extends Error {}

const words = (max: number) => z.string().trim().min(1).max(max).refine((text) => !hidden(text), 'remove control and invisible characters')
const line = (max: number) => words(max).refine((text) => !/[\n\t]/.test(text), 'use one line')
const body = words(100_000).refine((text) => text.startsWith('## '), 'start with the first "## " heading of the template, without the header or the title')
const requirements = (text: string) => [...text.matchAll(/^[-*] \**(R\d+)\b/gm)].map((found) => found[1])
const prdBody = body.refine((text) => {
  const ids = requirements(text.split(/^## Requirements\s*$/m)[1]?.split(/^## /m)[0] ?? '')
  return ids.length && new Set(ids).size === ids.length
}, 'under "## Requirements", write each one as "- R1 — text" with its own number')
const interview = z.union([
  z.strictObject({ question: words(2000), why: words(2000), recommendation: words(2000) }),
  z.strictObject({ title: line(150), body: prdBody }),
])
const decisionList = z.strictObject({
  decisions: z.array(z.strictObject({
    key: z.string().regex(/^[a-z][a-z0-9-]{0,40}$/), title: line(150), question: words(4000), dependsOn: z.array(z.string()).default([]),
  })).max(200),
}).superRefine(({ decisions }, context) => {
  const problem = (message: string) => void context.addIssue({ code: 'custom', message })
  const keys = new Set(decisions.map((d) => d.key))
  if (keys.size !== decisions.length) problem('give each decision its own key')
  for (const d of decisions) for (const key of d.dependsOn) if (!keys.has(key)) problem(d.key + ' depends on unknown ' + key)
  const open = new Map(decisions.map((d) => [d.key, d.dependsOn]))
  for (let moved = true; moved; ) {
    moved = false
    for (const [key, needs] of open) if (!needs.some((need) => open.has(need))) moved = open.delete(key)
  }
  if (open.size) problem('circular dependency between ' + [...open.keys()].join(', '))
})
const ruleId = z.string().regex(/^G-\d{3,}$/)
const draft = z.strictObject({ body, rules: z.array(ruleId), subjects: z.array(z.enum(subjects)) })
const review = z.strictObject({
  covered: z.array(ruleId), breaks: z.array(z.strictObject({ rule: ruleId, why: words(2000) })),
  subjects: z.array(z.enum(subjects)), problems: z.array(words(2000)),
})
const conflicts = z.strictObject({ conflicts: z.array(z.strictObject({ adrs: z.array(z.string().regex(adrId)).min(2), why: words(2000) })) })
const featureList = z.strictObject({
  features: z.array(z.strictObject({ id: z.string(), title: z.string(), requirement: z.string(), dependsOn: z.array(z.string()).default([]), from: z.array(z.string()).min(1) })).min(1).max(2000),
})
const rulesDraft = z.strictObject({ text: words(100_000).refine((text) => {
  try {
    return !!parseRules(text)
  } catch {
    return false
  }
}, format) })

type Decision = {
  key: string; title: string; question: string; dependsOn: string[]
  // `mine`: the owner wants to see it whatever the rules say.
  mine?: boolean; adr?: { id: string; path: string }; claim?: z.infer<typeof draft>; review?: z.infer<typeof review>; compared?: boolean
  clashes: string[]; feedback: string[]; accepted?: 'guardrails' | 'owner'
}
type State = {
  v: 1; id: string; repo: string
  start: { kind: 'idea' | 'prd' | 'adrs' | 'features'; text: string }
  guardrails?: string | false
  talk: { question: string; answer: string }[]; written?: boolean
  prd?: { id: string; path: string }
  given: string[]; decisions?: Decision[]; chosen?: boolean
  features?: z.infer<typeof featureList>['features']; featureFeedback: string[]; roadmap?: string
  // `calls` holds what each running call may cost, so that a crash does not forget it.
  spent: number; calls: Record<string, number>; done?: boolean
}
type Deps = { worker: Worker; owner: Owner; templates: string; folder?: string; backoffMs?: number }

const json = (text: string) => {
  const from = text.indexOf('{')
  const to = text.lastIndexOf('}')
  if (from < 0 || to < from) throw Error('there is no JSON object in the answer')
  return JSON.parse(text.slice(from, to + 1)) as unknown
}
const reply = 'Do not edit the checkout. Return only one JSON object, '
const quoted = (name: string, text: string) => '\n\n<' + name + '>\n' + text + '\n</' + name + '>'
const list = (items: string[]) => items.map((item) => '\n- ' + item).join('')

export class Planner {
  private readonly limits: Record<string, Limit>
  private cwd = ''
  private calls = 0
  constructor(private readonly config: Config, private readonly settings: Settings, readonly state: State, private readonly deps: Deps) {
    const { shared, own } = placesOf(settings)
    const all = new Limit(shared ?? 1)
    this.limits = Object.fromEntries(Object.entries(own).map(([id, n]) => [id, n === undefined ? all : new Limit(n)]))
    // A call that was running when the process died may have cost everything set aside for it.
    for (const cost of Object.values(state.calls)) state.spent += cost
    state.calls = {}
  }
  private get repo() { return this.config.repo }
  save() {
    const folder = this.deps.folder ?? join(dir, '.runs')
    const path = join(folder, 'plan-' + this.state.id, 'plan.json')
    mkdirSync(join(path, '..'), { recursive: true })
    writeFileSync(path + '.new', JSON.stringify(this.state, null, 2), { mode: 0o600 })
    renameSync(path + '.new', path)
  }

  // One call to an agent that reads and never writes.
  private async call(role: string, kind: 'advise' | 'specify' | 'review', prompt: string): Promise<string> {
    const route = this.settings.routes[role][0]
    const { budgetUsd } = this.settings
    for (let fault = 0; ; fault++) {
      const outcome = await this.limits[role].run(async () => {
        const reserved = route.maxCost ?? route.cost ?? 0
        const running = Object.values(this.state.calls).reduce((sum, cost) => sum + cost, 0)
        if (budgetUsd !== undefined && this.state.spent + running + reserved > budgetUsd) throw new Pause('The spending limit of $' + budgetUsd + ' is reached')
        const key = String(++this.calls)
        this.state.calls[key] = reserved
        this.save()
        let cost: number | undefined
        const price = (usage?: { inputTokens: number; outputTokens: number; costUsd?: number }) =>
          usage?.costUsd ?? (usage && !usage.inputTokens && !usage.outputTokens ? 0
            : usage && route.price ? (usage.inputTokens * route.price.input + usage.outputTokens * route.price.output) / 1e6 : undefined)
        try {
          const { output, usage } = await this.deps.worker(role, route, this.cwd, prompt, ['plan'])
          cost = price(usage)
          return { output }
        } catch (error) {
          cost = error instanceof StepError ? price(error.usage) : undefined
          return { error }
        } finally {
          delete this.state.calls[key]
          this.state.spent += cost ?? reserved
          this.save()
        }
      })
      if ('output' in outcome) return outcome.output!
      const { error } = outcome
      const message = redact(plain(error instanceof Error ? error.message : String(error))).slice(0, 500)
      if ((error instanceof StepError && error.kind === 'stopped') || fault >= this.settings.faults) throw new Pause('The ' + role + ' (' + kind + ') failed: ' + message)
      await sleep(Math.max(error instanceof StepError ? (error.retryAfterMs ?? 0) : 0, Math.min(60_000, (this.deps.backoffMs ?? 1000) * 2 ** fault)))
    }
  }
  private async answer<S extends z.ZodType>(role: string, kind: 'specify' | 'review', prompt: string, schema: S): Promise<z.infer<S>> {
    let problem = ''
    for (let attempt = 0; attempt < 3; attempt++) {
      const text = await this.call(role, kind, prompt + (problem && '\n\nYour last answer could not be used: ' + problem))
      try {
        return schema.parse(json(plain(text)))
      } catch (error) {
        problem = error instanceof z.ZodError ? error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ').slice(0, 2000) : (error as Error).message
      }
    }
    throw new Pause('The ' + role + ' gave no usable answer three times: ' + problem)
  }
  private async advice(what: string) {
    const advisers = Object.values(this.settings.roles).filter((role) => role.steps.includes('advise'))
    const texts = await Promise.all(advisers.map(async ({ id }) =>
      '## ' + id + '\n' + redact(plain(await this.call(id, 'advise', 'Return just your points as Markdown, at most one page. Do not edit the checkout. ' + what))).slice(0, 20_000)))
    return texts.length ? quoted('advice-from-other-roles', texts.join('\n\n')) : ''
  }
  private async ask(question: string) {
    this.save()
    const answer = await this.deps.owner.ask(question)
    if (answer === undefined || answer.trim() === '/stop') throw new Pause('Stopped here')
    return answer.trim()
  }
  // true for yes, or the change to make. Nothing at all means later.
  private async decide(question: string) {
    const answer = await this.ask(question + '\n[y] yes   [Enter] stop here for now   or write what to change: ')
    if (!answer) throw new Pause('Stopped here')
    return /^(?:y|yes)$/i.test(answer) || answer
  }
  private read(id: string) {
    return findRecord(this.repo, id)
  }
  private template(kind: 'prd' | 'adr') {
    return quoted('template', newRecord(this.repo, this.deps.templates, kind, 'Title').text.replace(/^---[^]*?\n---\n\s*# .*\n+/, ''))
  }
  private readonly source = () => quoted('source', this.state.start.text)

  async run() {
    // Agents read the last commit. The records of this plan are not in it yet, so prompts carry them.
    const base = await head(this.repo).catch(() => {
      throw Error('The project needs a first commit')
    })
    const checkouts = new Checkouts(this.repo, 'plan-' + this.state.id)
    await checkouts.clear()
    return checkouts.use('plan', base, async (cwd) => {
      this.cwd = cwd
      await this.prd()
      const rules = await this.rules()
      await this.decisions(rules)
      await this.features()
      this.state.done = true
      this.save()
      return this.report()
    })
  }

  private async prd() {
    const { state } = this
    while (!state.prd) {
      const last = state.written || state.talk.length >= 20
      const found = await this.answer('architect', 'specify',
        'You help the owner of a product turn a ' + (state.start.kind === 'idea' ? 'brief' : state.start.kind === 'adrs' ? 'set of architecture decisions' : 'list of features') +
          ' into a product requirements document (PRD). ' +
          (state.start.kind === 'idea' ? 'Challenge the idea: look for the real problem, what is missing and what could be left out.'
            : 'The owner already has what is in <source>. Write a short PRD that explains it, and ask only what you cannot do without.') +
          (last ? ' Write the PRD now.' : ' Ask one question at a time, the one whose answer changes the most. Do not ask what the repository answers. Write the PRD once nothing important is open.') +
          ' Mark everything you assumed with "Assumption:". Use the language of the owner. ' + reply +
          (last ? '' : 'either {"question","why","recommendation"} or ') + '{"title","body"}. The body follows the template from its first "## " heading.' +
          this.source() + this.template('prd') +
          (state.talk.length ? quoted('answers', state.talk.map((t) => 'Q: ' + t.question + '\nA: ' + t.answer).join('\n\n')) : ''),
        last ? interview.options[1] : interview)
      if ('question' in found) {
        const answer = await this.ask('\n' + found.question + '\nWhy it matters: ' + found.why + '\nRecommendation: ' + found.recommendation +
          '\n[Enter] accept the recommendation   [/write] write the PRD now   [/stop] continue later\n> ')
        if (answer === '/write') state.written = true
        else state.talk.push({ question: found.question, answer: answer || 'Yes, as you recommend: ' + found.recommendation })
        continue
      }
      const made = newRecord(this.repo, this.deps.templates, 'prd', found.title, state.given)
      writeRecord(this.repo, made.path, made.text.replace(/(\n# .*\n)[^]*$/, (_, title) => title + '\n' + found.body + '\n'))
      state.prd = { id: made.id, path: made.path }
      this.save()
      await this.advise()
    }
    for (;;) {
      const prd = this.read(state.prd.id)
      if (['approved', 'delivered'].includes(prd.status)) return
      if (!['draft', 'in-review'].includes(prd.status)) throw Error(prd.id + ' is ' + prd.status)
      this.deps.owner.show('\n' + readable(prd.text))
      const decision = await this.decide('Approve ' + prd.id + ', in ' + prd.path + '?')
      if (decision === true) settle(this.repo, prd)
      else await this.revise(decision)
    }
  }
  private async advise() {
    const advice = await this.advice('A product requirements document has just been drafted. Say what your role would change in it.' + quoted('prd', this.read(this.state.prd!.id).text))
    if (advice) await this.revise('Take up what is right in this advice, and leave the rest. The owner has not seen it.' + advice)
  }
  private async revise(change: string) {
    const prd = this.read(this.state.prd!.id)
    const found = await this.answer('architect', 'specify', 'Revise this product requirements document as asked, and change nothing else. ' + reply +
      '{"body"}, starting at the first "## " heading.' + quoted('prd', prd.text) + quoted('change', change), z.strictObject({ body: prdBody }))
    writeRecord(this.repo, prd.path, prd.text.replace(/(\n# .*\n)[^]*$/, (_, title) => title + '\n' + found.body + '\n'), 'w')
  }

  private async rules(): Promise<Guardrails | undefined> {
    const { state } = this
    if (state.guardrails === false) return undefined
    let found = findGuardrails(this.repo, state.guardrails)
    if (!found) {
      const principles = await this.ask('\nThis project has no design guardrails. With them, agents settle the decisions your rules cover, and only the others reach you.\n' +
        'Describe your design principles, or press Enter to decide everything yourself.\n> ')
      if (!principles) {
        state.guardrails = false
        this.save()
        return undefined
      }
      const { text } = await this.answer('architect', 'specify',
        'Write the design guardrails of this product from the principles of its owner and from the decisions already accepted. Each rule must let somebody else judge a decision. ' +
          'Add nothing the owner did not say or decide. ' + format + ' Under it, say what the rule means, where it applies and give an example. ' + reply + '{"text"} with the whole Markdown document.' +
          quoted('principles', principles) + this.accepted(), rulesDraft)
      writeRecord(this.repo, '.project/guardrails.md', text + '\n')
      found = findGuardrails(this.repo)!
    }
    for (; !isApproved(this.repo, found); found = findGuardrails(this.repo, found.path)!) {
      this.deps.owner.show('\n' + found.text)
      const decision = await this.decide('Approve these ' + found.rules.length + ' rules, in ' + found.path + '? Agents may then decide what they cover.')
      if (decision === true) approveGuardrails(this.repo, found)
      // Somebody wrote a skill with care. Only its author edits it.
      else if (statSync(join(this.repo, found.path)).isDirectory()) throw new Pause('Change the files in ' + found.path + ' yourself, then resume')
      else {
        const { text } = await this.answer('architect', 'specify', 'Revise these design guardrails as asked, and change nothing else. ' + format + ' ' + reply + '{"text"} with the whole document.' +
          quoted('guardrails', found.text) + quoted('change', decision), rulesDraft)
        writeRecord(this.repo, found.path, text + '\n', 'w')
      }
    }
    state.guardrails = found.path
    this.save()
    return found
  }
  private accepted(except: string[] = []) {
    const texts = recordFiles(this.repo, 'adr').map((path) => this.read(path.match(/ADR-\d+/)![0])).filter((adr) => adr.status === 'accepted' && !except.includes(adr.id))
    return texts.length ? quoted('accepted-decisions', texts.map((adr) => adr.text).join('\n\n')) : ''
  }

  private async decisions(rules?: Guardrails) {
    const { state, deps: { owner } } = this
    const prd = this.read(state.prd!.id)
    if (!state.decisions) {
      const found = await this.answer('architect', 'specify',
        'List the architecture decisions this PRD needs and that are neither accepted yet nor settled by the code: choices that are expensive to change later. An empty list is a good answer if there are none. ' +
          'Let one depend on another only if its answer changes the options. ' + reply + '{"decisions":[{"key","title","question","dependsOn":[keys]}]}.' +
          quoted('prd', prd.text) + this.accepted() + (rules ? quoted('guardrails', rules.text) : ''), decisionList)
      const open = state.given.filter((id) => this.read(id).status === 'proposed')
      state.decisions = [
        // The owner came with these. They still need a decision.
        ...open.map((id): Decision => {
          const { path, text } = this.read(id)
          return { key: id.toLowerCase(), title: text.match(/^# (.*)$/m)?.[1] ?? id, question: 'Given by the owner', dependsOn: [], mine: true, adr: { id, path }, compared: true, clashes: [], feedback: [] }
        }),
        ...found.decisions.map((d): Decision => ({ ...d, clashes: [], feedback: [] })),
      ]
      this.save()
    }
    const all = state.decisions
    const fresh = all.filter((d) => !d.adr)
    if (!state.chosen && fresh.length) {
      owner.show('\nDecisions to make:' + fresh.map((d, i) => '\n' + (i + 1) + '. ' + d.title + (d.dependsOn.length ? ' (after ' + d.dependsOn.map((key) => all.find((o) => o.key === key)!.title).join(', ') + ')' : '')).join(''))
      const mine = rules ? await this.ask('Agents now write them, at the same time where none depends on another. Those within your guardrails are accepted without you.\n' +
        '[Enter] go on   or the numbers you want to see in any case, such as 1 3: ') : ''
      for (const n of mine.split(/[\s,]+/).filter(Boolean)) {
        if (!fresh[Number(n) - 1]) throw new Pause('There is no decision ' + n)
        fresh[Number(n) - 1].mine = true
      }
    }
    state.chosen = true
    for (let open; (open = all.filter((d) => !d.accepted)).length; ) {
      const ready = open.filter((d) => d.dependsOn.every((key) => all.find((o) => o.key === key)!.accepted))
      const results = await Promise.allSettled(ready.map((d) => this.write(d, prd.text, rules)))
      const failed = results.find((r) => r.status === 'rejected')
      if (failed) throw failed.reason
      await this.compare(ready)
      const waiting: { d: Decision; reasons: string[] }[] = []
      for (const d of ready) {
        const reasons = this.reasons(d, rules)
        if (reasons.length) waiting.push({ d, reasons })
        else {
          const adr = this.read(d.adr!.id)
          settle(this.repo, adr, {
            accepted_by: 'guardrails', guardrails: '"' + rules!.sha.slice(0, 12) + '"',
            rules: '{ ' + d.claim!.rules.map((id) => id + ': "' + rules!.rules.find((r) => r.id === id)!.sha + '"').join(', ') + ' }',
          })
          d.accepted = 'guardrails'
          this.save()
          owner.show('✓ ' + adr.id + ' ' + d.title + ', within ' + d.claim!.rules.join(', '))
        }
      }
      if (waiting.length) owner.show('\n' + waiting.length + ' of ' + ready.length + ' decisions need you:' + list(waiting.map(({ d }) => d.adr!.id + ' ' + d.title)))
      for (const { d, reasons } of waiting) {
        const adr = this.read(d.adr!.id)
        // It may have been accepted by hand, or just before a crash.
        if (adr.status !== 'accepted') {
          owner.show('\n' + readable(adr.text) + '\nWhy it reached you:' + list(reasons))
          const decision = await this.decide('Accept ' + adr.id + '?')
          if (decision !== true) {
            Object.assign(d, { mine: true, claim: undefined, review: undefined, compared: false, clashes: [] })
            d.feedback.push(decision)
            this.save()
            continue
          }
          settle(this.repo, adr, { accepted_by: 'owner' })
        }
        d.accepted = 'owner'
        this.save()
      }
    }
  }
  private async write(d: Decision, prd: string, rules?: Guardrails) {
    const { state } = this
    const settled = quoted('prd', prd) + (rules ? quoted('guardrails', rules.text) : '')
    // Brought by the owner and never sent back: there is nothing to write.
    if (d.compared && !d.claim && !d.review) return
    if (!d.claim) {
      const old = d.adr && existsSync(join(this.repo, d.adr.path)) ? this.read(d.adr.id).text : ''
      const claim = await this.answer('architect', 'specify',
        (old ? 'Revise this architecture decision record (ADR) as the owner asks.' : 'Write the architecture decision record (ADR) for one decision. Compare real options, recommend one and say what it costs.') +
          ' Name in "rules" the guardrails that settle it, or none if they leave it open. Never stretch a rule to cover it. ' +
          'Name in "subjects" those it touches: ' + subjects.join(', ') + '. ' + reply + '{"body","rules":[IDs],"subjects":[]}. The body follows the template from its first "## " heading.' +
          quoted('decision', d.title + '\n' + d.question) + settled + this.accepted() + this.template('adr') +
          (old && quoted('adr', old)) + (d.feedback.length ? quoted('changes', d.feedback.join('\n\n')) : ''), draft)
      // Nothing is awaited from here to the write, so that two decisions cannot take the same number.
      const made = d.adr ? { ...d.adr, text: old } : newRecord(this.repo, this.deps.templates, 'adr', d.title, [state.prd!.id])
      Object.assign(d, { adr: { id: made.id, path: made.path } })
      this.save()
      writeRecord(this.repo, made.path, made.text.replace(/(\n# .*\n)[^]*$/, (_, title) => title + '\n' + claim.body + '\n'), 'w')
      d.claim = claim
      this.save()
    }
    if (d.review || !rules) return
    d.review = await this.answer('reviewer', 'review',
      'Review this architecture decision record against the design guardrails. You did not write it. ' +
        'In "covered", name the rules that really settle this decision, and none that only sound similar. In "breaks", every rule it breaks. ' +
        'In "subjects", those it touches: ' + subjects.join(', ') + '. In "problems", what would make the decision wrong, such as a missing option or a false statement about the code. ' +
        reply + '{"covered":[],"breaks":[{"rule","why"}],"subjects":[],"problems":[]}.' + settled + quoted('adr', this.read(d.adr!.id).text), review)
    this.save()
  }
  private async compare(ready: Decision[]) {
    const fresh = ready.filter((d) => !d.compared)
    if (!fresh.length) return
    const ids = fresh.map((d) => d.adr!.id)
    const before = this.accepted(ids)
    if (fresh.length > 1 || before) {
      const found = await this.answer('reviewer', 'review', 'Find decisions that contradict each other. ' + reply + '{"conflicts":[{"adrs":[IDs],"why"}]}, with an empty list if there are none.' +
        quoted('new-decisions', fresh.map((d) => this.read(d.adr!.id).text).join('\n\n')) + before, conflicts)
      for (const { adrs, why } of found.conflicts) {
        const named = fresh.filter((d) => adrs.includes(d.adr!.id))
        for (const d of named.length ? named : fresh) d.clashes.push('Contradicts ' + adrs.filter((id) => id !== d.adr!.id).join(', ') + ': ' + why)
      }
    }
    for (const d of fresh) d.compared = true
    this.save()
  }
  // Why a decision needs the owner. None means that the guardrails accept it.
  private reasons(d: Decision, rules?: Guardrails) {
    const { claim, review } = d
    if (!rules) return ['There are no approved guardrails']
    if (!claim || !review) return ['You brought it']
    const reasons = d.feedback.length ? ['You asked for a change'] : d.mine ? ['You asked to see it'] : []
    const level = (id: string) => rules.rules.find((rule) => rule.id === id)?.level
    const covered = claim.rules.filter((id) => review.covered.includes(id) && level(id))
    if (!covered.length) reasons.push('No rule covers it')
    else if (covered.length < claim.rules.length) reasons.push('The reviewer does not agree that these rules cover it: ' + claim.rules.filter((id) => !covered.includes(id)).join(', '))
    for (const id of new Set([...claim.rules, ...review.covered])) if (level(id) === 'ask me') reasons.push(id + ' says to ask you')
    for (const { rule, why } of review.breaks) reasons.push('Breaks ' + rule + ': ' + why)
    const touched = new Set([...claim.subjects, ...review.subjects])
    if (touched.size) reasons.push('Touches ' + [...touched].join(', '))
    return [...reasons, ...review.problems, ...d.clashes]
  }

  private async features() {
    const { state, deps: { owner } } = this
    if (state.roadmap) return
    const prd = this.read(state.prd!.id)
    const adrs = [...new Set([...state.given, ...state.decisions!.map((d) => d.adr!.id)])]
    const needed = [...new Set(requirements(prd.text.split(/^## Requirements\s*$/m)[1]?.split(/^## /m)[0] ?? ''))]
    const records = quoted('prd', prd.text) + quoted('decisions', adrs.map((id) => this.read(id).text).join('\n\n'))
    const checked = featureList.superRefine(({ features }, context) => {
      const problem = (message: string) => void context.addIssue({ code: 'custom', message })
      try {
        readRoadmap(stringify({ name: 'Plan', features }))
      } catch (error) {
        problem(error instanceof z.ZodError ? error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ') : (error as Error).message)
      }
      for (const f of features) for (const id of f.from) if (![...needed, ...adrs].includes(id)) problem(f.id + ' comes from unknown ' + id)
    })
    const uncovered = () => needed.filter((id) => !state.features!.some((f) => f.from.includes(id)))
    const make = async (change: string, advice = '') => {
      state.features = (await this.answer('architect', 'specify',
        'Split this product into features that separate teams can build at the same time and land one by one. Each has one result that a person can observe. ' +
          'Let one depend on another only if it cannot be built without it, and cut the work so that chains stay short. ' +
          'The requirement of each says what to build, its acceptance criteria, and the interfaces and events it shares with others. "from" lists the requirements and ADRs it comes from. Cover every requirement. ' +
          (state.start.kind === 'features' ? 'The owner gave the list in <source>. Keep its features, and add only what they need. ' : '') +
          reply + '{"features":[{"id","title","requirement","dependsOn":[ids],"from":["R1","ADR-0001"]}]}. IDs use lowercase letters, digits and hyphens.' +
          records + (state.start.kind === 'features' ? this.source() : '') + advice +
          (change && quoted('current-list', JSON.stringify(state.features)) + quoted('changes', change)), checked)).features
      this.save()
    }
    if (!state.features) {
      await make('', await this.advice('The architect is about to split this product into features. Say what matters to your role.' + records))
      if (uncovered().length) await make('No feature covers ' + uncovered().join(', '))
    }
    for (;;) {
      owner.show('\n' + state.features!.map((f) => '--- ' + f.id + ': ' + f.title + '\nFrom ' + f.from.join(', ') + (f.dependsOn.length ? '. After ' + f.dependsOn.join(', ') : '') + '\n' + f.requirement).join('\n\n'))
      if (uncovered().length) owner.show('\nNo feature covers these requirements: ' + uncovered().join(', '))
      if (!state.decisions!.length && !state.given.length) owner.show('\nThe architect found no architecture decision to make.')
      const decision = await this.decide('Approve this list of ' + state.features!.length + ' features?')
      if (decision === true) break
      state.featureFeedback.push(decision)
      await make(state.featureFeedback.join('\n\n'))
    }
    const folder = '.project/roadmaps/'
    const name = (n: number) => folder + prd.id + (n > 1 ? '-' + n : '') + '.yaml'
    let n = 1
    while (existsSync(join(this.repo, name(n)))) n++
    writeRecord(this.repo, name(n), stringify({ name: prd.text.match(/^# (?:PRD-\d+ [—-] )?(.*)$/m)?.[1]?.slice(0, 200) ?? prd.id, prds: [prd.id], adrs, features: state.features }))
    state.roadmap = name(n)
    this.save()
  }
  private report() {
    const { state } = this
    const unseen = state.decisions!.filter((d) => d.accepted === 'guardrails')
    return [
      '\nPlan ' + state.id + ' is complete. Agents cost $' + state.spent.toFixed(2) + ', in part estimated if a runner reports no cost.',
      ...(state.decisions!.length ? [state.decisions!.length - unseen.length + ' of ' + state.decisions!.length + ' decisions needed you.'] : []),
      ...(unseen.length ? ['Accepted by your guardrails, without you:' + list(unseen.map((d) => d.adr!.id + ' ' + d.title)), 'Take one back with: stranded record reopen ' + unseen[0].adr!.id] : []),
      'Commit .project, then build with: stranded roadmap run ' + state.roadmap,
    ].join('\n')
  }
}

const planFile = (id: string, folder: string) => join(folder, 'plan-' + id, 'plan.json')
export async function planMain(args: string[], deps: (config: Config, settings: Settings) => Deps) {
  const given = [...args]
  const take = (flag: string) => {
    const found: string[] = []
    for (let i; (i = given.indexOf(flag)) >= 0; ) found.push(given.splice(i, 2)[1] ?? '')
    return found
  }
  const [briefs, prds, adrs, lists, rules] = ['--brief', '--prd', '--adr', '--features', '--guardrails'].map(take)
  if (!args.length || args.includes('--help')) return console.log(planUsage)
  const command = ['resume', 'guardrails'].includes(given[0]) ? given.shift() : undefined
  const config = configure(given)
  const settings = roadmapSettings(config)
  const using = deps(config, settings)
  const folder = using.folder ?? join(dir, '.runs')
  const { owner } = using
  if (command === 'guardrails') {
    const found = findGuardrails(config.repo, config.requirement || rules[0])
    if (!found) throw Error('No guardrails yet. ' + format)
    if (isApproved(config.repo, found)) return owner.show(found.path + ' is approved as it is')
    owner.show(found.text)
    if (!/^y(?:es)?$/i.test((await owner.ask('Approve these ' + found.rules.length + ' rules? [y/N] '))?.trim() ?? '')) return owner.show('Nothing was approved')
    approveGuardrails(config.repo, found)
    // Decisions that rest on a rule that changed or went are open again.
    for (const path of recordFiles(config.repo, 'adr')) {
      const adr = findRecord(config.repo, path.match(/ADR-\d+/)![0])
      if (adr.status !== 'accepted' || !adr.rules || Object.entries(adr.rules).every(([id, sha]) => found.rules.some((rule) => rule.id === id && rule.sha === sha))) continue
      writeRecord(config.repo, path, setHeader(adr.text, { status: 'proposed', decision_date: 'null', accepted_by: 'null' }), 'w')
      owner.show(adr.id + ' is proposed again, because a rule it rests on has changed')
    }
    return owner.show('Approved. Commit .project to use them')
  }
  if (settings.budgetUsd === undefined) throw Error('Set a spending limit first: budgetUsd, and a cost for every route, in the roadmap section of harness.yaml')
  let state: State
  if (command === 'resume') {
    const load = (id: string): State => JSON.parse(readFileSync(planFile(id, folder), 'utf8'))
    const all = existsSync(folder) ? readdirSync(folder).filter((name) => name.startsWith('plan-') && existsSync(join(folder, name, 'plan.json'))).map((name) => name.slice(5)) : []
    all.sort((a, b) => statSync(planFile(b, folder)).mtimeMs - statSync(planFile(a, folder)).mtimeMs)
    const id = config.requirement || all.find((name) => (({ done, repo }) => !done && repo === config.repo)(load(name)))
    if (!id || !all.includes(id)) throw Error(id ? 'Unknown plan ' + id : 'No unfinished plan for this project')
    state = load(id)
    if (state.repo !== config.repo) throw Error('Plan ' + id + ' belongs to ' + state.repo)
    if (state.done) return owner.show('Plan ' + id + ' is complete: ' + state.roadmap)
  } else {
    const sources = [config.requirement, ...briefs, ...prds, ...lists].filter(Boolean).length + (adrs.length ? 1 : 0)
    if (sources !== 1) throw Error('Start from one thing: an idea, a brief, a PRD, ADRs or a list of features\n' + planUsage)
    const file = (path: string) => readFileSync(resolve(process.env.INIT_CWD || process.cwd(), path), 'utf8')
    for (const id of prds) if (!prdId.test(id)) throw Error('Use an ID such as PRD-0001')
    for (const id of adrs) if (!adrId.test(id)) throw Error('Use an ID such as ADR-0001')
    const prd = prds[0] ? findRecord(config.repo, prds[0]) : undefined
    const start: State['start'] = prd ? { kind: 'prd', text: prd.text }
      : adrs.length ? { kind: 'adrs', text: adrs.map((id) => findRecord(config.repo, id).text).join('\n\n') }
      : lists[0] ? { kind: 'features', text: file(lists[0]) } : { kind: 'idea', text: briefs[0] ? file(briefs[0]) : config.requirement }
    if (!start.text.trim()) throw Error('The source is empty')
    state = {
      v: 1, id: randomBytes(4).toString('hex'), repo: config.repo, start, guardrails: rules[0] && relative(config.repo, resolve(config.repo, rules[0])),
      talk: [], prd: prd && { id: prd.id, path: prd.path }, given: adrs, featureFeedback: [], spent: 0, calls: {},
    }
  }
  mkdirSync(join(folder, 'plan-' + state.id), { recursive: true })
  const release = hold(join(folder, 'plan-' + state.id, 'lock'))
  if (!release) throw Error('Plan ' + state.id + ' is already open in another process')
  try {
    const planner = new Planner(config, settings, state, using)
    planner.save()
    owner.show(await planner.run())
  } catch (error) {
    if (!(error instanceof Pause)) owner.show('Everything up to here is kept. Continue with: stranded plan resume ' + state.id)
    else return owner.show('\n' + error.message + '. Continue with: stranded plan resume ' + state.id)
    throw error
  } finally {
    release()
  }
}
