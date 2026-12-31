import { Agent, tool, type Model } from '@strands-agents/sdk'
import { AnthropicModel } from '@strands-agents/sdk/models/anthropic'
import { OpenAIModel } from '@strands-agents/sdk/models/openai'
import { z } from 'zod'
import { resolve } from 'node:path'
import { dir, type Spec } from './config.js'
import { isolated } from './process.js'

export const fsTool = resolve(dir, 'tools/fs.sh')
export type Execute = (cwd: string, argv: string[], writable: boolean) => Promise<string>
export type Usage = { inputTokens: number; outputTokens: number; costUsd?: number }
export type StepResult = { output: string; usage?: Usage }

// Tools run in the write sandbox unless the caller has a stronger boundary, as the AgentCore worker does.
export function workspaceTools(cwd: string, writable: boolean, custom?: string, execute: Execute = isolated) {
  const files = tool({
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
      return execute(cwd, [fsTool, action, path, ...(content === undefined ? [] : [content])], writable)
    },
  })
  if (!custom) return [files] as const
  const executable = custom.includes('/') ? resolve(dir, custom) : custom
  const command = tool({
    name: 'custom_harness',
    description: 'Run the configured executable ' + custom + ' with an argument array.',
    inputSchema: z.object({ args: z.array(z.string()) }),
    callback: async ({ args }) => execute(cwd, [executable, ...args], writable),
  })
  return [files, command] as const
}

async function createModel(spec: Spec, region?: string): Promise<Model> {
  if (spec.provider === 'openai') return new OpenAIModel({ modelId: spec.model })
  if (spec.provider !== 'bedrock') return new AnthropicModel({ modelId: spec.model })
  region ??= process.env.AWS_REGION || process.env.AWS_DEFAULT_REGION
  // Strands would silently pick us-west-2, which can break data residency rules.
  if (!region) throw Error('Set agentcore.region or AWS_REGION to use Bedrock')
  const { BedrockModel } = await import('@strands-agents/sdk/models/bedrock')
  return new BedrockModel({ modelId: spec.model, region })
}

type Options = { model?: Model; region?: string; execute?: Execute; signal?: AbortSignal }
export async function runStrands(
  spec: Spec,
  cwd: string,
  prompt: string,
  writable: boolean,
  { model, region, execute, signal }: Options = {},
): Promise<StepResult> {
  const agent = new Agent({
    model: model ?? (await createModel(spec, region)),
    tools: [...workspaceTools(cwd, writable, spec.customHarness, execute)],
    systemPrompt:
      'Work only in this checkout. The controller handles Git and runs the test suite. Follow the requested response format.',
    printer: false,
  })
  const timeout = AbortSignal.timeout(900_000)
  const response = await agent.invoke(prompt, {
    limits: { turns: 60 },
    cancelSignal: signal ? AbortSignal.any([timeout, signal]) : timeout,
  })
  if (response.stopReason !== 'endTurn') throw Error('Agent stopped: ' + response.stopReason)
  const used = response.metrics?.accumulatedUsage
  return {
    output: response.toString().trim(),
    usage: used && { inputTokens: used.inputTokens, outputTokens: used.outputTokens },
  }
}
