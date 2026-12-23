import { Agent, tool } from '@strands-agents/sdk'
import { AnthropicModel } from '@strands-agents/sdk/models/anthropic'
import { OpenAIModel } from '@strands-agents/sdk/models/openai'
import { z } from 'zod'
import { resolve } from 'node:path'
import { dir, type Spec } from './config.js'
import { isolated } from './process.js'

export const fsTool = resolve(dir, 'tools/fs.sh')
export function workspaceTools(cwd: string, writable: boolean, custom?: string) {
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
      return isolated(cwd, [fsTool, action, path, ...(content === undefined ? [] : [content])], writable)
    },
  })
  if (!custom) return [files] as const
  const executable = custom.includes('/') ? resolve(dir, custom) : custom
  const command = tool({
    name: 'custom_harness',
    description: 'Run the configured executable ' + custom + ' with an argument array.',
    inputSchema: z.object({ args: z.array(z.string()) }),
    callback: async ({ args }) => isolated(cwd, [executable, ...args], writable),
  })
  return [files, command] as const
}

export async function runStrands(spec: Spec, cwd: string, prompt: string, writable: boolean) {
  const model =
    spec.provider === 'openai'
      ? new OpenAIModel({ modelId: spec.model })
      : new AnthropicModel({ modelId: spec.model })
  const agent = new Agent({
    model,
    tools: [...workspaceTools(cwd, writable, spec.customHarness)],
    systemPrompt:
      'Work only in this checkout. The controller handles Git and runs the test suite. Follow the requested response format.',
    printer: false,
  })
  const response = await agent.invoke(prompt, {
    limits: { turns: 60 },
    cancelSignal: AbortSignal.timeout(900_000),
  })
  if (response.stopReason !== 'endTurn') throw Error('Agent stopped: ' + response.stopReason)
  return response.toString().trim()
}
