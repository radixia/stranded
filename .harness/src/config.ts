import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { parse } from 'yaml'
import { z } from 'zod'
import { isCore, loadRoles, testCommand } from './roles.js'

// Config, hooks and tools stay relative to the installed harness, even with --repo.
export const dir = resolve(import.meta.dirname, '..')
export const roles = ['architect', 'backend', 'ui', 'verifier'] as const
export type Role = (typeof roles)[number]
const name = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/)
const spec = z.strictObject({
  runner: z.enum(['herdr', 'headless', 'strands', 'agentcore']),
  cli: z.enum(['claude', 'codex', 'agy', 'pi', 'strands']),
  model: name,
  provider: z.enum(['anthropic', 'openai', 'bedrock', 'ollama']).optional(),
  customHarness: z.string().min(1).optional(),
  account: name.optional(),
  effort: z.enum(['low', 'medium', 'high', 'xhigh']).optional(),
  planMode: z.boolean().optional(),
})
export type Spec = z.infer<typeof spec>

// A local worker speaks plain HTTP without authentication, so it must stay on this machine.
const loopback = z.string().refine((value) => {
  const url = URL.canParse(value) ? new URL(value) : undefined
  return url?.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname) &&
    url.href === url.origin + '/'
}, 'endpoint must be a plain http://127.0.0.1:PORT address of a local worker')
const agentcore = z
  .strictObject({
    runtimeArn: z.string().regex(/^arn:aws[a-z-]*:bedrock-agentcore:[a-z0-9-]+:\d{12}:runtime\/[a-zA-Z][a-zA-Z0-9_-]*$/),
    region: z.string().regex(/^[a-z]{2,}(-[a-z0-9]+)+$/),
    qualifier: z.string().regex(/^[a-zA-Z][a-zA-Z0-9_]*$/).optional(),
    endpoint: loopback.optional(),
  })
  .refine((value) => value.runtimeArn.split(':')[3] === value.region, 'agentcore: region and runtimeArn disagree')
export type AgentCore = z.infer<typeof agentcore>
// The part before /v1. Another machine may serve the models, but a login has no place in this file.
const ollama = z.strictObject({
  url: z.url({ protocol: /^https?$/ }).refine((value) => {
    const url = new URL(value)
    return !url.username && !url.password && !url.search && !url.hash && url.pathname === '/'
  }, 'ollama.url must look like http://127.0.0.1:11434').transform((value) => new URL(value).origin),
})
export const ollamaUrl = (settings?: z.infer<typeof ollama>) => settings?.url ?? 'http://127.0.0.1:11434'
const commands = z.array(z.array(z.string().min(1)).min(1))
const gate = z.strictObject({ commands: commands.min(1), maxRetries: z.number().int().min(0).max(10) })
// A route is one way to run a step. `price` is in USD per million tokens, `cost` a rough USD estimate per call.
// `maxCost` is the most one call may cost, in USD. The runner stops the agent before its next turn.
const route = spec.extend({
  name: name.optional(),
  cost: z.number().nonnegative().optional(),
  maxCost: z.number().positive().optional(),
  price: z.strictObject({ input: z.number().nonnegative(), output: z.number().nonnegative() }).optional(),
})
export type Route = z.infer<typeof route> & { name: string }
const places = z.number().int().min(1).max(1000)
const testArgv = z.array(z.string().min(1)).min(1)
const folder = z.string().regex(/^(?!\/)(?!(?:.*\/)?\.\.?(?:\/|$)).*[^/]$/, 'give a path inside the project')
export const roadmap = z.strictObject({
  // One number is shared by every role. With one for each role, none can take the places of another.
  agents: z.union([places, z.record(z.string(), places)]).default(4),
  // Features between their first developer step and landing. Without it, finished ones can pile up in the queue.
  openFeatures: places.optional(),
  checks: z.number().int().min(1).max(256).default(2),
  batch: z.number().int().min(1).max(64).default(8),
  // Combined commits checked at once, each built on the one before. Each needs its own checkout, setup and checks.
  lanes: z.number().int().min(1).max(16).default(1),
  attempts: z.number().int().min(1).max(50).default(6),
  climbAfter: z.number().int().min(1).max(10).default(2),
  faults: z.number().int().min(0).max(20).default(5),
  budgetUsd: z.number().positive().optional(),
  routes: z
    .record(z.string(), z.array(route).min(1))
    .default({}),
  developer: commands.min(1).optional(),
  // Runs the test files that separate agents write. With false, every developer writes the tests of their own feature.
  testCheck: z.union([z.literal(false), testCommand]).optional(),
  landing: commands.min(1).optional(),
  // For a product with web pages. Each combined commit is built and started, and looked at in a browser.
  browser: z.strictObject({
    build: testArgv.optional(),
    // With {port} where the port goes. It is also in the variable PORT.
    start: testArgv,
    // Runs browser test files, with {files} where their paths go. The address is in BASE_URL.
    check: testCommand.default(['npx', 'playwright', 'test', '{files}']),
    // A folder with mockups, and a file with the colours of the design system.
    mockups: folder.optional(),
    tokens: folder.optional(),
  }).optional(),
  // For a product made of agents. Each combined commit runs scenarios many times, with models behind a relay.
  evaluations: z.strictObject({
    folder,
    // The only models that the product and the judge can use. USD per million tokens.
    models: z.record(z.string().min(1), z.strictObject({
      provider: z.enum(['anthropic', 'openai']),
      price: z.strictObject({ input: z.number().nonnegative(), output: z.number().nonnegative() }),
    })),
    parallel: z.number().int().min(1).max(256).default(4),
  }).optional(),
  // Installs packages once for each set of dependencies, and gives every checkout a private layer over them. When
  // install scripts of the project itself read more than manifests and lockfiles, list those files in `inputs`.
  packages: z.strictObject({ share: z.boolean().default(true), inputs: z.array(z.string().min(1)).optional() }).default({ share: true }),
  // Lists that features only add lines to, such as an index or a changelog, as .gitattributes patterns.
  // Git keeps the lines of both sides there, and the combined commit is checked like any other.
  additive: z.array(z.string().regex(/^[^\s#!"][^\s"]*$/)).default([]),
  // Globs from the repository root that workers must leave alone.
  protect: z
    .array(z.string().min(1))
    .default(['docs/architecture/specs/**', '.project/prds/**', '.project/adrs/**', '.project/roadmaps/**', '.project/guardrails*', '.project/guardrails/**', '.harness/**', '.github/**', '**/.gitattributes', '.gitmodules', '**/.npmrc',
      // Instructions that the reviewing agent would load from the checkout.
      '**/CLAUDE.md', '**/CLAUDE.local.md', '**/AGENTS.md', '**/AGENTS.override.md', '**/GEMINI.md',
      // The folders, and a link that takes the place of one.
      ...['.claude', '.codex', '.gemini', '.pi'].flatMap((folder) => ['**/' + folder, '**/' + folder + '/**']),
      // Settings that make a package manager run code during setup or tests.
      '**/.yarnrc', '**/.yarnrc.yml', '**/.pnpmfile.cjs', '**/bunfig.toml', 'package.json#scripts',
      // The files that setup and checks run, and the settings of test runners and compilers.
      'checks#files',
      // npm looks here first for the programs that a script names.
      '**/node_modules', '**/node_modules/**']),
})
const schema = z.strictObject({
  session: name,
  activeProfile: name,
  mainBranch: name,
  profiles: z.record(name, z.record(z.enum(roles), spec)),
  accounts: z.record(name, z.string()),
  agentcore: agentcore.optional(),
  ollama: ollama.optional(),
  setup: commands,
  gates: z.strictObject({ backend: gate, ui: gate, verifier: gate }),
  roadmap: roadmap.optional(),
})

// Bedrock names are ARNs or start with a vendor, sometimes after a region group such as "eu.".
const bedrock =
  /^arn:aws[a-z-]*:bedrock:|^(?:[a-z-]+\.)?(?:ai21|amazon|anthropic|cohere|deepseek|google|meta|minimax|mistral|moonshotai|nvidia|openai|qwen|writer|zai)\./
const inferProvider = (model: string) =>
  /^gpt-|^o[134]-/.test(model)
    ? 'openai'
    : /^claude-/.test(model)
      ? 'anthropic'
      : bedrock.test(model)
        ? 'bedrock'
        : undefined
export const nativeRunner = (runner: string) => runner === 'strands' || runner === 'agentcore'

// One set of rules for every place that names a runner, CLI, model and provider.
export function checkSpec(label: string, value: unknown, settings?: AgentCore): Spec {
  const checked = spec.parse(value)
  const { runner, cli, model, provider } = checked
  const native = nativeRunner(runner)
  // Ollama serves models with names such as gpt-oss:20b, so a name says nothing there.
  const inferred = provider === 'ollama' ? undefined : inferProvider(model)
  if (native !== (cli === 'strands')) throw Error(label + ': conflicting CLI and runner')
  if (cli === 'pi') {
    if (!provider || provider === 'bedrock') throw Error(label + ': pi needs provider anthropic, openai or ollama')
    if (inferred && provider !== inferred) throw Error(label + ': model and provider disagree')
    if (checked.planMode) throw Error(label + ': pi has no plan mode')
    return checked
  }
  if (!native && provider === 'ollama') throw Error(label + ': use Ollama with cli pi or runner strands')
  if (native && (!provider || /^(opus|sonnet|haiku)$/.test(model) || /^gemini-/.test(model)))
    throw Error(label + ': supply a supported full native model ID and provider')
  if (native && inferred && provider !== inferred) throw Error(label + ': model and provider disagree')
  if (
    !native &&
    ((inferred && cli !== { openai: 'codex', anthropic: 'claude', bedrock: '' }[inferred]) ||
      (/^gemini-/.test(model) && cli !== 'agy'))
  )
    throw Error(label + ': supply a matching CLI and model')
  if (runner === 'agentcore') {
    if (!settings) throw Error(label + ': the agentcore runner needs an agentcore section in the settings')
    // The worker signs in with its IAM role. Other providers would need an API key in the cloud.
    if (provider !== 'bedrock') throw Error(label + ': the agentcore runner needs provider bedrock and a Bedrock model ID')
    if (checked.customHarness) throw Error(label + ': the agentcore runner does not support a custom harness')
  }
  return checked
}
export type Cap = Pick<Route, 'maxCost' | 'price'>
// A cap that nothing enforces would be worse than none.
export function checkCap(label: string, { runner, cli, maxCost, price }: Pick<Spec, 'runner' | 'cli'> & Cap) {
  if (maxCost === undefined) return
  if (nativeRunner(runner)) {
    if (!price) throw Error(label + ': maxCost needs a price, because this runner reports tokens and not money')
  } else if (runner !== 'headless' || cli !== 'claude')
    throw Error(label + ': maxCost works with strands, agentcore and headless claude only. Nothing can stop ' + cli + ' in ' + runner + ' at an amount')
}
export const usage = `stranded run [--repo PATH] [--profile NAME] [--merge] --prd PRD-0001 "feature"
The feature needs an approved PRD and its accepted ADRs, both committed. Repeat --prd for more than one.
--no-adr          the PRD needs no architecture decision
--skip-planning   build without approved records`
export const judgeUsage =
  'stranded judge --base COMMIT --candidate COMMIT [--repo PATH] [--config FILE] [--json]'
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
      judge: { type: 'boolean' },
      json: { type: 'boolean' },
      base: { type: 'string' },
      candidate: { type: 'string' },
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
      (requestedCli
        ? requestedCli !== 'strands'
          ? 'headless'
          : nativeRunner(original.runner)
            ? original.runner
            : 'strands'
        : original.runner)
    const native = nativeRunner(runner)
    const cli =
      requestedCli ??
      (original.cli === 'strands' && !native
        ? original.provider === 'openai'
          ? 'codex'
          : original.provider === 'ollama'
            ? 'pi'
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
    const kept = original.provider === 'ollama' && !flag('model') ? original.provider : undefined
    const provider = flag('provider') ?? kept ?? inferProvider(model) ?? original.provider
    const named = native || cli === 'pi'
    if (!named && flag('provider')) throw Error(role + ': supply a matching CLI and model')
    const local = runner === 'strands' ? process.env.DEFAULT_CUSTOM_HARNESS : undefined
    const settings = {
      ...original,
      runner,
      cli: native ? 'strands' : cli,
      model,
      provider: named ? provider : undefined,
      customHarness: native
        ? values['custom-harness'] || original.customHarness || local
        : undefined,
    }
    nodes[role] = checkSpec(role, settings, config.agentcore)
  }
  return {
    ...config,
    nodes,
    profile,
    session: name.parse(process.env.HARNESS_SESSION || config.session),
    repo: values.repo ? resolve(base, values.repo) : resolve(dir, '..'),
    merge: !!values.merge,
    // Roles next to the settings file replace the ones that come with the harness.
    roleFolders: [join(dir, 'roles'), join(dirname(file), 'roles')],
    check: !!values.check,
    judge: values.judge ? { base: values.base, candidate: values.candidate, json: !!values.json } : undefined,
    requirement: positionals.join(' ').trim(),
  }
}
export type Config = ReturnType<typeof configure>

// Without a roadmap section, use the active profile and the existing gates.
export function roadmapSettings(config: Config) {
  const settings = config.roadmap ?? roadmap.parse({})
  const found = loadRoles(config.roleFolders, route)
  const { testCheck } = settings
  const { browser, evaluations } = settings
  const roles = Object.fromEntries(Object.entries(found).filter(([, r]) => r.steps[0] !== 'test' || (testCheck !== false && (!r.browser || browser) && (!r.scenarios || evaluations)))
    .map(([id, r]) => [id, r.scenarios ? { ...r, writes: [evaluations!.folder + '/**'] } : r.steps[0] === 'test' ? { ...r, check: r.check ?? (r.browser ? browser!.check : testCheck || undefined) } : r])) as typeof found
  for (const id of Object.keys(settings.routes)) if (!roles[id]) throw Error('routes: ' + id + ' is not a role that is turned on')
  // The settings file decides, then the role's own file, then the role that usually takes this step.
  const routes = (role: string, fallback: Role): Route[] => {
    const like = roles[role].steps[0] === 'advise' ? 'architect' : 'reviewer'
    const own = settings.routes[role] ?? roles[role].routes ?? (isCore(role) ? undefined : (settings.routes[like] ?? roles[like].routes))
    // Checks tell when a developer's route is not good enough. Nothing does that for the others.
    if (role !== 'developer' && own && own.length > 1) throw Error('roadmap ' + role + ': give exactly one route')
    const list = (own ?? [config.nodes[fallback]]).map((r) => {
      const { name: _name, cost: _cost, maxCost: _maxCost, price: _price, ...rest } = r as z.infer<typeof route>
      checkSpec('roadmap ' + role, rest, config.agentcore)
      const given = r as z.infer<typeof route>
      checkCap('roadmap ' + role, given)
      if (given.maxCost !== undefined && (given.cost ?? 0) > given.maxCost) throw Error('roadmap ' + role + ': cost is above maxCost')
      return { ...given, name: given.name ?? [given.runner, given.model].join('-') }
    })
    if (new Set(list.map((r) => r.name)).size !== list.length) throw Error(role + ': give each route its own name')
    return list
  }
  const checked = {
    ...settings,
    // Approved like a specification.
    protect: [...settings.protect, ...(browser?.mockups ? [browser.mockups + '/**'] : []), ...(browser?.tokens ? [browser.tokens] : []), ...(evaluations ? [evaluations.folder + '/**'] : [])],
    roles,
    routes: {
      architect: routes('architect', 'architect'),
      developer: routes('developer', 'backend'),
      reviewer: routes('reviewer', 'verifier'),
      ...Object.fromEntries(Object.values(roles).filter((r) => !isCore(r.id))
        .map((r) => [r.id, routes(r.id, r.steps[0] === 'advise' ? 'architect' : 'verifier')])),
    } as Record<string, Route[]>,
    developer: settings.developer ?? config.gates.backend.commands,
    landing: settings.landing ?? config.gates.verifier.commands,
  }
  placesOf(checked)
  return checked
}
// How many agents of each role work at once. A role without a number of its own takes from the shared one.
export function placesOf({ agents, roles }: { agents: number | Record<string, number>; roles: Record<string, { agents?: number }> }) {
  const shared = typeof agents === 'number' ? agents : undefined
  const given = typeof agents === 'number' ? {} : agents
  for (const id of Object.keys(given)) if (!roles[id]) throw Error('agents: ' + id + ' is not a role that is turned on')
  const own: Record<string, number | undefined> = {}
  for (const [id, role] of Object.entries(roles)) {
    own[id] = given[id] ?? role.agents
    if (own[id] === undefined && shared === undefined) throw Error('agents: give a number for ' + id + ' too')
  }
  return { shared, own }
}
export type Settings = ReturnType<typeof roadmapSettings>
