import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { configure, dir, type Config, type Role } from '../src/config.js'
import { git, head } from '../src/git.js'
import { pipeline } from '../src/pipeline.js'
import { discard, isolated, temp } from '../src/process.js'
import { fsTool } from '../src/strands-coder.js'

async function fixture(action: (config: Config, base: string) => Promise<void>) {
  const repo = temp('stranded fixture ')
  try {
    await git(repo, 'init', '-b', 'main')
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

for (const reason of ['rejected', 'gate', 'conflict', 'negative', 'wrong hash', 'dirty QA']) {
  test('fail closed: ' + reason, async () =>
    fixture(async (config, base) => {
      config.merge = true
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
            }
            return fake(c, role, cwd, prompt)
          },
          async () => reason !== 'rejected',
        ),
      )
      assert.equal(qaCalls, ['rejected', 'gate', 'conflict'].includes(reason) ? 0 : 1)
      assert.equal(await head(config.repo), base)
      assert.equal(await git(config.repo, 'status', '--porcelain'), '')
    }),
  )
}

test('a proxy password reaches neither the log, the error nor the developer prompt', async () => {
  const saved = process.env.HTTPS_PROXY
  const printed: string[] = []
  const { log, warn, error } = console
  try {
    process.env.HTTPS_PROXY = 'http://me:hunt%40er2@proxy.invalid'
    for (const method of ['log', 'warn', 'error'] as const)
      console[method] = (...args: unknown[]) => void printed.push(args.map(String).join(' '))
    for (const failing of ['check', 'review', 'agent'])
      await fixture(async (config) => {
        const prompts: string[] = []
        if (failing === 'check')
          config.gates.backend = {
            maxRetries: 1,
            commands: [['sh', '-c', 'echo "via $HTTPS_PROXY"; exit 1']],
          }
        const rejected = await pipeline(
          config,
          async (c, role, cwd, prompt) => {
            prompts.push(prompt)
            if (failing === 'agent') throw Error('Cannot connect to ' + process.env.HTTPS_PROXY)
            if (failing === 'review' && role === 'verifier') return 'No access: hunt@er2 rejected'
            return fake(c, role, cwd, prompt)
          },
          yes,
        ).then(
          () => assert.fail(),
          (reason: Error) => reason,
        )
        const seen = [...printed, ...prompts, rejected.message, rejected.stack].join('\n')
        assert.match(seen, /\*\*\*/, failing)
        assert.doesNotMatch(seen, /hunt/, failing)
      })
  } finally {
    Object.assign(console, { log, warn, error })
    if (saved === undefined) delete process.env.HTTPS_PROXY
    else process.env.HTTPS_PROXY = saved
  }
})

// Commit to main the way a person would, while a run is in progress.
async function commit(repo: string, file: string, text: string) {
  writeFileSync(join(repo, file), text)
  await git(repo, 'add', '--', file)
  await git(repo, 'commit', '-m', 'another change')
  return head(repo)
}
const branches = async (repo: string) =>
  (await git(repo, 'for-each-ref', '--format=%(objectname)', 'refs/heads/stranded')).split('\n')

test('when main moves, the combined commit is checked and reviewed again before it lands', async () => {
  await fixture(async (config, base) => {
    config.merge = true
    config.setup = [['touch', 'ran-setup']]
    writeFileSync(join(config.repo, '.git/info/exclude'), 'ran-setup\n')
    const reviewed: string[] = []
    let other = ''
    const result = await pipeline(
      config,
      async (c, role, cwd, prompt) => {
        if (role === 'verifier') {
          reviewed.push(await head(cwd))
          assert.ok(existsSync(join(cwd, 'ran-setup')))
          // Main also gets its own version of the specification file.
          if (!other) {
            mkdirSync(join(c.repo, 'docs/architecture'), { recursive: true })
            other = await commit(c.repo, 'docs/architecture/current-spec.md', '# Someone else\n')
          }
        }
        return fake(c, role, cwd, prompt)
      },
      yes,
    )
    const landed = await head(config.repo)
    assert.equal(reviewed.length, 2)
    assert.equal(landed, reviewed[1])
    assert.equal(landed, result.commit)
    assert.equal(landed, await git(config.repo, 'rev-parse', result.branch))
    assert.equal(await git(config.repo, 'log', '-1', '--format=%P'), other + ' ' + reviewed[0])
    assert.equal(readFileSync(join(config.repo, 'docs/architecture/current-spec.md'), 'utf8'), '# Approved\n')
    assert.notEqual(base, other)
    assert.equal(await git(config.repo, 'status', '--porcelain'), '')
  })
})

for (const reason of [
  'conflict',
  'broken check',
  'rejected review',
  'always moving',
  'rewritten',
  'dirty',
  'branch',
])
  test('main moved and landing fails closed: ' + reason, async () =>
    fixture(async (config, base) => {
      const { repo } = config
      config.merge = true
      // The other change is harmless alone. Only together with this run does it break the check.
      if (reason === 'broken check')
        config.gates.verifier.commands.push(['sh', '-c', 'test ! -f other.txt || test ! -f ui.txt'])
      const reviewed: string[] = []
      let expected = ''
      await assert.rejects(
        pipeline(
          config,
          async (c, role, cwd, prompt) => {
            if (role === 'verifier') {
              reviewed.push(await head(cwd))
              if (reason === 'rejected review' && reviewed.length > 1)
                return 'These changes contradict each other'
              if (reason === 'rewritten')
                await git(repo, 'commit', '--amend', '--allow-empty', '-m', 'rewritten')
              if (reviewed.length === 1 || reason === 'always moving')
                await commit(repo, reason === 'conflict' ? 'ui.txt' : 'other.txt', 'other ' + reviewed.length)
              if (reason === 'dirty') writeFileSync(join(repo, 'draft.txt'), 'unsaved work')
              if (reason === 'branch') await git(repo, 'switch', '-c', 'side')
              expected = await head(repo)
            }
            return fake(c, role, cwd, prompt)
          },
          yes,
        ),
        (error: Error) => {
          assert.match(error.message, /Not landed\./)
          assert.match(error.message, /Branch stranded\/\S+ keeps verified commit [0-9a-f]{40}/)
          if (reason === 'conflict')
            assert.match(error.message, /main at [0-9a-f]{40}\. Conflict in ui\.txt\n/)
          return true
        },
      )
      assert.equal(await git(repo, 'rev-parse', 'main'), expected)
      assert.notEqual(expected, base)
      // The branch keeps the last commit that passed every check.
      assert.equal(reviewed.length, { 'rejected review': 2, 'always moving': 6 }[reason] ?? 1)
      assert.deepEqual(await branches(repo), [reviewed[reason === 'always moving' ? 5 : 0]])
      assert.equal(await git(repo, 'status', '--porcelain'), reason === 'dirty' ? '?? draft.txt' : '')
    }),
  )

test('eight concurrent runs with --merge all land, each on a reviewed commit', async () => {
  await fixture(async (config) => {
    const { repo } = config
    config.merge = true
    const reviewed = new Set<string>()
    // Wait for all of them, also when one fails, before the repository is deleted.
    const settled = await Promise.allSettled(
      Array.from({ length: 8 }, (_, i) =>
        pipeline(
          {
            ...config,
            requirement: 'Feature ' + i,
            // The merge judge lands only work that the checks notice.
            gates: { ...config.gates, verifier: { maxRetries: 0, commands: [
              ...config.gates.verifier.commands,
              ...['backend', 'ui'].map((role) => ['grep', '-qx', role + ' ' + i, role + '-' + i + '.txt']),
            ] } },
          },
          async (_c, role, cwd) => {
            const spec = '# Feature ' + i
            if (role === 'architect') return spec
            assert.equal(readFileSync(join(cwd, 'docs/architecture/current-spec.md'), 'utf8'), spec + '\n')
            if (role === 'verifier') {
              const sha = await head(cwd)
              reviewed.add(sha)
              await sleep(100)
              return JSON.stringify({ verdict: 'pass', commit: sha })
            }
            writeFileSync(join(cwd, role + '.txt'), role)
            writeFileSync(join(cwd, role + '-' + i + '.txt'), role + ' ' + i)
            return ''
          },
          yes,
        ),
      ),
    )
    const runs = settled.map((run) => {
      if (run.status === 'rejected') throw run.reason
      return run.value
    })
    for (let i = 0; i < 8; i++)
      for (const role of ['backend', 'ui'])
        assert.equal(readFileSync(join(repo, role + '-' + i + '.txt'), 'utf8'), role + ' ' + i)
    // Every state main went through, not only the last one, is a commit the reviewer approved.
    const states = (await git(repo, 'reflog', 'show', '--format=%H', 'main')).split('\n').slice(0, -1)
    assert.equal(states.length, 8)
    for (const sha of states) assert.ok(reviewed.has(sha))
    // Runs take turns to land, so a run checks its work on a new base once, never in a race.
    assert.ok(reviewed.size <= 15, reviewed.size + ' reviews')
    assert.deepEqual(runs.map((run) => run.commit).sort(), [...states].sort())
    for (const run of runs) assert.equal(await git(repo, 'rev-parse', run.branch), run.commit)
    assert.equal(await git(repo, 'status', '--porcelain'), '')
  })
})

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
