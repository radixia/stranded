import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { z } from 'zod'

// Config, hooks and tools stay relative to the installed harness, even with --repo.
export const dir = resolve(import.meta.dirname, '..')
export const roles = ['architect', 'backend', 'ui', 'verifier'] as const
export type Role = (typeof roles)[number]
const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
const spec = z.strictObject({
  runner: z.enum(['herdr', 'headless', 'strands']),
  cli: z.enum(['claude', 'codex', 'agy', 'strands']),
  model: name,
  provider: z.enum(['anthropic', 'openai']).optional(),
  customHarness: z.string().min(1).optional(),
  account: name.optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
  planMode: z.boolean().optional(),
})
export type Spec = z.infer<typeof spec>
const commands = z.array(z.array(z.string().min(1)).min(1))
const gate = z.strictObject({ commands: commands.min(1), maxRetries: z.number().int().min(0).max(10) })
// A route is one way to run a step. `price` is in USD per million tokens, `cost` a rough USD estimate per call.
const route = spec.extend({
  name: name.optional(),
  cost: z.number().nonnegative().optional(),
  price: z.strictObject({ input: z.number().nonnegative(), output: z.number().nonnegative() }).optional(),
})
export type Route = z.infer<typeof route> & { name: string }
const roadmap = z.strictObject({
  agents: z.number().int().min(1).max(1000).default(4),
  checks: z.number().int().min(1).max(256).default(2),
  batch: z.number().int().min(1).max(64).default(8),
  attempts: z.number().int().min(1).max(50).default(6),
  climbAfter: z.number().int().min(1).max(10).default(2),
  faults: z.number().int().min(0).max(20).default(5),
  budgetUsd: z.number().positive().optional(),
  routes: z
    .strictObject({
      architect: z.array(route).min(1).optional(),
      developer: z.array(route).min(1).optional(),
      reviewer: z.array(route).min(1).optional(),
    })
    .default({}),
  developer: commands.min(1).optional(),
  landing: commands.min(1).optional(),
  // Lists that features only add lines to, such as an index or a changelog, as .gitattributes patterns.
  // Git keeps the lines of both sides there, and the combined commit is checked like any other.
  additive: z.array(z.string().regex(/^[^\s#!"][^\s"]*$/)).default([]),
  // Globs from the repository root that workers must leave alone.
  protect: z
    .array(z.string().min(1))
    .default(['docs/architecture/specs/**', '.harness/**', '.github/**', '.gitattributes', '.gitmodules', 'package.json#scripts']),
})
const schema = z.strictObject({
  session: name,
  activeProfile: name,
  mainBranch: name,
  profiles: z.record(name, z.record(z.enum(roles), spec)),
  accounts: z.record(name, z.string()),
  setup: commands,
  gates: z.strictObject({ backend: gate, ui: gate, verifier: gate }),
  roadmap: roadmap.optional(),
})
export const usage = 'stranded run [--repo PATH] [--profile NAME] [--merge] "feature"'
export function configure(args: string[]) {
  const options = Object.fromEntries(
    ['arch', 'backend', 'ui', 'qa'].flatMap((prefix) =>
      ['runner', 'model', 'cli', 'provider'].map((key) => [prefix + '-' + key, { type: 'string' as const }]),
    ),
  )
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      ...options,
      profile: { type: 'string', short: 'p' },
      runner: { type: 'string', short: 'r' },
      'custom-harness': { type: 'string' },
      repo: { type: 'string' },
      merge: { type: 'boolean' },
      config: { type: 'string' },
      check: { type: 'boolean' },
    },
  })
  const base = process.env.INIT_CWD || process.cwd()
  const file = values.config ? resolve(base, values.config) : resolve(dir, 'harness.yaml')
  const config = schema.parse(parse(readFileSync(file, 'utf8')))
  const profile = values.profile ?? config.activeProfile
  const selected = config.profiles[profile]
  if (!Object.hasOwn(config.profiles, profile)) throw Error('Unknown profile: ' + profile)
  const nodes = structuredClone(selected)
  for (const role of roles) {
    const prefix = role === 'architect' ? 'arch' : role === 'verifier' ? 'qa' : role
    const flag = (key: string) =>
      (values as Record<string, unknown>)[prefix + '-' + key] as string | undefined
    const original = selected[role]
    const requestedCli = flag('cli')
    const runner =
      flag('runner') ??
      values.runner ??
      (requestedCli ? (requestedCli === 'strands' ? 'strands' : 'headless') : original.runner)
    const native = runner === 'strands'
    const cli =
      requestedCli ??
      (original.cli === 'strands' && !native
        ? original.provider === 'openai'
          ? 'codex'
          : 'claude'
        : original.cli)
    if (requestedCli && native !== (requestedCli === 'strands'))
      throw Error(role + ': conflicting CLI and runner')
    const aliases: Record<string, string> = {
      opus: 'claude-opus-4-6',
      sonnet: 'claude-sonnet-4-6',
      haiku: 'claude-haiku-4-5',
    }
    const model =
      flag('model') ??
      (native && Object.hasOwn(aliases, original.model) ? aliases[original.model] : original.model)
    const inferred = /^gpt-|^o[134]-/.test(model)
      ? 'openai'
      : /^claude-/.test(model)
        ? 'anthropic'
        : undefined
    const provider = flag('provider') ?? inferred ?? original.provider
    if (native && (!provider || /^(opus|sonnet|haiku)$/.test(model) || /^gemini-/.test(model)))
      throw Error(role + ': supply a supported full native model ID and provider')
    if (native && inferred && provider !== inferred) throw Error(role + ': model and provider disagree')
    if (
      !native &&
      (flag('provider') ||
        (inferred && cli !== (inferred === 'openai' ? 'codex' : 'claude')) ||
        (/^gemini-/.test(model) && cli !== 'agy'))
    )
      throw Error(role + ': supply a matching CLI and model')
    nodes[role] = spec.parse({
      ...original,
      runner,
      cli: native ? 'strands' : cli,
      model,
      provider: native ? provider : undefined,
      customHarness: native
        ? values['custom-harness'] || original.customHarness || process.env.DEFAULT_CUSTOM_HARNESS
        : undefined,
    })
  }
  return {
    ...config,
    nodes,
    profile,
    session: name.parse(process.env.HARNESS_SESSION || config.session),
    repo: values.repo ? resolve(base, values.repo) : resolve(dir, '..'),
    merge: !!values.merge,
    check: !!values.check,
    requirement: positionals.join(' ').trim(),
  }
}
export type Config = ReturnType<typeof configure>

// Without a roadmap section, use the active profile and the existing gates.
export function roadmapSettings(config: Config) {
  const settings = config.roadmap ?? roadmap.parse({})
  const routes = (role: 'architect' | 'developer' | 'reviewer', fallback: Role): Route[] => {
    const list = (settings.routes[role] ?? [config.nodes[fallback]]).map((r) => {
      const given = r as z.infer<typeof route>
      return { ...given, name: given.name ?? [given.runner, given.model].join('-') }
    })
    if (new Set(list.map((r) => r.name)).size !== list.length) throw Error(role + ': give each route its own name')
    return list
  }
  return {
    ...settings,
    routes: {
      architect: routes('architect', 'architect'),
      developer: routes('developer', 'backend'),
      reviewer: routes('reviewer', 'verifier'),
    },
    developer: settings.developer ?? config.gates.backend.commands,
    landing: settings.landing ?? config.gates.verifier.commands,
  }
}
export type Settings = ReturnType<typeof roadmapSettings>
