// Run manually with npm run smoke. Uses the real default gates in a throwaway repo.
import { cpSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { configure, dir } from '../config.js'
import { git } from '../git.js'
import { discard, temp } from '../process.js'
import { pipeline } from '../pipeline.js'
import assert from 'node:assert/strict'
const root = temp('stranded-smoke-')
const repo = join(root, 'fixture')
const bin = join(root, 'bin')
try {
  mkdirSync(repo)
  mkdirSync(bin)
  for (const name of ['package.json', '.gitignore', '.harness']) {
    cpSync(join(dir, '..', name), join(repo, name), {
      recursive: true,
      filter: (file) => !file.endsWith('/node_modules') && !file.endsWith('/.env'),
    })
  }
  await git(repo, 'init', '-b', 'main')
  await git(repo, 'config', 'core.hooksPath', '/dev/null')
  await git(repo, 'config', 'commit.gpgSign', 'false')
  await git(repo, 'config', 'user.name', 'Local test')
  await git(repo, 'config', 'user.email', 'fixture@example.invalid')
  await git(repo, 'add', '.')
  await git(repo, 'commit', '-m', 'baseline')
  // Only test doubles are on the front of PATH. Use a throwaway account directory.
  for (const cli of ['claude', 'codex', 'agy']) {
    writeFileSync(
      join(bin, cli),
      `#!/bin/sh
set -eu
case "$*" in
  *"Return just a Markdown"*) echo '# Smoke test' ;;
  *"implement the backend"*) echo server > server.txt ;;
  *"implement the ui"*) echo client > client.txt ;;
  *"Review the combined"*)
    test -f server.txt && test -f client.txt || exit 1
    printf '{"verdict":"pass","commit":"%s"}' "$(git rev-parse HEAD)" ;;
  *) exit 2 ;;
esac
`,
      { mode: 0o700 },
    )
  }
  process.env.PATH = bin + ':' + process.env.PATH
  process.env.CLAUDE_WORK_DIR = bin
  process.env.CODEX_HOME = bin
  for (const key of ['ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY']) delete process.env[key]
  const cfg = configure([
    '--repo',
    repo,
    '--arch-runner',
    'headless',
    '--qa-cli',
    'agy',
    '--qa-model',
    'gemini-3-flash',
    '--merge',
    'Local QA',
  ])
  const result = await pipeline(cfg, undefined, async () => true)
  assert.equal(await git(repo, 'rev-parse', 'HEAD'), result.commit)
  console.log('Integration smoke test passed')
} finally {
  discard(root)
}
