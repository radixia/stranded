import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configure, dir, type Config, type Role } from '../src/config.js'
import { git, head } from '../src/git.js'
import { pipeline } from '../src/pipeline.js'
import { discard, isolated, temp } from '../src/process.js'
import { fsTool } from '../src/strands-coder.js'

async function fixture(action: (config: Config, base: string) => Promise<void>) {
  const repo = temp('stranded fixture ')
  try {
    await git(repo, 'init', '-b', 'main')
    await git(repo, 'config', 'core.hooksPath', '/dev/null')
    await git(repo, 'config', 'commit.gpgSign', 'false')
    await git(repo, 'config', 'user.name', 'Local test')
    await git(repo, 'config', 'user.email', 'fixture@example.invalid')
    await git(repo, 'commit', '--allow-empty', '-m', 'initial')
    const cfg = configure(['--repo', repo, 'Build a feature'])
    cfg.setup = []
    cfg.gates = {
      backend: { maxRetries: 0, commands: [['test', '-f', 'backend.txt']] },
      ui: { maxRetries: 0, commands: [['test', '-f', 'ui.txt']] },
      verifier: {
        maxRetries: 0,
        commands: [
          ['test', '-f', 'backend.txt'],
          ['test', '-f', 'ui.txt'],
        ],
      },
    }
    await action(cfg, await head(repo))
    assert.equal((await git(repo, 'worktree', 'list', '--porcelain')).match(/^worktree /gm)?.length, 1)
  } finally {
    discard(repo)
  }
}
const yes = async () => true
async function fake(_cfg: Config, role: Role, cwd: string, _prompt: string) {
  if (role === 'architect') return '# Approved'
  assert.equal(readFileSync(join(cwd, 'docs/architecture/current-spec.md'), 'utf8'), '# Approved\n')
  if (role === 'verifier') return JSON.stringify({ verdict: 'pass', commit: await head(cwd) })
  writeFileSync(join(cwd, role + '.txt'), role)
  return ''
}

test('real Strands graph runs both roles concurrently, retries and fast-forwards only the verified commit', async () => {
  await fixture(async (config) => {
    config.merge = true
    config.gates.backend.maxRetries = 1
    let arrivals = 0,
      retries = 0,
      reviewed = ''
    let ready: () => void
    const both = new Promise<void>((r) => {
      ready = r
    })
    const timer = setTimeout(() => ready(), 5000)
    try {
      const result = await pipeline(
        config,
        async (c, role, cwd, prompt) => {
          if (role === 'backend' || role === 'ui') {
            if (++arrivals === 2) ready()
            await both
            assert.ok(arrivals >= 2, 'parallel scheduling')
            if (role === 'backend' && retries++ === 0) return ''
          }
          if (role === 'verifier') reviewed = await head(cwd)
          return fake(c, role, cwd, prompt)
        },
        yes,
      )
      assert.equal(retries, 2)
      assert.equal(await head(config.repo), reviewed)
      assert.equal(result.commit, reviewed)
      assert.equal(await git(config.repo, 'status', '--porcelain'), '')
    } finally {
      clearTimeout(timer)
    }
  })
})

test('by default only a verified review branch is created', async () => {
  await fixture(async (config, base) => {
    const result = await pipeline(config, fake, yes)
    assert.equal(await head(config.repo), base)
    assert.equal(await git(config.repo, 'rev-parse', result.branch), result.commit)
  })
})

for (const reason of ['rejected', 'gate', 'conflict', 'negative', 'wrong hash', 'dirty QA', 'moving main']) {
  test('fail closed: ' + reason, async () =>
    fixture(async (config, base) => {
      config.merge = true
      let expected = base
      let qaCalls = 0
      await assert.rejects(
        pipeline(
          config,
          async (c, role, cwd, prompt) => {
            if (reason === 'gate' && role === 'backend') return ''
            if (reason === 'conflict' && (role === 'backend' || role === 'ui'))
              writeFileSync(join(cwd, 'both'), role)
            if (role === 'verifier') {
              qaCalls++
              if (reason === 'negative') return 'Failed. No VERIFICATION_PASSED'
              if (reason === 'wrong hash') return JSON.stringify({ verdict: 'pass', commit: base })
              if (reason === 'dirty QA') writeFileSync(join(cwd, 'extra'), 'untested')
              if (reason === 'moving main') {
                await git(c.repo, 'commit', '--allow-empty', '-m', 'another change')
                expected = await head(c.repo)
              }
            }
            return fake(c, role, cwd, prompt)
          },
          async () => reason !== 'rejected',
        ),
      )
      assert.equal(qaCalls, ['rejected', 'gate', 'conflict'].includes(reason) ? 0 : 1)
      assert.equal(await head(config.repo), expected)
      assert.equal(await git(config.repo, 'status', '--porcelain'), '')
    }),
  )
}

test('OS write fence and file helper enforce checkout boundaries', async () => {
  const parent = temp()
  const cwd = join(parent, 'checkout')
  try {
    mkdirSync(cwd)
    const outside = join(parent, 'outside')
    symlinkSync(parent, join(cwd, 'link'))
    await isolated(cwd, [fsTool, 'write', 'src/ok', 'ok'])
    assert.equal(await isolated(cwd, [fsTool, 'read', 'src/ok'], false), 'ok')
    await assert.rejects(isolated(cwd, [fsTool, 'write', 'link/other/new', 'bad']))
    await assert.rejects(isolated(cwd, [fsTool, 'write', '../outside', 'bad']))
    await assert.rejects(isolated(cwd, [fsTool, 'write', 'src/ok', 'bad'], false))
    await assert.rejects(
      isolated(cwd, [process.execPath, '-e', 'require("fs").writeFileSync(process.argv[1],"bad")', outside]),
    )
    assert.ok(!existsSync(outside))
    const hook = (file: string) =>
      execFileSync(process.execPath, [join(dir, 'hooks/fence-worktree.mjs')], {
        env: { ALLOWED_WORKTREE: cwd },
        stdio: 'pipe',
        input: JSON.stringify({
          tool_name: 'apply_patch',
          tool_input: { patch: '*** Update File: src/ok\n*** Move to: ' + file },
        }),
      })
    hook('src/new')
    assert.throws(() => hook('link/missing/new'))
  } finally {
    discard(parent)
  }
})

test('Strands tool schemas, file operations and optional custom harness', async () => {
  const { workspaceTools } = await import('../src/strands-coder.js')
  const cwd = temp()
  try {
    const [files, custom] = workspaceTools(cwd, true, fsTool)
    await files.invoke({ action: 'write', path: 'docs/a', content: 'hello' })
    assert.equal(await files.invoke({ action: 'read', path: 'docs/a' }), 'hello')
    assert.equal(await custom!.invoke({ args: ['list', 'docs'] }), 'a')
    const [readonly] = workspaceTools(cwd, false)
    await assert.rejects(readonly.invoke({ action: 'write', path: 'test', content: 'bad' }))
  } finally {
    discard(cwd)
  }
})

test('Herdr targets the returned pane and reads only the new response file', async () => {
  const { executeStep } = await import('../src/runner.js')
  const cwd = temp('stranded-herdr-')
  const env = { ...process.env }
  try {
    const config = configure([])
    process.env.PATH = cwd + ':' + process.env.PATH
    process.env.CLAUDE_WORK_DIR = cwd
    delete process.env.ANTHROPIC_API_KEY
    writeFileSync(
      join(cwd, 'herdr'),
      `#!/bin/sh
set -eu
test "$1" = --session
case "$3 $4" in
  'workspace create') echo '{"result":{"root_pane":{"pane_id":"w92:p7"}}}' ;;
  'pane run') test "$5" = "w92:p7"; /bin/sh -c "$6"; echo 'ignore scrollback' ;;
  *) exit 1 ;;
esac
`,
      { mode: 0o700 },
    )
    writeFileSync(
      join(cwd, 'claude'),
      `#!/bin/sh
set -eu
test "$1" = --add-dir
printf 'spec' > "$HARNESS_RESPONSE"
`,
      { mode: 0o700 },
    )
    assert.equal(await executeStep(config, 'architect', cwd, "the user's prompt"), 'spec')
  } finally {
    process.env.PATH = env.PATH
    for (const key of ['CLAUDE_WORK_DIR', 'ANTHROPIC_API_KEY']) {
      if (env[key] === undefined) delete process.env[key]
      else process.env[key] = env[key]
    }
    discard(cwd)
  }
})
