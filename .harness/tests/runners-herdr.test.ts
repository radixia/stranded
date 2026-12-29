// The herdr runner against a stand-in that knows the two commands the runner uses. As a terminal would, it
// starts what it is given in the background and answers at once.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import type { Spec } from '../src/config.js'
import { discard, temp } from '../src/process.js'
import { runStep } from '../src/runner.js'
import { withEnv } from './model-server.js'

const spec: Spec = { runner: 'herdr', cli: 'claude', model: 'opus', planMode: true }
const key = 'fake-anthropic-key'
async function herdr(claude: string, action: (cwd: string, root: string) => Promise<void>) {
  const root = temp('stranded herdr ')
  try {
    for (const name of ['bin', 'tmp', 'login', "it's work"]) mkdirSync(join(root, name))
    writeFileSync(join(root, 'login/.credentials.json'), '{"fake":"login"}')
    const command = (name: string, lines: string) => {
      writeFileSync(join(root, 'bin', name), '#!/bin/sh\nset -eu\n' + lines)
      chmodSync(join(root, 'bin', name), 0o700)
    }
    // Each pane is a session of its own, so that closing it ends everything in it.
    command('herdr', `
echo "$*" >> '${root}/calls'
test "$1" = --session && test "$2" = test
case "$3 $4" in
  'workspace create')
    test "$5 $7" = '--cwd --label' && test -d "$6"
    echo "{\\"result\\":{\\"root_pane\\":{\\"pane_id\\":\\"w1:$$\\"}}}" ;;
  'pane run')
    test ! -f '${root}/broken' || exit 0
    # macOS has no setsid command.
    perl -MPOSIX -e 'POSIX::setsid(); exec @ARGV' /bin/sh -c "$6" > '${root}/screen' 2>&1 < /dev/null &
    echo $! > '${root}/pane' ;;
  *) exit 1 ;;
esac
`)
    command('claude', claude)
    const env = {
      PATH: join(root, 'bin') + ':' + process.env.PATH, TMPDIR: join(root, 'tmp'), ANTHROPIC_API_KEY: key,
      CLAUDE_DEFAULT_DIR: join(root, 'login'),
    }
    await withEnv(env, () => action(join(root, "it's work"), root))
    assert.deepEqual(readdirSync(join(root, 'tmp')), [], 'nothing is left, not even the login')
    assert.ok(!(readFileSync(join(root, 'calls'), 'utf8') + readFileSync(join(root, 'screen'), 'utf8')).includes(key))
  } finally {
    discard(root)
  }
}
const step = (cwd: string, writable: boolean, paneStart?: number) =>
  runStep({ accounts: {}, session: 'test', paneStart }, { label: 'architect', spec, writable }, cwd, "the user's prompt")

test('a herdr pane runs the CLI with its login, and only the response file is the answer', () =>
  herdr(`
test "$1" = --add-dir && test "$ANTHROPIC_API_KEY" = ${key} && test -f "$CLAUDE_CONFIG_DIR/.credentials.json"
case "$*" in *"the user's prompt"*) ;; *) exit 1 ;; esac
echo 'not the answer'
sleep 0.3
printf 'the spec' > "$HARNESS_RESPONSE"
`, async (cwd) => assert.equal((await step(cwd, false)).output, 'the spec')))

test('a herdr CLI that fails, or ends without an answer, fails the step', async () => {
  await herdr('exit 3\n', (cwd) => assert.rejects(step(cwd, false), /architect CLI failed in Herdr/))
  await herdr('exit 0\n', (cwd) => assert.rejects(step(cwd, false), /Missing or invalid response file/))
})

test('closing a herdr pane ends the step', () =>
  herdr('exec sleep 60\n', async (cwd, root) => {
    const result = assert.rejects(step(cwd, true), /pane was closed/)
    await sleep(1500)
    process.kill(-Number(readFileSync(join(root, 'pane'), 'utf8')), 'SIGHUP')
    await Promise.race([result, sleep(5000).then(() => assert.fail('still waiting for a pane that is gone'))])
  }))

test('a herdr pane that never starts the CLI fails the step', () =>
  herdr('exit 0\n', async (cwd, root) => {
    for (const name of ['broken', 'screen']) writeFileSync(join(root, name), '')
    await assert.rejects(step(cwd, true, 600), /pane did not start/)
  }))
