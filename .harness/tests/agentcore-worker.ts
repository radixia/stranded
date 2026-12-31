// The real worker with a scripted model. Only tests start this file: the shipped worker has no such hook.
import { Model, type Message, type ModelStreamEvent } from '@strands-agents/sdk'
import { setTimeout as sleep } from 'node:timers/promises'
import { serve } from '../src/agentcore/worker.js'

type Action = { action: string; path: string; content?: string }
// Prompts from the pipeline, or a JSON script: file actions to take, then the answer to give.
function script(prompt: string): { actions: Action[]; answer?: string; hang?: boolean } {
  if (prompt.startsWith('{')) return JSON.parse(prompt)
  if (prompt.startsWith('Return just a Markdown')) return { actions: [], answer: '# Approved' }
  const role = prompt.match(/implement the (backend|ui) portion/)?.[1]
  if (role) return { actions: [{ action: 'write', path: role + '.txt', content: role + '\n' }], answer: 'Done' }
  return {
    actions: [{ action: 'read', path: 'backend.txt' }, { action: 'read', path: 'ui.txt' }],
    answer: prompt.match(/\{"verdict".*\}$/)?.[0],
  }
}

class Scripted extends Model {
  updateConfig() {}
  getConfig() {
    return { modelId: 'scripted' }
  }
  async *stream(messages: Message[]): AsyncIterable<ModelStreamEvent> {
    const text = messages[0].content.map((block) => (block.type === 'textBlock' ? block.text : '')).join('')
    const { actions, answer, hang } = script(text)
    const pictures = messages[0].content.flatMap((block) => (block.type === 'imageBlock' && block.source.type === 'imageSourceBytes' ? [Buffer.from(block.source.bytes).toString()] : []))
    const turn = messages.filter((message) => message.role === 'assistant').length
    if (hang) await sleep(600_000, undefined, { ref: false })
    const results = messages.flatMap((message) => message.content).filter((block) => block.type === 'toolResultBlock')
    yield { type: 'modelMessageStartEvent', role: 'assistant' }
    if (turn < actions.length) {
      yield {
        type: 'modelContentBlockStartEvent',
        start: { type: 'toolUseStart', name: 'workspace_file', toolUseId: 'tool-' + turn },
      }
      yield {
        type: 'modelContentBlockDeltaEvent',
        delta: { type: 'toolUseInputDelta', input: JSON.stringify(actions[turn]) },
      }
    } else {
      yield { type: 'modelContentBlockStartEvent' }
      yield {
        type: 'modelContentBlockDeltaEvent',
        delta: { type: 'textDelta', text: pictures.length ? pictures.join() : answer ?? JSON.stringify(results.map((result) => result.status)) },
      }
    }
    yield { type: 'modelContentBlockStopEvent' }
    yield { type: 'modelMessageStopEvent', stopReason: turn < actions.length ? 'toolUse' : 'endTurn' }
    yield { type: 'modelMetadataEvent', usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 } }
  }
}

await serve({ model: () => new Scripted(), lease: Number(process.env.TEST_LEASE ?? 60_000) })
