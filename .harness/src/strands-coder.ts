import { availableParallelism } from 'node:os'
import { resolve } from 'node:path'
import { APIConnectionError as AnthropicConnectionError } from '@anthropic-ai/sdk'
import {
  AfterModelCallEvent, Agent, ImageBlock, BeforeModelCallEvent, ContextWindowOverflowError, MaxTokensError, ModelNetworkError, ModelRetryStrategy,
  ModelThrottledError, TextBlock, tool, type Model,
} from '@strands-agents/sdk'
import { AnthropicModel } from '@strands-agents/sdk/models/anthropic'
import { OpenAIModel } from '@strands-agents/sdk/models/openai'
import { APIConnectionError as OpenAIConnectionError } from 'openai'
import { z } from 'zod'
import { dir, ollamaUrl, type Spec } from './config.js'
import { Gate, interruptible, isolated, priced, StepError, unused, type Usage } from './process.js'

export const fsTool = resolve(dir, 'tools/fs.sh')
export type Execute = (cwd: string, argv: string[], writable: boolean) => Promise<string>
export type StepResult = { output: string; usage?: Usage }

// Starting a process stops the whole controller for some milliseconds, and hundreds of sandboxes at once stop
// it for seconds. A configured command can run for minutes, so it must not hold up the file tool.
const files = new Gate(2 * availableParallelism())
const commands = new Gate(2 * availableParallelism())

// Tools run in the write sandbox unless the caller has a stronger boundary, as the AgentCore worker does.
// `waited` hears how long a call stood in line.
export function workspaceTools(
  cwd: string, writable: boolean, custom?: string, execute: Execute = isolated, waited: (ms: number) => void = () => {},
) {
  const queued = async (gate: Gate, argv: string[]) => {
    const begin = Date.now()
    const leave = await gate.enter()
    try {
      waited(Date.now() - begin)
      return await execute(cwd, argv, writable)
    } finally {
      leave()
    }
  }
  const file = tool({
    name: 'workspace_file',
    description:
      'List a directory or read a file by relative path. Use "." for the root.' +
      (writable ? ' Write a complete file with content.' : ''),
    inputSchema: z.object({
      action: z.enum(['list', 'read', 'write']),
      path: z.string(),
      content: z.string().optional(),
    }),
    callback: async ({ action, path, content }) => {
      if (action === 'write' && (!writable || content === undefined))
        throw Error('Write not allowed or missing content')
      return queued(files, [fsTool, action, path, ...(content === undefined ? [] : [content])])
    },
  })
  if (!custom) return [file] as const
  const executable = custom.includes('/') ? resolve(dir, custom) : custom
  const command = tool({
    name: 'custom_harness',
    description: 'Run the configured executable ' + custom + ' with an argument array.',
    inputSchema: z.object({ args: z.array(z.string()) }),
    callback: async ({ args }) => queued(commands, [executable, ...args]),
  })
  return [file, command] as const
}

// The provider SDKs also retry by themselves. Two layers multiply the requests to a service that already has
// too many, so only Retries below does it.
async function createModel(spec: Spec, region?: string, ollama = ollamaUrl()): Promise<Model> {
  const clientConfig = { maxRetries: 0 }
  // Without a key of its own, the client would send the one for OpenAI to this server.
  if (spec.provider === 'ollama')
    return new OpenAIModel({ api: 'chat', modelId: spec.model, apiKey: 'ollama', clientConfig: { ...clientConfig, baseURL: ollama + '/v1' } })
  if (spec.provider === 'openai') return new OpenAIModel({ modelId: spec.model, clientConfig })
  // Every turn sends the whole conversation again. From the cache, that costs a tenth.
  const cacheConfig = { strategy: 'auto' } as const
  if (spec.provider !== 'bedrock') return new AnthropicModel({ modelId: spec.model, clientConfig, cacheConfig })
  region ??= process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION
  // Strands would silently pick us-west-2, which can break data residency rules.
  if (!region) throw Error('Set agentcore.region or AWS_REGION to use Bedrock')
  const { BedrockModel } = await import('@strands-agents/sdk/models/bedrock')
  return new BedrockModel({ modelId: spec.model, region, clientConfig: { maxAttempts: 1 }, cacheConfig })
}

type Reason = {
  message?: string; name?: string; status?: number; type?: string; code?: unknown; cause?: unknown
  headers?: Headers; $metadata?: { httpStatusCode?: number }; $response?: { headers?: Record<string, string> }
}
// Some of these arrive inside an answer that started well, so without a status.
const temporaryNames =
  /^(?:overloaded_error|api_error|rate_limit_error|server_error|server_is_overloaded|rate_limit_exceeded|(?:throttling|serviceUnavailable|internalServer|modelStreamError|modelTimeout)Exception|UND_ERR_.+|ERR_HTTP2_.+|ECONNRESET|EPIPE|ETIMEDOUT)$/i
const temporaryText = /^(?:terminated|Stream ended without completing a message)$/
// 'fault' is worth waiting for. 'garbage' is an answer that cannot be read: a new one is usually fine.
export function judge(error: unknown): { kind?: 'fault' | 'garbage'; throttled: boolean; refused: boolean; retryAfterMs: number } {
  let throttled = false
  let refused = false
  let kind: 'fault' | 'garbage' | undefined
  let retryAfterMs = 0
  let e = error as Reason | undefined
  for (let depth = 0; e && typeof e === 'object' && depth < 6; depth++, e = e.cause as Reason | undefined) {
    const status = e.status ?? e.$metadata?.httpStatusCode
    const asked = e.headers?.get?.('retry-after') ?? e.$response?.headers?.['retry-after']
    if (asked) retryAfterMs = Math.max(0, /^[\d.]+$/.test(asked) ? Number(asked) * 1000 : Date.parse(asked) - Date.now()) || 0
    if (status !== undefined && status >= 400 && ![408, 409, 429].includes(status) && status < 500) return { throttled: false, refused: true, retryAfterMs }
    // An answer that began has status 200, and one that never reached the provider has none.
    if ((status !== undefined && status >= 400) || e.code === 'ECONNREFUSED' || e.code === 'ENOTFOUND') refused = true
    if (e instanceof ModelThrottledError || status === 429 || status === 529) throttled = true
    if (
      e instanceof ModelThrottledError || e instanceof ModelNetworkError ||
      e instanceof AnthropicConnectionError || e instanceof OpenAIConnectionError ||
      (status !== undefined && status !== 200) || temporaryText.test(e.message ?? '') ||
      [e.name, e.type, e.code].some((name) => typeof name === 'string' && temporaryNames.test(name))
    ) kind = 'fault'
    else if (e instanceof SyntaxError || /^(?:unable to parse tool input JSON|Truncated event message)/.test(e.message ?? ''))
      kind ??= 'garbage'
  }
  return { kind, throttled, refused, retryAfterMs }
}

// One failed request must not throw away an agent's work so far. Waits have full jitter on top of what the
// provider asks for: hundreds of agents told to wait a second would otherwise all come back together.
class Retries extends ModelRetryStrategy {
  readonly name = 'stranded:retries'
  constructor(private readonly waited: (ms: number) => void) {
    super()
  }
  protected computeRetryDecision({ error, attemptCount }: AfterModelCallEvent) {
    const { kind, retryAfterMs } = judge(error)
    // A provider that asks for longer has run out of quota. That is for the controller to handle.
    if (!kind || attemptCount >= (kind === 'fault' ? 9 : 3) || retryAfterMs > 300_000) return { retry: false as const }
    const waitMs = retryAfterMs + Math.random() * Math.min(60_000, 1000 * 2 ** attemptCount)
    this.waited(waitMs)
    return { retry: true as const, waitMs }
  }
}

// An agent has 15 minutes to work. Standing in line for a sandbox or a busy provider does not count, up to as
// much again: with hundreds of agents it says nothing about this one.
const WORK = 900_000
export function clock(work = WORK) {
  const controller = new AbortController()
  const begin = Date.now()
  let end = begin + work
  let timer: NodeJS.Timeout
  const arm = () => {
    clearTimeout(timer)
    timer = setTimeout(() => controller.abort(), end - Date.now()).unref()
  }
  arm()
  return {
    signal: controller.signal,
    waited(ms: number) {
      end = Math.min(end + ms, begin + 2 * work)
      arm()
    },
    stop: () => clearTimeout(timer),
  }
}

type Options = {
  model?: Model; region?: string; ollama?: string; execute?: Execute; signal?: AbortSignal
  cap?: { maxCost: number; price: { input: number; output: number } }
  // Who the agent is. The rules every agent follows stay in front.
  instructions?: string
  // PNG files that belong to the prompt.
  images?: Uint8Array[]
}
export const runStrands = (spec: Spec, cwd: string, prompt: string, writable: boolean, options: Options = {}) =>
  interruptible((interrupt) => work(spec, cwd, prompt, writable, options, interrupt))

async function work(
  spec: Spec, cwd: string, prompt: string, writable: boolean,
  { model, region, ollama, execute, signal, cap, instructions, images = [] }: Options, interrupt: AbortSignal,
): Promise<StepResult> {
  const time = clock()
  const agent = new Agent({
    model: model ?? (await createModel(spec, region, ollama)),
    tools: [...workspaceTools(cwd, writable, spec.customHarness, execute, time.waited)],
    systemPrompt:
      'Work only in this checkout. The controller handles Git and runs the test suite. Follow the requested response format.' +
      (instructions ? '\n\n' + instructions : ''),
    printer: false,
    retryStrategy: new Retries(time.waited),
  })
  // Requests that were neither answered in full nor refused. They may be billed, and nobody says how much.
  let unknown = 0
  agent.addHook(BeforeModelCallEvent, () => void unknown++)
  agent.addHook(AfterModelCallEvent, ({ error }) => {
    if (!error || judge(error).refused) unknown--
  })
  // Failed steps cost money too. Zero means that nothing was used, and undefined that we cannot tell.
  const used = (): Usage => {
    const { inputTokens, outputTokens, cacheReadInputTokens, cacheWriteInputTokens } = agent.metrics.accumulatedUsage
    // OpenAI counts cached tokens in the input too, and here they get no discount.
    if (spec.provider === 'openai' || !(cacheReadInputTokens || cacheWriteInputTokens)) return { inputTokens, outputTokens }
    return { inputTokens, outputTokens, cacheReadTokens: cacheReadInputTokens ?? 0, cacheWriteTokens: cacheWriteInputTokens ?? 0 }
  }
  const usage = (): Usage | undefined =>
    // Nobody sends a bill for a model on a machine of your own.
    spec.provider === 'ollama' ? { ...used(), costUsd: 0 } : unused(used()) && unknown ? undefined : used()
  let capped = false
  // The SDK has limits on tokens, but input and output have different prices.
  if (cap)
    agent.addHook(BeforeModelCallEvent, (event) => {
      if (priced(used(), cap.price) < cap.maxCost) return
      capped = true
      event.cancel = 'at the cost limit'
    })
  try {
    // The process is about to end: do not wait for a tool or a provider that ignores the signal.
    const interrupted = new Promise<never>((_, reject) => interrupt.addEventListener('abort', () => reject(interrupt.reason)))
    const response = await Promise.race([interrupted, agent.invoke(images.length ? [...images.map((bytes) => new ImageBlock({ format: 'png', source: { bytes } })), new TextBlock(prompt)] : prompt, {
      limits: { turns: 60 },
      cancelSignal: AbortSignal.any([time.signal, interrupt, ...(signal ? [signal] : [])]),
    })])
    if (capped) throw new StepError('Agent stopped: at the cost limit of $' + cap!.maxCost + ' for one call', { kind: 'stopped' })
    if (response.stopReason !== 'endTurn')
      throw new StepError('Agent stopped: ' + (time.signal.aborted ? 'out of time' : response.stopReason), { kind: 'stopped' })
    return { output: response.toString().trim(), usage: usage() }
  } catch (error) {
    const { throttled, retryAfterMs } = judge(error)
    const full = error instanceof MaxTokensError || error instanceof ContextWindowOverflowError
    throw new StepError(error instanceof Error ? error.message : String(error), {
      usage: usage(),
      kind: throttled ? 'throttled' : full ? 'stopped' : error instanceof StepError ? error.kind : undefined,
      retryAfterMs: throttled && retryAfterMs ? retryAfterMs : undefined,
    })
  } finally {
    time.stop()
  }
}
