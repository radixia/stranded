import { z } from 'zod'

// What the controller and a worker say to each other in POST /invocations.
// Both sides validate everything: neither trusts the other's bytes.
export const VERSION = 5
export const SESSION_HEADER = 'x-amzn-bedrock-agentcore-runtime-session-id'

// InvokeAgentRuntime takes at most 100,000,000 bytes, so the base64 checkout, prompt and
// envelope must fit in that together.
// https://docs.aws.amazon.com/bedrock-agentcore/latest/APIReference/API_InvokeAgentRuntime.html
export const MAX_REQUEST = 100_000_000
export const MAX_PATCH = 10 * 1024 * 1024
export const MAX_OUTPUT = 1024 * 1024
// A full patch in base64, the longest answer with every character escaped, and an envelope.
export const MAX_RESPONSE = Math.ceil((MAX_PATCH * 4) / 3) + MAX_OUTPUT * 6 + 4096

// The agent itself stops after 15 minutes. The rest is for upload, cold start and packaging.
export const JOB_TIMEOUT = 1_200_000
// A worker that hears nothing for this long assumes its controller died and stops spending.
export const LEASE = 180_000

const jobId = z.uuid()
export const request = z.discriminatedUnion('action', [
  z.strictObject({
    version: z.literal(VERSION),
    action: z.literal('start'),
    jobId,
    prompt: z.string().min(1),
    instructions: z.string().min(1).max(20_000).optional(),
    // PNG files that belong to the prompt.
    images: z.array(z.base64()).max(32).optional(),
    model: z.string().min(1),
    region: z.string().min(1),
    writable: z.boolean(),
    // The worker stops the agent at this amount. The controller still counts what the worker reports.
    cap: z.strictObject({
      maxCost: z.number().positive(),
      price: z.strictObject({ input: z.number().nonnegative(), output: z.number().nonnegative() }),
    }).optional(),
    checkout: z.base64(),
  }),
  z.strictObject({ version: z.literal(VERSION), action: z.enum(['status', 'stop']), jobId }),
])
export type Request = z.infer<typeof request>
export type Start = Extract<Request, { action: 'start' }>

// Far more than an agent can use in its 60 turns. A worker must not be able to spend the budget with a number.
const input = z.number().int().min(0).max(2e8)
const usage = z.strictObject({
  inputTokens: input, outputTokens: z.number().int().min(0).max(2e7), cacheReadTokens: input.optional(), cacheWriteTokens: input.optional(),
})
export const MAX_RETRY_AFTER = 3_600_000
const reply = { version: z.literal(VERSION), jobId }
export const response = z.discriminatedUnion('status', [
  z.strictObject({ ...reply, status: z.enum(['running', 'unknown', 'stopped']) }),
  z.strictObject({
    ...reply,
    status: z.literal('failed'),
    error: z.string().max(2000),
    usage: usage.optional(),
    kind: z.enum(['stopped', 'throttled']).optional(),
    retryAfterMs: z.number().min(0).max(MAX_RETRY_AFTER).optional(),
  }),
  z.strictObject({
    ...reply,
    status: z.literal('done'),
    output: z.string().max(MAX_OUTPUT),
    usage: usage.optional(),
    patch: z.base64().optional(),
  }),
])
export type Response = z.infer<typeof response>
