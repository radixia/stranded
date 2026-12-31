import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { checkCap, checkSpec, dir, ollamaUrl, type Cap, type Config, type Role, type Spec } from './config.js'
import { runAgentCore } from './agentcore/client.js'
import { runStrands, type StepResult } from './strands-coder.js'
import { clip, environment, fenced, interruptible, isolated, redact, run, StepError, unused, type Job } from './process.js'
import { agentFile, discardOwn, occupy, ownTemp, sweep } from './scratch.js'

function copyLogin(source: string, target: string, files: string[]) {
  mkdirSync(target, { recursive: true })
  for (const file of files) {
    const path = join(source, file)
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) copyFileSync(path, join(target, file))
  }
}

export function cliArgs(spec: Spec, prompt: string, writable: boolean, maxCost?: number, instructions?: string) {
  // Only Claude takes them apart from the task.
  if (instructions && spec.cli !== 'claude') prompt = instructions + '\n\n# Task\n\n' + prompt
  const interactive = spec.runner === 'herdr'
  const model = ['--model', spec.model]
  switch (spec.cli) {
    case 'claude': {
      const hook = join(dir, 'hooks/fence-worktree.mjs')
      const settings = {
        hooks: {
          PreToolUse: [
            {
              matcher: 'Write|Edit|MultiEdit|NotebookEdit',
              hooks: [{ type: 'command', command: 'node ' + quote(hook) }],
            },
          ],
        },
      }
      return [
        'claude',
        ...model,
        ...(spec.effort ? ['--effort', spec.effort] : []),
        '--permission-mode',
        spec.planMode ? 'plan' : writable ? 'acceptEdits' : 'default',
        '--settings',
        JSON.stringify(settings),
        ...(interactive ? [] : ['-p', '--output-format', 'json']),
        ...(instructions ? ['--append-system-prompt', instructions] : []),
        ...(maxCost === undefined ? [] : ['--max-budget-usd', String(maxCost)]),
        prompt,
      ]
    }
    case 'codex':
      return [
        'codex',
        ...(interactive ? [] : ['exec', '--json', '--ephemeral']),
        ...model,
        '--sandbox',
        // macOS refuses a sandbox inside another, and every step already runs in the write fence of the controller.
        // Without this, Codex could not write a single file. The fence does not limit the network.
        process.platform === 'darwin' ? 'danger-full-access' : writable ? 'workspace-write' : 'read-only',
        prompt,
      ]
    case 'agy':
      return ['agy', ...model, interactive ? '-i' : '-p', prompt]
    case 'pi':
      return [
        'pi', '--provider', spec.provider!, ...model,
        ...(spec.effort ? ['--thinking', spec.effort] : []),
        // The checkout must not bring code or settings of its own into the agent.
        '--no-session', '--no-extensions', '--no-approve',
        ...(writable ? [] : ['--exclude-tools', 'edit,write']),
        ...(interactive ? [] : ['--mode', 'json']),
        '--', prompt,
      ]
    default:
      throw Error('Expected external CLI')
  }
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
const paneResponse = z.object({ result: z.object({ root_pane: z.object({ pane_id: z.string().min(1) }) }) })

function running(pidFile: string) {
  try {
    return process.kill(Number(readFileSync(pidFile, 'utf8').trim() || NaN), 0)
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

// Wait for this specific interactive process to finish. Pane scrollback can contain
// previous results and the prompt itself, neither of which is a verdict.
async function interactive(
  job: Job, session: string, label: string, interrupt: AbortSignal, answer?: string, paneStart = 60_000,
) {
  const control = ownTemp()
  const herdr = (...args: string[]) =>
    run({ cwd: dir, env: environment(), argv: ['herdr', '--session', session, ...args] }, 30_000)
  try {
    const created = await herdr('workspace', 'create', '--cwd', job.cwd, '--label', 'stranded-' + label)
    const pane = paneResponse.parse(JSON.parse(created)).result.root_pane.pane_id
    const script = join(control, 'launch.sh')
    const status = join(control, 'status')
    const alive = join(control, 'pid')
    const env = Object.entries(job.env)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => k + '=' + v)
    const command = ['exec', ...job.argv.map(quote)].join(' ')
    const exports = env.map((entry) => 'export ' + quote(entry)).join('\n')
    const child = join(control, 'child.sh')
    writeFileSync(child, ['#!/bin/sh', 'rm -f ' + quote(child), ...(job.env.HOME ? ['echo $$ > ' + quote(join(job.env.HOME, agentFile))] : []), exports, command].join('\n'), { mode: 0o700 })
    const start = '/usr/bin/env -i /bin/sh ' + quote(child)
    writeFileSync(
      script,
      [
        '#!/bin/sh',
        'echo $$ > ' + quote(alive),
        'cd ' + quote(job.cwd) + ' || exit 1',
        start,
        'echo $? > ' + quote(status + '.tmp'),
        'mv ' + quote(status + '.tmp') + ' ' + quote(status),
      ].join('\n'),
      { mode: 0o700 },
    )
    console.log('Herdr', session, pane, '— finish the ' + label + ' session and exit the CLI to continue.')
    await herdr('pane', 'run', pane, quote(script))
    const begin = Date.now()
    let seen = false
    while (!existsSync(status)) {
      if (Date.now() > begin + 3_600_000) throw Error('Herdr session timed out')
      const lives = running(alive)
      // The script writes its status before it ends, so look once more.
      if (seen && !lives && !existsSync(status)) throw Error('The Herdr pane was closed before the ' + label + ' CLI finished')
      seen ||= lives
      if (!seen && Date.now() > begin + paneStart) throw Error('The Herdr pane did not start the ' + label + ' CLI')
      await sleep(500, undefined, { signal: interrupt })
    }
    if (readFileSync(status, 'utf8').trim() !== '0') throw Error(label + ' CLI failed in Herdr')
    if (!answer) return ''
    const stat = lstatSync(answer, { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size > 262144) throw Error('Missing or invalid response file: ' + answer)
    return readFileSync(answer, 'utf8').trim()
  } finally {
    discardOwn(control)
  }
}

// Claude's JSON envelope carries the same final text as its plain output, plus token counts and cost.
// Output without an envelope is the answer itself. An envelope we cannot read must not pass for one.
const count = z.number().int().min(0)
const envelope = z.object({
  type: z.literal('result'),
  subtype: z.string().default('success'),
  is_error: z.boolean().default(false),
  result: z.string().optional(),
  errors: z.array(z.string()).optional().catch(undefined),
  total_cost_usd: z.number().min(0).optional().catch(undefined),
  usage: z
    .object({
      input_tokens: count,
      output_tokens: count,
      cache_creation_input_tokens: count.default(0),
      cache_read_input_tokens: count.default(0),
    })
    .optional()
    .catch(undefined),
})
export function claudeResult(raw: string): StepResult {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return { output: raw }
  }
  if ((parsed as { type?: unknown } | null)?.type !== 'result') return { output: raw }
  const { data } = envelope.safeParse(parsed)
  if (!data) throw Error('claude\n' + clip(redact(raw), 2000))
  const usage = data.usage && {
    inputTokens: data.usage.input_tokens + data.usage.cache_creation_input_tokens + data.usage.cache_read_input_tokens,
    outputTokens: data.usage.output_tokens,
    costUsd: data.total_cost_usd,
  }
  // Limits on turns or money that the user set for the CLI.
  if (data.subtype.startsWith('error_max_')) throw new StepError('Agent stopped: ' + data.subtype, { usage, kind: 'stopped' })
  if (data.is_error || data.subtype !== 'success' || data.result === undefined) {
    const text = redact([data.result, ...(data.errors ?? [])].filter(Boolean).join('\n') || data.subtype)
    throw new StepError('claude\n' + clip(text, 2000), { usage, ...busy(text) })
  }
  return { output: data.result.trim(), usage }
}

// One JSON event per line. Each finished message of the agent carries the tokens and the cost of its own request.
const message = z.object({
  type: z.literal('message_end'),
  message: z.object({
    role: z.literal('assistant'),
    content: z.array(z.object({ type: z.string(), text: z.string().optional() })),
    stopReason: z.string(),
    errorMessage: z.string().optional(),
    usage: z.object({
      input: count, output: count, cacheRead: count.default(0), cacheWrite: count.default(0),
      cost: z.object({ total: z.number().min(0) }),
    }),
  }),
})
export function piResult(raw: string): StepResult {
  const messages = raw.split('\n').filter((line) => line.startsWith('{"type":"message_end"')).flatMap((line) => {
    // The process may have ended in the middle of a line.
    try {
      return message.safeParse(JSON.parse(line)).data?.message ?? []
    } catch {
      return []
    }
  })
  const last = messages.at(-1)
  if (!last) throw new StepError('pi ended without an answer')
  const usage = messages.reduce((sum, { usage: u }) => ({
    inputTokens: sum.inputTokens + u.input + u.cacheRead + u.cacheWrite,
    outputTokens: sum.outputTokens + u.output,
    costUsd: sum.costUsd + u.cost.total,
  }), { inputTokens: 0, outputTokens: 0, costUsd: 0 })
  if (last.stopReason === 'length') throw new StepError('Agent stopped: length', { usage, kind: 'stopped' })
  if (last.stopReason !== 'stop') {
    const text = redact(last.errorMessage || last.stopReason)
    throw new StepError('pi\n' + clip(text, 2000), { usage, ...busy(text) })
  }
  return { output: last.content.filter((part) => part.type === 'text').map((part) => part.text).join('').trim(), usage }
}

// One JSON event per line. The last message of the agent is the answer. Codex counts cached tokens as part of
// the input, and reasoning as part of the output. It reports tokens only for a turn that completed.
const codexEvent = z.object({ type: z.string().regex(/^(?:(?:thread|turn|item)\.\w+|error)$/) }).passthrough()
const codexMessage = z.object({ item: z.object({ type: z.literal('agent_message'), text: z.string() }) })
const codexUsage = z.object({
  usage: z.object({
    input_tokens: count, output_tokens: count, cached_input_tokens: count.default(0), cache_write_input_tokens: count.default(0),
  }),
})
const codexError = z.object({ message: z.string() })
// Nothing if the output is not made of events: then it is the answer itself.
function codexTurns(raw: string) {
  const events = raw.trim().split('\n').map((line) => {
    // The process may have ended in the middle of a line.
    try {
      return codexEvent.safeParse(JSON.parse(line)).data
    } catch {
      return undefined
    }
  })
  if (!events[0]) return undefined
  let output = '', done = false, error: string | undefined
  const turns: (StepResult['usage'] | undefined)[] = []
  for (const event of events) {
    if (event?.type === 'item.completed') output = codexMessage.safeParse(event).data?.item.text ?? output
    // Also reports a lost connection before Codex tries again, so it only counts if the turn does not complete.
    else if (event?.type === 'error') error = codexError.safeParse(event).data?.message ?? 'unknown error'
    else if (event?.type === 'turn.started') done = false
    else if (event?.type === 'turn.failed') {
      done = false
      error = codexError.safeParse(event.error).data?.message ?? error ?? 'turn failed'
    } else if (event?.type === 'turn.completed') {
      done = true
      error = undefined
      const u = codexUsage.safeParse(event).data?.usage
      turns.push(u && {
        inputTokens: Math.max(0, u.input_tokens - u.cached_input_tokens - u.cache_write_input_tokens), outputTokens: u.output_tokens,
        cacheReadTokens: u.cached_input_tokens, cacheWriteTokens: u.cache_write_input_tokens,
      })
    }
  }
  const usage = turns.reduce((sum, u) => sum && u && {
    inputTokens: sum.inputTokens + u.inputTokens, outputTokens: sum.outputTokens + u.outputTokens,
    cacheReadTokens: sum.cacheReadTokens! + u.cacheReadTokens!, cacheWriteTokens: sum.cacheWriteTokens! + u.cacheWriteTokens!,
  }, { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 })
  // Codex writes zeros when it does not know. That must not pass for a free call.
  return { output: output.trim(), done, error, usage: usage && !unused(usage) ? usage : undefined }
}
const codexFailed = (error: string, usage: StepResult['usage']) => {
  const text = redact(error)
  return new StepError('codex\n' + clip(text, 2000), { usage, ...busy(text) })
}
export function codexResult(raw: string): StepResult {
  const turns = codexTurns(raw)
  if (!turns) return { output: raw }
  const { output, done, error, usage } = turns
  if (!done) throw codexFailed(error ?? 'ended before its turn was complete', usage)
  return { output, usage }
}

// The CLIs report a busy service or a used-up plan in words only, after their own retries.
export function busy(text: string): Pick<StepError, 'kind' | 'retryAfterMs'> {
  if (!/\b(?:429|529)\b|\brate.?limit|too many requests|\boverloaded|usage limit reached|hit your (?:usage )?limit/i.test(text)) return {}
  const seconds = text.match(/(?:try again in|retry.after:?) *(\d+(?:\.\d+)?) *s/i)?.[1]
  const until = text.match(/limit reached\|(\d{10})\b/)?.[1]
  const retryAfterMs = seconds ? Number(seconds) * 1000 : until ? Math.max(0, Number(until) * 1000 - Date.now()) : undefined
  return { kind: 'throttled', retryAfterMs }
}
const failure = (cli: string): NonNullable<Parameters<typeof run>[3]>['failed'] => (message, { stdout, stderr, timedOut }) => {
  if (cli === 'claude')
    try {
      claudeResult(stdout.trim())
    } catch (error) {
      if (error instanceof StepError) return error
    }
  let usage: StepResult['usage']
  if (cli === 'codex') {
    const turns = codexTurns(stdout)
    usage = turns?.usage
    if (turns?.error !== undefined && !timedOut) return codexFailed(turns.error, usage)
  }
  if (cli === 'pi')
    try {
      usage = piResult(stdout).usage
    } catch (error) {
      if (error instanceof StepError && error.usage) {
        if (!timedOut) return error
        usage = error.usage
      }
    }
  return new StepError(message, { usage, ...(timedOut ? { kind: 'stopped' } : busy(stderr.slice(-2000))) })
}

// `instructions` say who the agent is. They are its system prompt where the runner has one.
// `images` are pictures that belong to the prompt, in this order.
// `hide` are folders of this machine that it must not read. A worker in AWS never has them.
export type Step = { label: string; spec: Spec; writable: boolean; instructions?: string; hide?: string[]; images?: string[]; timeout?: number } & Cap
// `timeout` replaces the usual 15 minutes of a command line agent, in milliseconds.
// `paneStart` is how long a Herdr pane may take to run its first command.
type StepConfig = Pick<Config, 'accounts' | 'session' | 'agentcore' | 'ollama'> & { paneStart?: number }
// Whatever a runner returns or throws can quote a proxy address, and ends up in journals, reports and prompts.
export async function runStep(config: StepConfig, step: Step, cwd: string, prompt: string): Promise<StepResult> {
  try {
    const result = await perform(config, step, cwd, prompt)
    return { ...result, output: redact(result.output) }
  } catch (error) {
    // Not the original as the cause, which would bring its text along.
    throw new StepError(redact(error instanceof Error ? error.message : String(error)), error instanceof StepError ? error : {})
  }
}

async function perform(
  config: StepConfig, { label, spec, writable, instructions, maxCost, price, hide = [], images = [], timeout }: Step, cwd: string, prompt: string,
): Promise<StepResult> {
  checkCap(label, { ...spec, maxCost, price })
  const cap = maxCost !== undefined && price ? { maxCost, price } : undefined
  if (spec.runner === 'strands')
    return runStrands(spec, cwd, prompt, writable, {
      region: config.agentcore?.region, ollama: ollamaUrl(config.ollama), cap, instructions, images: images.map((path) => readFileSync(path)), execute: (at, argv, write) => isolated(at, argv, write, hide),
    })
  if (spec.runner === 'agentcore') {
    checkSpec(label, spec, config.agentcore)
    return runAgentCore(config.agentcore!, { model: spec.model, writable, prompt, cap, instructions, images: images.map((path) => readFileSync(path)) }, cwd)
  }
  return interruptible((interrupt) => external(config, { label, spec, writable, instructions, maxCost, hide, images, timeout }, cwd, prompt, interrupt))
}

let swept = false
async function external(
  config: StepConfig, { label, spec, writable, instructions, maxCost, hide, images = [], timeout }: Step, cwd: string, prompt: string, interrupt: AbortSignal,
): Promise<StepResult> {
  if (!swept) {
    swept = true
    try {
      sweep()
    } catch (error) {
      console.error('Could not look for copies of logins left by an earlier run: ' + (error as Error).message)
    }
  }
  const scratch = ownTemp()
  try {
    const responseDir = join(scratch, 'response')
    const answer = join(responseDir, 'answer.txt')
    const isPane = spec.runner === 'herdr'
    if (isPane && !writable) {
      mkdirSync(responseDir)
      prompt +=
        '\nSave the requested final answer in ' +
        answer +
        ' before exiting. Ask the user to approve leaving plan mode if needed.'
      console.log('Save the final response to', answer)
    }
    // Copies where the agent can read them, whatever is hidden from it.
    const pictures = images.map((path, i) => join(scratch, 'pictures', i + 1 + '.png'))
    if (pictures.length) {
      mkdirSync(join(scratch, 'pictures'))
      images.forEach((path, i) => copyFileSync(path, pictures[i]))
      prompt += '\nThe pictures, in order. Open every one before you answer: ' + pictures.join(', ')
    }
    const argv = cliArgs(spec, prompt, writable || isPane, maxCost, instructions)
    if (pictures.length && spec.cli === 'claude') argv.splice(1, 0, '--add-dir=' + join(scratch, 'pictures'))
    if (pictures.length && spec.cli === 'codex') argv.splice(-1, 0, ...pictures.map((path) => '--image=' + path))
    if (isPane && !writable && spec.cli !== 'pi') argv.splice(1, 0, '--add-dir', responseDir)
    const job = fenced(cwd, scratch, argv, writable, hide)
    if (isPane && !writable) job.env.HARNESS_RESPONSE = answer
    if (isPane) delete job.env.CI
    if (spec.cli === 'claude') {
      const account = spec.account || 'default'
      const source =
        process.env['CLAUDE_' + account.toUpperCase() + '_DIR'] ||
        config.accounts[account] ||
        (account === 'default' ? process.env.CLAUDE_CONFIG_DIR || '~/.claude' : undefined)
      if (!source) throw Error('Unknown Claude account ' + account)
      job.env.CLAUDE_CONFIG_DIR = join(scratch, '.claude')
      copyLogin(resolve(source.replace(/^~\//, homedir() + '/')), job.env.CLAUDE_CONFIG_DIR, [
        '.credentials.json',
        '.claude.json',
      ])
      if (process.env.ANTHROPIC_API_KEY) job.env.ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY
    } else if (spec.cli === 'codex') {
      job.env.CODEX_HOME = join(scratch, '.codex')
      copyLogin(process.env.CODEX_HOME || join(homedir(), '.codex'), job.env.CODEX_HOME, ['auth.json'])
      if (process.env.OPENAI_API_KEY) job.env.CODEX_API_KEY = process.env.OPENAI_API_KEY
    } else if (spec.cli === 'pi') {
      job.env.PI_CODING_AGENT_DIR = join(scratch, '.pi')
      job.env.PI_OFFLINE = '1'
      if (spec.provider === 'ollama') {
        const url = ollamaUrl(config.ollama)
        mkdirSync(job.env.PI_CODING_AGENT_DIR)
        writeFileSync(join(job.env.PI_CODING_AGENT_DIR, 'models.json'), JSON.stringify({
          providers: { ollama: { baseUrl: url + '/v1', api: 'openai-completions', apiKey: 'ollama', models: [{ id: spec.model }] } },
        }))
        // Pi sends plain HTTP through a configured proxy too, which cannot reach this address.
        const direct = [job.env.NO_PROXY ?? job.env.no_proxy, new URL(url).hostname].filter(Boolean).join(',')
        Object.assign(job.env, { NO_PROXY: direct, no_proxy: direct })
      } else {
        copyLogin(process.env.PI_CODING_AGENT_DIR || join(homedir(), '.pi/agent'), job.env.PI_CODING_AGENT_DIR, ['auth.json'])
        const key = spec.provider === 'openai' ? 'OPENAI_API_KEY' : 'ANTHROPIC_API_KEY'
        if (process.env[key]) job.env[key] = process.env[key]
      }
    } else if (process.env.GEMINI_API_KEY) job.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY
    if (isPane) return { output: await interactive(job, config.session, label, interrupt, writable ? undefined : answer, config.paneStart) }
    // Pi and Codex write every step of their work to stdout, Pi some of it more than once.
    const output = await run(job, timeout, spec.cli === 'pi' || spec.cli === 'codex' ? 256 * 1024 * 1024 : undefined, { signal: interrupt, failed: failure(spec.cli), began: (pid) => occupy(scratch, pid) })
    return spec.cli === 'claude' ? claudeResult(output) : spec.cli === 'pi' ? piResult(output) : spec.cli === 'codex' ? codexResult(output) : { output }
  } finally {
    discardOwn(scratch)
  }
}

export async function executeStep(config: Config, role: Role, cwd: string, prompt: string) {
  const writable = role === 'backend' || role === 'ui'
  return (await runStep(config, { label: role, spec: config.nodes[role], writable }, cwd, prompt)).output
}
