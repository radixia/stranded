// Run manually with npm run smoke. Uses the real default gates in a throwaway repo.
import { execFile, execFileSync } from 'node:child_process'
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'
import { configure, dir } from '../src/config.js'
import { git } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { pipeline } from '../src/pipeline.js'
import { terminal } from './terminal.js'
import assert from 'node:assert/strict'
const root = temp('stranded-smoke-')
const repo = join(root, 'fixture')
const bin = join(root, 'bin')
try {
  mkdirSync(repo)
  mkdirSync(bin)
  for (const name of ['package.json', '.gitignore', '.harness', 'src', 'scripts', '.project/templates']) {
    cpSync(join(dir, '..', name), join(repo, name), {
      recursive: true,
      filter: (file) => {
        const name = basename(file)
        return !['node_modules', '.runs'].includes(name) &&
          (!name.startsWith('.env') || name === '.env.example')
      },
    })
  }
  async function initRepository(path: string) {
    await git(path, 'init', '-b', 'main')
    await git(path, 'config', 'commit.gpgSign', 'false')
    await git(path, 'config', 'user.name', 'Local test')
    await git(path, 'config', 'user.email', 'fixture@example.invalid')
  }
  await initRepository(repo)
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
  *"implement the backend"*) echo 'Fixture setup guidance' >> .harness/templates/README.md ;;
  *"implement the ui"*)
    # The judge asks a person about source that no gate notices, so add a test.
    echo '// Fixture CLI change' >> src/cli.mjs
    echo "test('fixture change is bundled', () => assert.match(read(join(root, 'dist/stranded.mjs')), /Fixture CLI change/))" >> scripts/cli.test.mjs ;;
  *"Review the combined"*)
    test -s dist/stranded-*.tgz
    grep -q 'Fixture setup guidance' dist/stranded.mjs
    grep -q 'Fixture CLI change' dist/stranded.mjs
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
    'Update the generated README and CLI source',
  ])
  const result = await pipeline(cfg, undefined, async () => true)
  assert.equal(await git(repo, 'rev-parse', 'HEAD'), result.commit)
  // Install only the package produced from the verified revision in a new project.
  const consumer = join(root, 'consumer project')
  const client = join(root, 'client')
  mkdirSync(consumer)
  await initRepository(consumer)
  const install = (cwd: string) => execFileSync('npm',
    ['--prefix', '.harness', 'ci', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd })
  install(repo)
  execFileSync('npm', ['pack', '--pack-destination', root], { cwd: repo })
  const tarball = readdirSync(root).find((file) => file.endsWith('.tgz'))
  assert.ok(tarball)
  execFileSync('npm', ['install', '--prefix', client, '--offline', '--ignore-scripts',
    '--no-audit', '--no-fund', join(root, tarball)], { cwd: root })
  const executable = join(client, 'node_modules/.bin/stranded')
  const cli = (...args: string[]) => execFileSync(executable, args, { cwd: consumer, encoding: 'utf8' })
  cli('init')
  assert.match(readFileSync(join(consumer, '.harness/README.md'), 'utf8'), /Fixture setup guidance/)
  install(consumer)
  execFileSync('npm', ['--prefix', '.harness', 'run', 'typecheck'], { cwd: consumer })
  for (const profile of ['hybrid_default', 'pure_strands', 'fast']) {
    assert.ok(cli('check', '--profile', profile).includes('Configuration and sandbox OK: ' + profile))
  }
  assert.match(cli('run', '--help'), /stranded run/)
  assert.equal(await git(consumer, 'status', '--porcelain'), '?? .harness/')
  // Exercise the generated controller and starter npm gates through the installed binary.
  writeFileSync(join(consumer, 'package.json'), JSON.stringify({
    name: 'consumer', private: true, scripts: { test: 'node --test' },
  }))
  writeFileSync(join(consumer, 'consumer.test.mjs'), `import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
assert.ok(existsSync('backend.txt') || existsSync('ui.txt'))
`)
  execFileSync('npm', ['install', '--package-lock-only', '--offline', '--ignore-scripts',
    '--no-audit', '--no-fund'], { cwd: consumer })
  await git(consumer, 'add', '.')
  await git(consumer, 'commit', '-m', 'Install generated harness')
  const initial = await git(consumer, 'rev-parse', 'HEAD')
  for (const cliName of ['claude', 'codex', 'agy']) {
    writeFileSync(join(bin, cliName), `#!/bin/sh
set -eu
case "$*" in
  *"Return just a Markdown"*) echo '# Generate two files' ;;
  *"implement the backend"*) echo server > backend.txt ;;
  *"implement the ui"*) echo client > ui.txt ;;
  *"Review the combined"*)
    test -s backend.txt && test -s ui.txt || exit 1
    printf '{"verdict":"pass","commit":"%s"}' "$(git rev-parse HEAD)" ;;
  *) exit 2 ;;
esac
`)
  }
  const [file, ...typed] = terminal([executable])
  const output = execFileSync(file, [...typed,
    'run', '--skip-planning', '--arch-runner', 'headless', '--qa-cli', 'agy', '--qa-model', 'gemini-3-flash',
    'Exercise a generated harness',
  ], { cwd: consumer, input: 'y\n', encoding: 'utf8', timeout: 120_000 })
  assert.match(output, /Approve this specification/)
  const reviewed = output.match(/Verified local branch (stranded\/\S+) ([a-f0-9]+)/)
  assert.ok(reviewed)
  assert.equal(await git(consumer, 'rev-parse', 'HEAD'), initial)
  assert.equal(await git(consumer, 'rev-parse', reviewed[1]), reviewed[2])
  assert.equal(await git(consumer, 'show', reviewed[2] + ':backend.txt'), 'server')
  assert.equal(await git(consumer, 'show', reviewed[2] + ':ui.txt'), 'client')
  assert.equal(await git(consumer, 'status', '--porcelain'), '')
  // Eight separate processes on one repository. Every feature must land on a reviewed commit.
  for (const cliName of ['claude', 'codex', 'agy']) {
    writeFileSync(join(bin, cliName), `#!/bin/sh
set -eu
spec=docs/architecture/current-spec.md
# The merge judge lands only files that a test looks at.
add() {
  name="$1-$(sed 's/# Feature //' "$spec")"
  echo "$2" > "$1.txt"
  cp "$spec" "$name.txt"
  cat > "$name.test.mjs" <<END
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
assert.equal(readFileSync('$1.txt', 'utf8').trim(), '$2')
assert.equal(readFileSync('$name.txt', 'utf8').trim(), '$(cat "$spec")')
END
}
case "$*" in
  *"Return just a Markdown"*) echo "# Feature $(printf '%s' "$*" | sed -n 's/.*Add feature //p')" ;;
  *"implement the backend"*) add backend server ;;
  *"implement the ui"*) add ui client ;;
  *"Review the combined"*) printf '{"verdict":"pass","commit":"%s"}' "$(git rev-parse HEAD)" ;;
  *) exit 2 ;;
esac
`)
  }
  const started = Date.now()
  const runs = await Promise.all(Array.from({ length: 8 }, (_, i) => new Promise<string>((done, fail) => {
    const child = execFile(file, [...typed,
      'run', '--skip-planning', '--arch-runner', 'headless', '--qa-cli', 'agy', '--qa-model', 'gemini-3-flash',
      '--merge', 'Add feature ' + i,
    ], { cwd: consumer, encoding: 'utf8', timeout: 600_000 }, (error, stdout) => error ? fail(error) : done(stdout))
    child.stdin!.end('y\n')
  })))
  // Main moved eight times, starting from the commit all of them began with.
  const history = (await git(consumer, 'reflog', 'show', '--format=%H', 'main')).split('\n')
  const states = history.slice(0, 8)
  assert.equal(history[8], initial)
  for (const [i, run] of runs.entries()) {
    const verified = [...run.matchAll(/Verified (?:local branch|again) (stranded\/\S+) ([a-f0-9]+)/g)].at(-1)
    assert.ok(verified && states.includes(verified[2]))
    assert.equal(await git(consumer, 'rev-parse', verified[1]), verified[2])
    for (const role of ['backend', 'ui'])
      assert.equal(readFileSync(join(consumer, role + '-' + i + '.txt'), 'utf8'), '# Feature ' + i + '\n')
  }
  assert.equal(await git(consumer, 'status', '--porcelain'), '')
  console.log('Eight concurrent runs landed in', Math.round((Date.now() - started) / 1000), 'seconds')
  console.log('Self-hosting and generated project smoke test passed')
} finally {
  discard(root)
}
