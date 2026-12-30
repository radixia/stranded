// The path to a build starts with decisions a person has approved: a product requirements document (PRD)
// and the architecture decision records (ADRs) it needs. Nothing is built without them unless asked to.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { parse } from 'yaml'
import { git } from './git.js'

export const prdId = /^PRD-\d{4,}$/
export const adrId = /^ADR-\d{4,}$/
export const skip = '--skip-planning'
export type Plan = { prds?: string[]; adrs?: string[] }
type Kind = 'prd' | 'adr'
type Entry = { id: string; path: string; text: string; status: string; related: string[] }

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
  const { status, related = [] } = (fields ?? {}) as Record<string, unknown>
  if (typeof status !== 'string' || !Array.isArray(related)) throw Error(path + ' needs a header with a status and a list of related records')
  return { id, path, text, status, related: related.map(String) }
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
  if (problems.length) throw Error('The plan is not approved yet:\n- ' + problems.join('\n- ') + hint)
  return [...used].map((e) => e.path)
}

export const recordUsage = `stranded record new prd "Title"
stranded record new adr "Title" [--for PRD-0001]
stranded record approve ID     Shows the record and asks you`

export async function recordMain(
  repo: string, templates: string, args: string[],
  ask: (question: string) => Promise<string>, show: (text: string) => void = console.log,
) {
  const [action, ...rest] = args
  const files = (kind: Kind) => {
    const path = join(repo, folder(kind))
    return existsSync(path) ? readdirSync(path).map((name) => folder(kind) + '/' + name).filter((name) => idOf(name)) : []
  }
  if (action === 'new') {
    const [kind, ...words] = rest
    const at = words.indexOf('--for')
    const parent = at < 0 ? undefined : words.splice(at, 2)[1] ?? ''
    const title = words.join(' ').trim()
    if ((kind !== 'prd' && kind !== 'adr') || !title || /[\r\n]/.test(title) || (parent !== undefined && (kind !== 'adr' || !prdId.test(parent))))
      throw Error(recordUsage)
    if (parent && files('prd').filter((path) => idOf(path)![3] === parent.slice(4)).length !== 1) throw Error('There is no single file for ' + parent)
    const number = files(kind).reduce((most, path) => Math.max(most, Number(idOf(path)![3])), 0) + 1
    const id = kind.toUpperCase() + '-' + String(number).padStart(4, '0')
    const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-|-$/g, '')
    if (!slug) throw Error('Use a title containing letters or digits.')
    const own = join(repo, '.project/templates', kind + '.md')
    const template = readFileSync(existsSync(own) ? own : join(templates, kind + '.md'), 'utf8')
    const values: Record<string, string> = { id, title, date: new Date().toISOString().slice(0, 10) }
    let text = template.replace(/{{(id|title|date)}}/g, (_, key) => values[key])
    if (parent) text = text.replace(/^related: \[\]$/m, 'related: [' + parent + ']')
    const path = join(repo, folder(kind), id + '-' + slug + '.md')
    mkdirSync(join(repo, folder(kind)), { recursive: true })
    writeFileSync(path, text, { flag: 'wx' })
    return show(relative(repo, path))
  }
  if (action === 'approve' && rest.length === 1 && (prdId.test(rest[0]) || adrId.test(rest[0]))) {
    const [id] = rest
    const kind = prdId.test(id) ? 'prd' : 'adr'
    const found = files(kind).filter((path) => idOf(path)![3] === id.slice(4))
    if (found.length !== 1) throw Error('Expected one file for ' + id + ', found ' + found.length)
    const path = join(repo, found[0])
    const text = readFileSync(path, 'utf8')
    const { status } = read(found[0], text)
    const [from, to] = kind === 'prd' ? [['draft', 'in-review'], 'approved'] : [['proposed'], 'accepted']
    if (!from.includes(status)) throw Error(id + ' is ' + status + '. Only ' + from.join(' or ') + ' can be approved')
    show(text.replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''))
    if ((await ask('Approve ' + id + '? [y/N] ')).trim().toLowerCase() !== 'y') return show(id + ' stays ' + status)
    // Somebody, or something, may have changed the file while it was being read.
    if (readFileSync(path, 'utf8') !== text) throw Error(id + ' changed while you were reading it. Nothing was approved')
    const [whole] = text.match(header)!
    const today = new Date().toISOString().slice(0, 10)
    const next = whole.replace(/^status:.*$/m, 'status: ' + to).replace(/^decision_date: null$/m, 'decision_date: "' + today + '"')
    writeFileSync(path, next + text.slice(whole.length))
    return show(id + ' is ' + to + '. Commit ' + found[0] + ' to use it')
  }
  throw Error(recordUsage)
}
