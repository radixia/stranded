// A role is a file: who an agent is, which steps it takes part in, what it may write, and optionally its
// models and how many work at once. The engine enforces the limits. The instructions only explain them.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { hidden, sha256 } from './roadmap/model.js'

export type Kind = 'advise' | 'specify' | 'develop' | 'review'
// Every roadmap needs these. A project can rewrite them, but not turn them off or give them other steps.
export const core: Record<'architect' | 'developer' | 'reviewer', Kind> = { architect: 'specify', developer: 'develop', reviewer: 'review' }
export const isCore = (id: string): id is keyof typeof core => Object.hasOwn(core, id)
export type RoleFile<R> = { id: string; purpose: string; steps: Kind[]; agents?: number; writes?: string[]; routes?: R[]; instructions: string; sha: string }

export function readRole<S extends z.ZodType>(id: string, text: string, route: S): (RoleFile<z.infer<S>> & { enabled: boolean }) {
  const schema = z.strictObject({
    purpose: z.string().trim().min(1).max(200),
    steps: z.array(z.enum(['advise', 'specify', 'develop', 'review'])).min(1),
    enabled: z.boolean().default(true),
    agents: z.number().int().min(1).max(1000).optional(),
    writes: z.array(z.string().min(1)).min(1).optional(),
    routes: z.array(route).min(1).optional(),
  })
  try {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw Error('name the file with lowercase letters, digits and hyphens')
    const [whole, head] = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/) ?? []
    if (!whole) throw Error('start with a header between two --- lines')
    const fields = schema.parse(parse(head))
    const instructions = text.slice(whole.length).replaceAll('\r\n', '\n').trim()
    if (!instructions || instructions.length > 20_000 || hidden(instructions)) throw Error('write instructions of up to 20,000 visible characters')
    if (isCore(id)) {
      if (fields.steps.join() !== core[id]) throw Error('this role always has steps: [' + core[id] + ']')
      if (!fields.enabled) throw Error('this role cannot be turned off')
    } else if (fields.steps.some((step) => step !== 'advise' && step !== 'review')) throw Error('an added role can only advise and review')
    if (fields.writes && id !== 'developer') throw Error('only the developer writes files')
    return { id, ...fields, routes: fields.routes as z.infer<S>[] | undefined, instructions, sha: sha256(text) }
  } catch (error) {
    const why = error instanceof z.ZodError ? error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; ') : (error as Error).message
    throw Error('Role ' + id + ': ' + why)
  }
}

// Later folders replace files of the same name in earlier ones.
export function loadRoles<S extends z.ZodType>(folders: string[], route: S) {
  const files = new Map<string, string>()
  for (const folder of new Set(folders))
    if (existsSync(folder))
      for (const name of readdirSync(folder)) if (name.endsWith('.md') && name !== 'README.md') files.set(name.slice(0, -3), join(folder, name))
  for (const id of Object.keys(core)) if (!files.has(id)) throw Error('Role ' + id + ' has no file in ' + folders[0])
  const roles = [...files].map(([id, path]) => readRole(id, readFileSync(path, 'utf8'), route))
  return Object.fromEntries(roles.filter((r) => r.enabled).map(({ enabled: _, ...r }) => [r.id, r])) as Record<string, RoleFile<z.infer<S>>>
}
