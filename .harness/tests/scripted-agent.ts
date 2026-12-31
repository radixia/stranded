// What a scripted model decides, from the conversation alone, so that a repeated request gets the same
// answer. It builds the sample features of simulate.ts, through whatever tools the runner gives it.
import { existsSync, readdirSync, readFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { priceSample, sample } from './samples.js'

export type Action = { action: 'list' | 'read' | 'write'; path: string; content?: string }
export type Result = Action & { text: string; failed: boolean }
export type Turn = { actions: Action[] } | { answer: string }

const read = (path: string): Action => ({ action: 'read', path })
const write = (path: string, content: string): Action => ({ action: 'write', path, content })

export function decide(prompt: string, results: Result[]): Turn {
  // A test can send its own script: actions to take one after the other, then an answer.
  if (prompt.startsWith('{"actions"')) {
    const { actions, answer } = JSON.parse(prompt) as { actions: Action[]; answer?: string }
    return results.length < actions.length ? { actions: [actions[results.length]] } : { answer: answer ?? 'Done' }
  }
  if (prompt.startsWith('Return just a Markdown')) return { answer: '# Feature\n\nSample specification.' }
  const verdict = prompt.match(/\{"verdict".*?\}/)?.[0]
  if (verdict) {
    const specs = [...new Set(prompt.match(/docs\/architecture\/specs\/[a-z0-9-]+\.md/g) ?? [])]
    if (!results.length) return { actions: [{ action: 'list', path: 'src' }, ...specs.map(read)] }
    return { answer: results.some((r) => r.failed) ? 'Cannot read ' + JSON.stringify(results) : verdict }
  }
  const name = prompt.match(/^Read docs\/architecture\/specs\/([a-z0-9-]+)\.md/)?.[1]
  if (!name) return { answer: 'Unknown task' }
  const last = (path: string) => results.filter((r) => r.action !== 'write' && r.path === path).at(-1)?.text ?? ''
  if (!results.length)
    return { actions: [
      read('docs/architecture/specs/' + name + '.md'), read('src/price.mjs'), read('src/index.mjs'),
      { action: 'list', path: 'src' },
    ] }
  const users = last('src').split('\n').filter((file) => name.startsWith('changes') && file.startsWith('uses'))
  const unread = users.filter((file) => !results.some((r) => r.path === 'src/' + file))
  if (unread.length) return { actions: unread.map((file) => read('src/' + file)) }
  if (!results.some((r) => r.action === 'write')) {
    const files = sample(name, last('src/price.mjs'), last('src/index.mjs'))
    if (name.startsWith('changes')) {
      files.push(...priceSample)
      for (const file of users) files.push(['src/' + file, last('src/' + file).replace('cents(1) +', 'cents(1).amount +')])
    }
    return { actions: files.map(([path, content]) => write(path, content)) }
  }
  if (!results.some((r) => r.action === 'read' && r.path === 'test/' + name + '.test.mjs'))
    return { actions: [read('test/' + name + '.test.mjs')] }
  return { answer: 'Implemented ' + name }
}

// For stand-ins of the command line agents, which have their own file tools.
export function play(prompt: string, cwd: string, allow: (action: Action) => void = () => {}) {
  const results: Result[] = []
  for (;;) {
    const turn = decide(prompt, results)
    if ('answer' in turn) return turn.answer
    for (const action of turn.actions) {
      allow(action)
      const path = join(cwd, action.path)
      const result = { ...action, text: '', failed: false }
      if (action.action === 'write') {
        mkdirSync(dirname(path), { recursive: true })
        writeFileSync(path, action.content!)
      } else if (!existsSync(path)) result.failed = true
      else result.text = action.action === 'list' ? readdirSync(path).join('\n') : readFileSync(path, 'utf8')
      results.push(result)
    }
  }
}
