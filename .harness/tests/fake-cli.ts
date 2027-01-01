// Stands in for the `claude` and `codex` commands, with the options and output that their documentation gives
// for scripts. It refuses what it does not know, so that a wrong option fails the test.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { play, type Action } from './scripted-agent.js'

const [cli, ...args] = process.argv.slice(2)
const fail = (text: string): never => {
  console.error(text)
  process.exit(1)
}
const need = (ok: unknown, what: string) => ok || fail('fake ' + cli + ': ' + what)
const text = { type: 'string' as const }
if (cli === 'claude') {
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
    print: { type: 'boolean', short: 'p' }, model: text, effort: text, 'permission-mode': text, settings: text, 'output-format': text,
    'max-budget-usd': text, 'append-system-prompt': text,
  } })
  const mode = values['permission-mode']!
  need(values.print && values.model && values['output-format'] === 'json', 'wrong options')
  need(['default', 'acceptEdits', 'plan'].includes(mode), 'unknown permission mode')
  need(process.env.ANTHROPIC_API_KEY || existsSync(join(process.env.CLAUDE_CONFIG_DIR!, '.credentials.json')), 'not logged in')
  need(Number(values['max-budget-usd']) === 5, 'the cap of the route is missing')
  need(values['append-system-prompt']?.trim(), 'the instructions of the role are missing')
  const hooks = JSON.parse(values.settings!).hooks.PreToolUse as { matcher: string; hooks: { command: string }[] }[]
  const result = play(positionals[0], process.cwd(), ({ action, path, content }: Action) => {
    if (action !== 'write') return
    need(mode === 'acceptEdits', 'nobody can approve this edit')
    const input = JSON.stringify({
      session_id: 'fake', cwd: process.cwd(), permission_mode: mode, hook_event_name: 'PreToolUse', tool_name: 'Write',
      tool_input: { file_path: join(process.cwd(), path), content },
    })
    for (const { command } of hooks.filter(({ matcher }) => RegExp('^(?:' + matcher + ')$').test('Write')).flatMap((group) => group.hooks)) {
      const { status, stderr } = spawnSync('/bin/sh', ['-c', command], { input, encoding: 'utf8' })
      need(status === 0, 'hook refused: ' + stderr)
    }
  })
  console.log(JSON.stringify({
    type: 'result', subtype: 'success', is_error: false, duration_ms: 1, num_turns: 3, result, session_id: 'fake',
    total_cost_usd: 0.01, usage: { input_tokens: 100, output_tokens: 20, cache_read_input_tokens: 1000, cache_creation_input_tokens: 0 },
  }))
} else {
  need(cli === 'codex' && args.shift() === 'exec', 'expected codex exec')
  const { values, positionals } = parseArgs({ args, allowPositionals: true, options: { json: { type: 'boolean' }, ephemeral: { type: 'boolean' }, model: text, sandbox: text } })
  need(values.json && values.ephemeral && values.model, 'wrong options')
  need(process.env.CODEX_API_KEY || existsSync(join(process.env.CODEX_HOME!, 'auth.json')), 'not logged in')
  const result = play(positionals[0], process.cwd(), ({ action }) =>
    void need(action !== 'write' || ['workspace-write', 'danger-full-access'].includes(values.sandbox as string), 'the sandbox is read-only'))
  // As printed by version 0.172.0, where an item of type error is only a warning.
  for (const event of [
    { type: 'thread.started', thread_id: 'fake' }, { type: 'turn.started' },
    { type: 'item.completed', item: { id: 'item_0', type: 'error', message: 'Exceeded skills context budget.' } },
    { type: 'item.completed', item: { id: 'item_1', type: 'agent_message', text: result } },
    { type: 'turn.completed', usage: { input_tokens: 1100, cached_input_tokens: 1000, cache_write_input_tokens: 0, output_tokens: 20, reasoning_output_tokens: 5 } },
  ]) console.log(JSON.stringify(event))
}
