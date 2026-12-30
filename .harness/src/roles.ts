// A role is a file: who an agent is, which steps it takes part in, what it may write, and optionally its
// models and how many work at once. The engine enforces the limits. The instructions only explain them.
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { hidden, sha256 } from './roadmap/model.js'

export type Kind = 'advise' | 'specify' | 'develop' | 'test' | 'review'
// Every roadmap needs these. A project can rewrite them, but not turn them off or give them other steps.
export const core: Record<'architect' | 'developer' | 'reviewer', Kind> = { architect: 'specify', developer: 'develop', reviewer: 'review' }
export const isCore = (id: string): id is keyof typeof core => Object.hasOwn(core, id)
export type RoleFile<R> = {
  id: string; purpose: string; steps: Kind[]; agents?: number; routes?: R[]; instructions: string; sha: string
  // Globs of what it may write. For a role that writes tests, `tests` are those that `check` can run.
  writes?: string[]; tests?: string[]; check?: string[]
  // It writes from the specification without seeing the feature's code, and developers never see its tests.
  sealed?: boolean
  // Its tests run against the built product. It only takes part if the settings say how to start that.
  browser?: boolean
  // It also compares pictures of the pages with their mockups. Without such a role, the reviewer does.
  screens?: boolean
  // It writes scenarios for the evaluations of a product made of agents, and only takes part if there are any.
  scenarios?: boolean
}
// The command that runs some test files, with {files} where their paths go.
export const testCommand = z.array(z.string().min(1)).min(2)
  .refine((argv) => argv[0] !== '{files}' && argv.filter((arg) => arg === '{files}').length === 1, "put '{files}' once after the command, as in [node, --test, '{files}']")
export const filled = (check: string[], files: string[]) => check.flatMap((arg) => (arg === '{files}' ? files : [arg]))

export function readRole<S extends z.ZodType>(id: string, text: string, route: S): (RoleFile<z.infer<S>> & { enabled: boolean }) {
  const schema = z.strictObject({
    purpose: z.string().trim().min(1).max(200),
    steps: z.array(z.enum(['advise', 'specify', 'develop', 'test', 'review'])).min(1),
    enabled: z.boolean().default(true),
    agents: z.number().int().min(1).max(1000).optional(),
    writes: z.array(z.string().min(1)).min(1).optional(),
    tests: z.array(z.string().min(1)).min(1).optional(),
    check: testCommand.optional(),
    sealed: z.boolean().optional(),
    browser: z.boolean().optional(),
    screens: z.boolean().optional(),
    scenarios: z.boolean().optional(),
    routes: z.array(route).min(1).optional(),
  })
  try {
    if (!/^[a-z][a-z0-9-]{0,31}$/.test(id)) throw Error('name the file with lowercase letters, digits and hyphens')
    const [whole, head] = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/) ?? []
    if (!whole) throw Error('start with a header between two --- lines')
    const fields = schema.parse(parse(head))
    const instructions = text.slice(whole.length).replaceAll('\r\n', '\n').trim()
    if (!instructions || instructions.length > 20_000 || hidden(instructions)) throw Error('write instructions of up to 20,000 visible characters')
    // Their runs are on record under this name.
    if (id === 'evaluation') throw Error('choose another name')
    if (isCore(id)) {
      if (fields.steps.join() !== core[id]) throw Error('this role always has steps: [' + core[id] + ']')
      if (!fields.enabled) throw Error('this role cannot be turned off')
    } else if (fields.steps.includes('test') ? fields.steps.length > 1 : fields.steps.some((step) => step !== 'advise' && step !== 'review'))
      throw Error('an added role can only advise and review, or only write tests')
    if (fields.screens && !fields.steps.includes('review')) throw Error('screens is for roles that review')
    if (fields.steps[0] === 'test') {
      if (fields.scenarios) {
        if (!fields.sealed || fields.writes || fields.tests || fields.check || fields.browser) throw Error('a role with scenarios needs sealed: true, and writes in the folder of the evaluations')
      } else if (!fields.writes) throw Error('say with writes where its tests go')
      if (fields.browser && (!fields.sealed || fields.check)) throw Error('a role with browser needs sealed: true, and its check is in the browser settings')
    } else {
      if (fields.writes && id !== 'developer') throw Error('only the developer writes files, and roles that write tests')
      if (fields.tests || fields.check || fields.sealed || fields.browser || fields.scenarios) throw Error('tests, check, sealed, browser and scenarios are for roles that write tests')
    }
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
