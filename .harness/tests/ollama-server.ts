// Stands in for Ollama: the part of its OpenAI-compatible API that agents use, without a model. It asks for one
// tool call, then answers with what the tool returned.
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

export type Asked = { url: string; key?: string; model: string; tools: string[] }
export async function ollama(call: (tools: string[]) => { name: string; input: object } | undefined, action: (url: string, asked: Asked[]) => Promise<void>, status = 200) {
  const asked: Asked[] = []
  const server = createServer(async (request, response) => {
    let raw = ''
    for await (const part of request) raw += part
    const body = JSON.parse(raw)
    const tools = (body.tools ?? []).map((tool: any) => tool.function.name)
    asked.push({ url: request.url!, key: request.headers.authorization, model: body.model, tools })
    if (status !== 200) return void response.writeHead(status, { 'content-type': 'application/json' }).end('{"error":{"message":"no such model"}}')
    const result = body.messages.at(-1).role === 'tool' ? body.messages.at(-1).content : undefined
    const use = result === undefined ? call(tools) : undefined
    const text = typeof result === 'string' ? result : JSON.stringify(result ?? 'nothing to do')
    const send = (delta: object, finish: string | null, usage?: object) => response.write('data: ' + JSON.stringify({
      id: 'x', object: 'chat.completion.chunk', created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finish }], usage,
    }) + '\n\n')
    response.writeHead(200, { 'content-type': 'text/event-stream' })
    send(use
      ? { role: 'assistant', tool_calls: [{ index: 0, id: 'call_1', type: 'function', function: { name: use.name, arguments: JSON.stringify(use.input) } }] }
      : { role: 'assistant', content: 'done: ' + text }, null)
    send({}, use ? 'tool_calls' : 'stop', { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 })
    response.end('data: [DONE]\n\n')
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  try {
    await action('http://127.0.0.1:' + (server.address() as AddressInfo).port, asked)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
