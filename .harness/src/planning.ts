// The path to a build starts with decisions a person has approved: a product requirements document (PRD)
// and the architecture decision records (ADRs) it needs. Nothing is built without them unless asked to.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { git } from './git.js'

export const prdId = /^PRD-\d{4,}$/
export const adrId = /^ADR-\d{4,}$/
export const skip = '--skip-planning'
// Which design rules the owner approved, and the hash of each.
export const guardrailsRecord = '.project/guardrails.json'
export type Plan = { prds?: string[]; adrs?: string[] }
export type Kind = 'prd' | 'adr'
type Entry = { id: string; path: string; text: string; status: string; related: string[]; rules?: Record<string, string> }

const folder = (kind: Kind) => '.project/' + kind + 's'
const idOf = (path: string) => path.match(/^\.project\/(?:prds\/(PRD)|adrs\/(ADR))-(\d{4,})(?:-[^/]*)?\.md$/)
const header = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/

function read(path: string, text: string): Entry {
  const [, prd, adr, number] = idOf(path)!
  const id = (prd ?? adr) + '-' + number
  let fields: unknown
  try {
    fields = parse(text.match(header)?.[1] ?? '')
  } catch {
    // Reported below, with the path and without a parser's stack of details.
  }
  const { status, related = [], accepted_by, rules } = (fields ?? {}) as Record<string, unknown>
  if (typeof status !== 'string' || !Array.isArray(related)) throw Error(path + ' needs a header with a status and a list of related records')
  return { id, path, text, status, related: related.map(String), ...(accepted_by === 'guardrails' ? { rules: (rules ?? {}) as Record<string, string> } : {}) }
}

// An agent can pipe an answer. Only a person sits at a terminal.
export function needsTerminal(what: string) {
  if (!process.stdin.isTTY) throw Error(what + ' needs a terminal')
}

// The records of one commit. A file that is only in the working tree does not count as approved.
async function committed(repo: string, commit: string) {
  const list = await git(repo, 'ls-tree', '-r', '-z', '--name-only', commit, '--', folder('prd') + '/', folder('adr') + '/')
  const entries: Entry[] = []
  for (const path of list.split('\0').filter((name) => idOf(name)))
    entries.push(read(path, await git(repo, 'show', '--no-textconv', commit + ':' + path)))
  return entries
}

const hint =
  '\nCreate a record with stranded record new prd "Title" or stranded record new adr "Title" --for PRD-0001, ' +
  'agree on it, approve it with stranded record approve ID, and commit it. ' +
  'To build without approved records, pass ' + skip + '.'

// The approved records behind a build, PRDs first. Lists everything that is missing at once.
export async function approvedRecords(repo: string, commit: string, { prds = [], adrs }: Plan): Promise<string[]> {
  if (!prds.length) throw Error('Name the approved PRD this work comes from.' + hint)
  const entries = await committed(repo, commit)
  const problems: string[] = []
  const find = (id: string) => {
    const found = entries.filter((e) => e.id === id)
    if (found.length === 1) return found[0]
    problems.push(found.length ? id + ' has ' + found.length + ' files' : id + ' is not in the commit this build starts from')
  }
  // A decision the guardrails accepted stands only as long as the rules it names do.
  const saved = await git(repo, 'show', '--no-textconv', commit + ':' + guardrailsRecord).catch(() => '')
  const current = saved ? (JSON.parse(saved).rules as Record<string, string>) : {}
  const used = new Set<Entry>()
  for (const id of prds) {
    const prd = find(id)
    if (!prd) continue
    used.add(prd)
    if (!['approved', 'delivered'].includes(prd.status)) problems.push(id + ' is ' + prd.status + ', not approved')
    const linked = entries.filter((e) => adrId.test(e.id) && (e.related.includes(id) || prd.related.includes(e.id)))
    for (const adr of linked)
      if (adr.status === 'accepted') used.add(adr)
      else if (!['rejected', 'superseded'].includes(adr.status)) problems.push(adr.id + ' is ' + adr.status + ', and ' + id + ' depends on that decision')
    // An empty list says that a person looked and found nothing to decide.
    if (!adrs && !linked.some((adr) => adr.status === 'accepted'))
      problems.push(id + ' has no accepted ADR. If it needs no architecture decision, write adrs: [] in the roadmap or pass --no-adr')
  }
  for (const id of adrs ?? []) {
    const adr = find(id)
    if (!adr) continue
    used.add(adr)
    if (adr.status !== 'accepted' && !problems.some((p) => p.startsWith(id + ' is '))) problems.push(id + ' is ' + adr.status + ', not accepted')
  }
  for (const { id, rules } of used)
    if (rules && (!Object.keys(rules).length || Object.entries(rules).some(([rule, sha]) => current[rule] !== sha)))
      problems.push(id + ' was accepted by guardrails that have changed since. Look at it again: stranded record reopen ' + id)
  if (problems.length) throw Error('The plan is not approved yet:\n- ' + problems.join('\n- ') + hint)
  return [...used].map((e) => e.path)
}

export const recordUsage = `stranded record new prd "Title"
stranded record new adr "Title" [--for PRD-0001]
stranded record approve ID     Shows the record and asks you
stranded record reopen ADR-0001     Takes back an accepted decision`

const today = () => new Date().toISOString().slice(0, 10)
export const readable = (text: string) => text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '')
export function recordFiles(repo: string, kind: Kind) {
  const path = join(repo, folder(kind))
  return existsSync(path) ? readdirSync(path).map((name) => folder(kind) + '/' + name).filter((name) => idOf(name)) : []
}
export function findRecord(repo: string, id: string): Entry {
  const found = recordFiles(repo, prdId.test(id) ? 'prd' : 'adr').filter((path) => idOf(path)![3] === id.slice(4))
  if (found.length !== 1) throw Error('Expected one file for ' + id + ', found ' + found.length)
  return read(found[0], readFileSync(join(repo, found[0]), 'utf8'))
}
export function setHeader(text: string, fields: Record<string, string>) {
  let [whole] = text.match(header)!
  const rest = text.slice(whole.length)
  for (const [key, value] of Object.entries(fields)) {
    const line = new RegExp('^' + key + ':.*$', 'm')
    whole = line.test(whole) ? whole.replace(line, () => key + ': ' + value) : whole.replace(/\n---(\r?\n|$)$/, (end) => '\n' + key + ': ' + value + end)
  }
  return whole + rest
}
// A new record from the project's template, without writing it.
export function newRecord(repo: string, templates: string, kind: Kind, title: string, related: string[] = []) {
  const number = recordFiles(repo, kind).reduce((most, path) => Math.max(most, Number(idOf(path)![3])), 0) + 1
  const id = kind.toUpperCase() + '-' + String(number).padStart(4, '0')
  const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-|-$/g, '')
  if (!slug) throw Error('Use a title containing letters or digits.')
  const own = join(repo, '.project/templates', kind + '.md')
  const template = readFileSync(existsSync(own) ? own : join(templates, kind + '.md'), 'utf8')
  const values: Record<string, string> = { id, title, date: today() }
  let text = template.replace(/{{(id|title|date)}}/g, (_, key) => values[key])
  if (related.length) text = setHeader(text, { related: '[' + related.join(', ') + ']' })
  return { id, path: folder(kind) + '/' + id + '-' + slug + '.md', text }
}
export function writeRecord(repo: string, path: string, text: string, flag = 'wx') {
  mkdirSync(join(repo, path, '..'), { recursive: true })
  writeFileSync(join(repo, path), text, { flag })
}
// `text` is what the person, or the reviewer, looked at. Somebody may have changed the file since.
export function settle(repo: string, { id, path, text }: { id: string; path: string; text: string }, fields: Record<string, string> = {}) {
  if (readFileSync(join(repo, path), 'utf8') !== text) throw Error(id + ' changed while you were reading it. Nothing was approved')
  const adr = adrId.test(id)
  writeRecord(repo, path, setHeader(text, adr ? { status: 'accepted', decision_date: '"' + today() + '"', ...fields } : { status: 'approved', ...fields }), 'w')
}

export async function recordMain(
  repo: string, templates: string, args: string[],
  ask: (question: string) => Promise<string>, show: (text: string) => void = console.log,
) {
  const [action, ...rest] = args
  if (action === 'new') {
    const [kind, ...words] = rest
    const at = words.indexOf('--for')
    const parent = at < 0 ? undefined : words.splice(at, 2)[1] ?? ''
    const title = words.join(' ').trim()
    if ((kind !== 'prd' && kind !== 'adr') || !title || /[\r\n]/.test(title) || (parent !== undefined && (kind !== 'adr' || !prdId.test(parent))))
      throw Error(recordUsage)
    if (parent) findRecord(repo, parent)
    const { path, text } = newRecord(repo, templates, kind, title, parent ? [parent] : [])
    writeRecord(repo, path, text)
    return show(path)
  }
  if (action === 'approve' && rest.length === 1 && (prdId.test(rest[0]) || adrId.test(rest[0]))) {
    const found = findRecord(repo, rest[0])
    const { id, status, text, path } = found
    const from = prdId.test(id) ? ['draft', 'in-review'] : ['proposed']
    if (!from.includes(status)) throw Error(id + ' is ' + status + '. Only ' + from.join(' or ') + ' can be approved')
    show(readable(text))
    if ((await ask('Approve ' + id + '? [y/N] ')).trim().toLowerCase() !== 'y') return show(id + ' stays ' + status)
    settle(repo, found, adrId.test(id) ? { accepted_by: 'owner' } : {})
    return show(id + ' is ' + (adrId.test(id) ? 'accepted' : 'approved') + '. Commit ' + path + ' to use it')
  }
  if (action === 'reopen' && rest.length === 1 && adrId.test(rest[0])) {
    const { id, status, text, path } = findRecord(repo, rest[0])
    if (status !== 'accepted') throw Error(id + ' is ' + status + ', not accepted')
    writeRecord(repo, path, setHeader(text, { status: 'proposed', decision_date: 'null', accepted_by: 'null' }), 'w')
    return show(id + ' is proposed again. Commit ' + path + ' to stop builds that depend on it')
  }
  throw Error(recordUsage)
}
