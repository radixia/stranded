import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { z } from 'zod'
import { dir, type Config, type Role, type Spec } from './config.js'
import { runStrands } from './strands-coder.js'
import { discard, environment, fenced, run, temp, type Job } from './process.js'

function copyLogin(source: string, target: string, files: string[]) {
  mkdirSync(target, { recursive: true })
  for (const file of files) {
    const path = join(source, file)
    if (lstatSync(path, { throwIfNoEntry: false })?.isFile()) copyFileSync(path, join(target, file))
  }
}

export function cliArgs(spec: Spec, prompt: string, writable: boolean) {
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
        ...(interactive ? [] : ['-p']),
        prompt,
      ]
    }
    case 'codex':
      return [
        'codex',
        ...(interactive ? [] : ['exec', '--ephemeral']),
        ...model,
        '--sandbox',
        writable ? 'workspace-write' : 'read-only',
        prompt,
      ]
    case 'agy':
      return ['agy', ...model, interactive ? '-i' : '-p', prompt]
    default:
      throw Error('Expected external CLI')
  }
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'"
const paneResponse = z.object({ result: z.object({ root_pane: z.object({ pane_id: z.string().min(1) }) }) })

// Wait for this specific interactive process to finish. Pane scrollback can contain
// previous results and the prompt itself, neither of which is a verdict.
async function interactive(job: Job, session: string, role: Role, answer: string) {
  const control = temp('stranded-pane-')
  const herdr = (...args: string[]) =>
    run({ cwd: dir, env: environment(), argv: ['herdr', '--session', session, ...args] }, 30_000)
  try {
    const created = await herdr('workspace', 'create', '--cwd', job.cwd, '--label', 'stranded-' + role)
    const pane = paneResponse.parse(JSON.parse(created)).result.root_pane.pane_id
    const script = join(control, 'launch.sh')
    const status = join(control, 'status')
    const env = Object.entries(job.env)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => k + '=' + v)
    const command = ['exec', ...job.argv.map(quote)].join(' ')
    const exports = env.map((entry) => 'export ' + quote(entry)).join('\n')
    const child = join(control, 'child.sh')
    writeFileSync(child, ['#!/bin/sh', 'rm -f ' + quote(child), exports, command].join('\n'), { mode: 0o700 })
    const start = '/usr/bin/env -i /bin/sh ' + quote(child)
    writeFileSync(
      script,
      [
        '#!/bin/sh',
        'cd ' + quote(job.cwd) + ' || exit 1',
        start,
        'echo $? > ' + quote(status + '.tmp'),
        'mv ' + quote(status + '.tmp') + ' ' + quote(status),
      ].join('\n'),
      { mode: 0o700 },
    )
    console.log('Herdr', session, pane, '— finish the ' + role + ' session and exit the CLI to continue.')
    await herdr('pane', 'run', pane, quote(script))
    const end = Date.now() + 3_600_000
    while (!existsSync(status)) {
      if (Date.now() > end) throw Error('Herdr session timed out')
      await sleep(500)
    }
    if (readFileSync(status, 'utf8').trim() !== '0') throw Error(role + ' CLI failed in Herdr')
    if (role === 'ui' || role === 'backend') return ''
    const stat = lstatSync(answer, { throwIfNoEntry: false })
    if (!stat?.isFile() || stat.size > 262144) throw Error('Missing or invalid response file: ' + answer)
    return readFileSync(answer, 'utf8').trim()
  } finally {
    discard(control)
  }
}

export async function executeStep(config: Config, role: Role, cwd: string, prompt: string) {
  const spec = config.nodes[role]
  const writable = role === 'backend' || role === 'ui'
  if (spec.runner === 'strands') return runStrands(spec, cwd, prompt, writable)
  const scratch = temp()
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
    const argv = cliArgs(spec, prompt, writable || isPane)
    if (isPane && !writable) argv.splice(1, 0, '--add-dir', responseDir)
    const job = fenced(cwd, scratch, argv, writable)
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
    } else if (process.env.GEMINI_API_KEY) job.env.GEMINI_API_KEY = process.env.GEMINI_API_KEY
    return isPane ? await interactive(job, config.session, role, answer) : await run(job)
  } finally {
    discard(scratch)
  }
}
