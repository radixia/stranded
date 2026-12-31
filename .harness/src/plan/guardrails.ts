// The owner's design rules: one Markdown document, or a skill, which is a folder with a SKILL.md.
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, isAbsolute, join, normalize } from 'node:path'
import { guardrailsRecord } from '../planning.js'
import { hidden, sha256 } from '../roadmap/model.js'

export const subjects = ['security', 'data-migration', 'public-interface', 'paid-service'] as const
export type Rule = { id: string; level: 'required' | 'preferred' | 'forbidden' | 'ask me'; title: string; sha: string }
export type Guardrails = { path: string; text: string; sha: string; rules: Rule[] }
export const format = 'Start each rule with a heading such as "### G-001 (required) — Title". The level is required, preferred, forbidden or ask me.'

export function parseRules(text: string): Rule[] {
  const rules: Rule[] = []
  for (const part of text.split(/^(?=#{1,6} )/m)) {
    const [line] = part.split('\n', 1)
    const found = line.match(/^#{2,6} (G-\d{3,}) \((required|preferred|forbidden|ask me)\) [—–-] (.+)$/)
    if (found) rules.push({ id: found[1], level: found[2] as Rule['level'], title: found[3].trim(), sha: sha256(part.trim()) })
    else if (/^#+\s*G-\d/.test(line)) throw Error('Cannot read the rule "' + line + '". ' + format)
  }
  if (!rules.length) throw Error('No rules found. ' + format)
  const twice = rules.find((rule, i) => rules.findIndex((other) => other.id === rule.id) !== i)
  if (twice) throw Error('Two rules are called ' + twice.id)
  return rules
}

export function readGuardrails(repo: string, path: string): Guardrails {
  if (isAbsolute(path) || normalize(path).startsWith('..')) throw Error('Guardrails must be inside the repository')
  const files: string[] = []
  const walk = (name: string) => {
    const stat = lstatSync(join(repo, name))
    // What a link points to can change without the approval noticing.
    if (stat.isSymbolicLink()) throw Error(name + ' is a link. Guardrails must be plain files')
    if (stat.isDirectory()) for (const child of readdirSync(join(repo, name)).sort()) walk(name + '/' + child)
    else files.push(name)
  }
  walk(path)
  const single = files.length === 1 && files[0] === path
  if (!single && !files.includes(path + '/SKILL.md')) throw Error(path + ' has no SKILL.md')
  const first = path + '/SKILL.md'
  files.sort((a, b) => Number(b === first) - Number(a === first))
  const texts = files.filter((name) => single || name.endsWith('.md')).map((name) => readFileSync(join(repo, name), 'utf8').replaceAll('\r\n', '\n'))
  const text = texts.join('\n\n')
  if (hidden(text)) throw Error(path + ' contains control or invisible characters')
  if (text.length > 200_000) throw Error(path + ' is longer than 200,000 characters')
  return { path, text, rules: parseRules(text), sha: sha256(files.map((name) => name + ' ' + sha256(readFileSync(join(repo, name), 'latin1'))).join('\n')) }
}

export function approvedGuardrails(repo: string): { path: string; sha256: string } | undefined {
  const file = join(repo, guardrailsRecord)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : undefined
}
// The document in use: the one given, the approved one, or one in the usual place.
export function findGuardrails(repo: string, given?: string) {
  const path = given ?? approvedGuardrails(repo)?.path ?? ['.project/guardrails.md', '.project/guardrails'].find((name) => existsSync(join(repo, name)))
  if (path === undefined) return undefined
  if (!existsSync(join(repo, path))) throw Error('No guardrails at ' + path)
  return readGuardrails(repo, path.replace(/\/(?:SKILL\.md)?$/, ''))
}
export const isApproved = (repo: string, { path, sha }: Guardrails) => {
  const saved = approvedGuardrails(repo)
  return saved?.path === path && saved.sha256 === sha
}
export function approveGuardrails(repo: string, seen: Guardrails) {
  if (readGuardrails(repo, seen.path).sha !== seen.sha) throw Error('The guardrails changed while you were reading them. Nothing was approved')
  const file = join(repo, guardrailsRecord)
  mkdirSync(dirname(file), { recursive: true })
  const rules = Object.fromEntries(seen.rules.map((rule) => [rule.id, rule.sha]))
  writeFileSync(file, JSON.stringify({ path: seen.path, sha256: seen.sha, approved: new Date().toISOString().slice(0, 10), rules }, null, 2) + '\n')
}
