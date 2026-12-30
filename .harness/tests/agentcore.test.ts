import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { stringify } from 'yaml'
import { applyPatch, pack, unpack } from '../src/agentcore/checkout.js'
import { runAgentCore } from '../src/agentcore/client.js'
import { MAX_PATCH, SESSION_HEADER, VERSION, type Response, type Start } from '../src/agentcore/protocol.js'
import { createWorker } from '../src/agentcore/worker.js'
import { checkSpec, configure, dir, type AgentCore, type Spec } from '../src/config.js'
import { git, head } from '../src/git.js'
import { pipeline } from '../src/pipeline.js'
import { discard, temp } from '../src/process.js'
import { simulatedWorker } from '../src/roadmap/simulate.js'
import { claudeResult, cliArgs, runStep } from '../src/runner.js'
import { one, product, start } from './roadmap-setup.js'

const model = 'eu.anthropic.claude-sonnet-4-6'
const spec: Spec = { runner: 'agentcore', cli: 'strands', provider: 'bedrock', model }
const arn = 'arn:aws:bedrock-agentcore:eu-west-1:123456789012:runtime/stranded_worker-abcdefghij'
const settings: AgentCore = { runtimeArn: arn, region: 'eu-west-1' }
const base = { accounts: {}, session: 'test' }
const quick = { poll: 20, backoff: 5 }

const children: ChildProcess[] = []
async function startWorker(env: Record<string, string> = {}) {
  const child = spawn(process.execPath, ['--import', 'tsx', 'tests/agentcore-worker.ts'], {
    cwd: dir,
    env: { ...process.env, STRANDED_WORKER_PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  children.push(child)
  let log = ''
  child.stdout!.on('data', (chunk) => (log += chunk))
  while (!log.includes('listening')) {
    assert.equal(child.exitCode, null, 'worker stopped early')
    await sleep(50)
  }
  return { endpoint: 'http://127.0.0.1:' + JSON.parse(log.split('\n')[0]).port, log: () => log }
}
let worker: Awaited<ReturnType<typeof startWorker>>
before(async () => {
  worker = await startWorker()
})
after(() => children.forEach((child) => child.kill()))
const ping = async (endpoint: string) =>
  ((await (await fetch(endpoint + '/ping')).json()) as { status: string }).status

async function checkout(action: (cwd: string) => Promise<void>, files: Record<string, string | Buffer> = {}) {
  const cwd = temp('stranded cloud ')
  try {
    await git(cwd, 'init', '-b', 'main')
    for (const [key, value] of [['commit.gpgSign', 'false'], ['user.name', 'Test'], ['user.email', 'a@b.invalid']])
      await git(cwd, 'config', key, value)
    await commit(cwd, { 'README.md': 'hello\n', ...files })
    await action(cwd)
  } finally {
    discard(cwd)
  }
}
async function commit(cwd: string, files: Record<string, string | Buffer>) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(cwd, name, '..'), { recursive: true })
    writeFileSync(join(cwd, name), content)
  }
  await git(cwd, 'add', '--all', '--force')
  await git(cwd, 'commit', '--allow-empty', '-m', 'files')
}
async function unchanged(cwd: string) {
  assert.equal(await git(cwd, 'status', '--porcelain', '--untracked-files=all'), '')
}
const scripted = (actions: object[], answer?: string) => JSON.stringify({ actions, answer })

// A server that answers whatever a test wants, to stand in for a compromised or broken worker.
type Handler = (body: Record<string, any>, res: ServerResponse, req: IncomingMessage) => void
async function hostile(handler: Handler, action: (endpoint: string, seen: string[]) => Promise<void>) {
  const seen: string[] = []
  const server = createServer(async (req, res) => {
    let text = ''
    for await (const chunk of req) text += chunk
    const body = text ? JSON.parse(text) : {}
    seen.push(body.action ?? req.url)
    if (body.action === 'stop') return reply(res, { version: VERSION, jobId: body.jobId, status: 'stopped' })
    handler(body, res, req)
  })
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
  try {
    await action('http://127.0.0.1:' + (server.address() as AddressInfo).port, seen)
  } finally {
    server.closeAllConnections()
    server.close()
  }
}
const reply = (res: ServerResponse, body: object) =>
  void res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(body))
const done = (jobId: string, extra: object = {}) => ({ version: VERSION, jobId, status: 'done', output: 'ok', ...extra })
const add = (path: string, mode = '100644', content = 'bad') =>
  `diff --git a/${path} b/${path}\nnew file mode ${mode}\nindex ${'0'.repeat(40)}..${'1'.repeat(40)}\n` +
  `--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+${content}\n`

test('a writable step brings back edits, usage and nothing else', () =>
  checkout(async (cwd) => {
    const result = await runStep(
      { ...base, agentcore: { ...settings, endpoint: worker.endpoint } },
      { label: 'feature-1', spec, writable: true },
      cwd,
      scripted([
        { action: 'write', path: 'src/new.txt', content: 'one\ntwo' },
        { action: 'write', path: 'README.md', content: 'changed\n' },
        { action: 'write', path: 'ignored.log', content: 'x' },
        { action: 'write', path: '.env', content: 'x' },
        { action: 'write', path: '../escape', content: 'x' },
        { action: 'write', path: '.git/config', content: 'x' },
      ]),
    )
    assert.deepEqual(JSON.parse(result.output), ['success', 'success', 'success', 'error', 'error', 'error'])
    assert.deepEqual(result.usage, { inputTokens: 700, outputTokens: 70 })
    assert.equal(readFileSync(join(cwd, 'src/new.txt'), 'utf8'), 'one\ntwo')
    assert.equal(readFileSync(join(cwd, 'README.md'), 'utf8'), 'changed\n')
    const status = await git(cwd, 'status', '--porcelain', '--untracked-files=all')
    assert.deepEqual(status.split('\n').map((line) => line.trim()), ['M README.md', '?? src/new.txt'])
    assert.equal(await ping(worker.endpoint), 'Healthy')
    assert.ok(!worker.log().includes('changed') && !worker.log().includes('README'), 'the log names no content')
  }, { '.gitignore': '*.log\n' }))

test('pictures reach the agent in order', () =>
  checkout(async (cwd) => {
    const folder = temp()
    try {
      const images = ['one', 'two'].map((name) => join(folder, name + '.png'))
      for (const path of images) writeFileSync(path, 'picture ' + basename(path, '.png'))
      const { output } = await runStep(
        { ...base, agentcore: { ...settings, endpoint: worker.endpoint } }, { label: 'review', spec, writable: false, images }, cwd, scripted([]),
      )
      assert.equal(output, 'picture one,picture two')
    } finally {
      discard(folder)
    }
  }))

test('a read-only step cannot write', () =>
  checkout(async (cwd) => {
    const { output } = await runStep(
      { ...base, agentcore: { ...settings, endpoint: worker.endpoint } },
      { label: 'review', spec, writable: false },
      cwd,
      scripted([{ action: 'write', path: 'a', content: 'b' }, { action: 'read', path: 'README.md' }]),
    )
    assert.deepEqual(JSON.parse(output), ['error', 'success'])
    await unchanged(cwd)
  }))

test('the whole pipeline runs on workers and still commits, checks and publishes locally', async () => {
  const scratch = temp()
  try {
    const file = join(scratch, 'harness.yaml')
    const gate = (...names: string[]) => ({ maxRetries: 0, commands: names.map((name) => ['test', '-f', name + '.txt']) })
    writeFileSync(file, stringify({
      session: 'test', activeProfile: 'cloud', mainBranch: 'main', accounts: {}, setup: [],
      agentcore: { ...settings, endpoint: worker.endpoint },
      profiles: { cloud: { architect: spec, backend: spec, ui: spec, verifier: spec } },
      gates: { backend: gate('backend'), ui: gate('ui'), verifier: gate('backend', 'ui') },
    }))
    await checkout(async (cwd) => {
      const config = configure(['--config', file, '--repo', cwd, '--merge', 'Build it'])
      const result = await pipeline(config, undefined, async () => true)
      assert.equal(await head(cwd), result.commit)
      assert.equal(readFileSync(join(cwd, 'backend.txt'), 'utf8'), 'backend\n')
      assert.equal(readFileSync(join(cwd, 'ui.txt'), 'utf8'), 'ui\n')
      await unchanged(cwd)
    })
  } finally {
    discard(scratch)
  }
})

test('one roadmap lands from local workers and cloud workers together', () =>
  product(async (s) => {
    s.settings.routes.developer = [{ ...spec, name: 'cloud', cost: 1 }]
    const local = simulatedWorker({ poor: 0 })
    const ran: string[] = []
    const features = [one('adds-1'), one('adds-2'), one('adds-3', ['adds-1'])]
    const result = await (await start(s, features, {
      worker: async (role, route, cwd, prompt, [id]) => {
        if (role !== 'developer' || id === 'adds-2') return ran.push('local'), local(role, route, cwd, prompt, [id])
        ran.push('cloud')
        // The step runs in the real worker process. Only the model is scripted.
        const write = (path: string, content: string) => ({ action: 'write', path, content })
        const name = id.replace('-', '_')
        return runStep(
          { ...base, agentcore: { ...settings, endpoint: worker.endpoint } }, { label: id, spec, writable: true }, cwd,
          scripted([
            write('src/' + id + '.mjs', 'export const ' + name + ' = () => 7\n'),
            write('test/' + id + '.test.mjs', "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { " +
              name + " } from '../src/" + id + ".mjs'\ntest('" + id + "', () => assert.equal(" + name + '(), 7))\n'),
          ]),
        )
      },
    })).run()
    assert.equal(result.landed, 3, JSON.stringify(result.features))
    assert.equal(ran.filter((where) => where === 'cloud').length, 2)
    for (const f of features) assert.ok(await git(s.repo, 'show', result.branch + ':src/' + f.id + '.mjs'))
  }))

test('the package is exactly the committed files, without Git data, untracked or environment files', async () => {
  const binary = randomBytes(5000)
  await checkout(async (cwd) => {
    symlinkSync('README.md', join(cwd, 'link'))
    await git(cwd, 'add', 'link')
    await git(cwd, 'update-index', '--chmod=+x', 'run.sh')
    await git(cwd, 'commit', '-m', 'link')
    await git(cwd, 'checkout', '--', '.')
    mkdirSync(join(cwd, 'node_modules'))
    writeFileSync(join(cwd, 'node_modules/x'), 'untracked')
    const { archive, base: commit } = await pack(cwd, 1e6)
    assert.equal(commit, await head(cwd))
    const root = temp()
    try {
      const out = await unpack(root, archive)
      const names = (readdirSync(out.cwd, { recursive: true }) as string[]).sort()
      assert.deepEqual(names, [
        '.env.example', '.gitattributes', '.gitignore', 'README.md', 'bin', 'crlf.txt', 'hidden', 'hidden/x', 'link',
        'run.sh', 'version.txt',
      ])
      assert.deepEqual(readFileSync(join(out.cwd, 'bin')), binary)
      assert.equal(readFileSync(join(out.cwd, 'version.txt'), 'utf8'), '$Format:%H$\n')
      assert.equal((await out.diff()).length, 0)
      // Edit as a tool would, then check that the controller ends with the same bytes.
      const edited = Buffer.concat([binary.subarray(0, 2500), Buffer.from('\r\n\0\r'), binary.subarray(2500)])
      writeFileSync(join(out.cwd, 'bin'), edited)
      writeFileSync(join(out.cwd, 'odd "name"\té'), Buffer.from([0, 255, 10, 13, 10, 0]))
      writeFileSync(join(out.cwd, 'empty'), '')
      writeFileSync(join(out.cwd, 'crlf.txt'), 'a\nc\n')
      discard(join(out.cwd, 'hidden/x'))
      await applyPatch(cwd, commit, await out.diff())
      assert.deepEqual(readFileSync(join(cwd, 'bin')), edited)
      assert.deepEqual(readFileSync(join(cwd, 'odd "name"\té')), Buffer.from([0, 255, 10, 13, 10, 0]))
      assert.equal(readFileSync(join(cwd, 'empty'), 'utf8'), '')
      assert.equal(readFileSync(join(cwd, 'crlf.txt'), 'utf8'), 'a\r\nc\r\n')
      assert.ok(!existsSync(join(cwd, 'hidden/x')))
    } finally {
      discard(root)
    }
    await assert.rejects(pack(cwd, 1e6), /changed since snapshot/)
    await git(cwd, 'reset', '--hard')
    await git(cwd, 'clean', '-fd')
    await assert.rejects(pack(cwd, 1000), /too large for AgentCore/)
  }, {
    bin: binary, 'crlf.txt': 'a\nb\n', 'run.sh': '#!/bin/sh\n', 'hidden/x': 'x\n', 'version.txt': '$Format:%H$\n',
    '.env': 'SECRET=1', 'sub/.env.local': 'SECRET=2', '.env.example': 'SECRET=\n', '.gitignore': 'node_modules\n',
    '.gitattributes': 'hidden export-ignore\nversion.txt export-subst\ncrlf.txt text eol=crlf\n',
  })
})

for (const [name, patch, message] of [
  ['path traversal', add('../outside'), /invalid path/],
  ['absolute path', add('/tmp/stranded-outside'), /invalid path/],
  ['Git metadata', add('.git/hooks/post-checkout'), /invalid path/],
  ['Git metadata in another case', add('.GIT/config'), /invalid path/],
  ['nested Git metadata', add('sub/.git/config'), /invalid path/],
  ['Windows short name', add('git~1/config'), /invalid path/],
  ['symlink', add('evil', '120000', '/etc'), /unsupported change/],
  ['symlink target', 'diff --git a/tracked-link b/tracked-link\nindex 1111111..2222222 120000\n--- a/tracked-link\n' +
    '+++ b/tracked-link\n@@ -1 +1 @@\n-OUTSIDE\n\\ No newline at end of file\n+/etc\n\\ No newline at end of file\n',
    /changes a link/],
  ['submodule', add('evil', '160000', 'Subproject commit ' + '1'.repeat(40)), /unsupported change/],
  ['environment file', add('.env'), /environment file/],
  ['nested environment file', add('app/.env.production'), /environment file/],
  ['environment file in another case', add('.ENV'), /environment file/],
  ['write through a tracked symlink', add('tracked-link/x'), /symbolic link/],
  ['write through an untracked symlink', add('node_modules/link/x'), /symbolic link/],
  ['ignored file', add('node_modules/planted.js'), /Git ignores/],
  ['compressed binary hunk', 'diff --git a/x b/x\nnew file mode 100644\nGIT binary patch\nliteral 1\nIc$@\n\n', /unsupported/],
  ['copy', 'diff --git a/README.md b/x\nsimilarity index 100%\ncopy from README.md\ncopy to x\n', /unsupported/],
  ['not a patch', 'hello\n', /unsupported/],
  ['mismatched context', add('ok') + 'diff --git a/README.md b/README.md\n--- a/README.md\n+++ b/README.md\n@@ -1 +1 @@\n-no\n+x\n', /does not apply/],
] as const) {
  test('hostile patch is refused and changes nothing: ' + name, () =>
    checkout(async (cwd) => {
      const outside = temp('stranded-outside-')
      try {
        symlinkSync(outside, join(cwd, 'tracked-link'))
        await commit(cwd, {})
        mkdirSync(join(cwd, 'node_modules'))
        symlinkSync(outside, join(cwd, 'node_modules/link'))
        const patched = Buffer.from(patch.replace('OUTSIDE', outside)).toString('base64')
        await hostile((body, res) => reply(res, done(body.jobId, { patch: patched })), async (endpoint, seen) => {
          await assert.rejects(
            runAgentCore({ ...settings, endpoint }, { model, prompt: 'x', writable: true }, cwd, quick), message)
          assert.deepEqual(seen, ['start', 'stop'])
        })
        await unchanged(cwd)
        assert.deepEqual(readdirSync(outside), [])
        assert.deepEqual(readdirSync(join(cwd, 'node_modules')), ['link'])
        assert.ok(!existsSync(join(cwd, '../outside')) && !existsSync('/tmp/stranded-outside'))
      } finally {
        discard(outside)
      }
    }, { '.gitignore': 'node_modules\n' }))
}

const bad: [string, boolean, Handler, RegExp, string[]?][] = [
  ['patch from a read-only step', false,
    (body, res) => reply(res, done(body.jobId, { patch: Buffer.from(add('x')).toString('base64') })), /read-only/],
  ['oversized patch', true,
    (body, res) => reply(res, done(body.jobId, { patch: Buffer.alloc(MAX_PATCH + 3, '+').toString('base64') })), /10 MB/],
  ['endless response', true, (_body, res) => {
    const fill = () => { while (!res.destroyed && res.write(Buffer.alloc(1 << 20, 'a'))); }
    res.on('drain', fill)
    fill()
  }, /too large/],
  ['wrong job ID', true, (_body, res) => reply(res, done(randomUUID())), /another job/],
  ['impossible usage', true,
    (body, res) => reply(res, done(body.jobId, { usage: { inputTokens: 1e12, outputTokens: 1 } })), /protocol/],
  ['impossible usage of a failed step', true, (body, res) => reply(res, {
    version: VERSION, jobId: body.jobId, status: 'failed', error: 'x', usage: { inputTokens: 1, outputTokens: -1 },
  }), /protocol/],
  ['endless wait', true, (body, res) => reply(res, {
    version: VERSION, jobId: body.jobId, status: 'failed', error: 'x', kind: 'throttled', retryAfterMs: 1e12,
  }), /protocol/],
  ['extra fields', true, (body, res) => reply(res, done(body.jobId, { run: 'rm' })), /protocol/],
  ['not JSON', true, (_body, res) => void res.end('<html>'), /JSON/],
  ['lost job', true, (body, res) => reply(res, { version: VERSION, jobId: body.jobId, status: 'unknown' }), /lost the job/],
  ['worker failure', true,
    (body, res) => reply(res, { version: VERSION, jobId: body.jobId, status: 'failed', error: 'no\x1b[2J' }), /failed: no \[2J/],
  ['permanent HTTP error', true, (_body, res) => void res.writeHead(403).end(), /HTTP 403/],
  ['HTTP 500 every time', true, (_body, res) => void res.writeHead(500).end(), /HTTP 500/, Array(6).fill('start')],
  ['redirect', true, (_body, res) => void res.writeHead(307, { location: 'http://example.invalid/' }).end(), /fetch failed/],
  ['cut connection every time', true, (_body, res) => {
    res.writeHead(200, { 'content-length': '100' }).write('{')
    setTimeout(() => res.destroy(), 5)
  }, /terminated/, Array(6).fill('start')],
]
for (const [name, writable, handler, message, tries = ['start']] of bad) {
  test('hostile worker fails the step: ' + name, () =>
    checkout((cwd) =>
      hostile(handler, async (endpoint, seen) => {
        await assert.rejects(
          runAgentCore({ ...settings, endpoint }, { model, prompt: 'x', writable }, cwd, quick), message)
        assert.deepEqual(seen, [...tries, 'stop'])
        await unchanged(cwd)
      }),
    ))
}

test('a step that hangs times out, and one that is cancelled stops, both ending the session', () =>
  checkout((cwd) =>
    hostile((body, res) => {
      if (body.action === 'start') reply(res, { version: VERSION, jobId: body.jobId, status: 'running' })
    }, async (endpoint, seen) => {
      const job = { model, prompt: 'x', writable: true }
      await assert.rejects(runAgentCore({ ...settings, endpoint }, job, cwd, { ...quick, timeout: 600 }), /timed out/)
      assert.equal(seen.at(-1), 'stop')
      const cancel = new AbortController()
      setTimeout(() => cancel.abort(Error('Changed my mind')), 300)
      await assert.rejects(
        runAgentCore({ ...settings, endpoint }, job, cwd, { ...quick, signal: cancel.signal }), /Changed my mind/)
      assert.equal(seen.at(-1), 'stop')
    }),
  ))

test('transient faults are retried with the same job, so the work runs once', () =>
  checkout((cwd) => {
    const ids = new Set<string>()
    let calls = 0
    return hostile(async (body, res, req) => {
      ids.add(body.jobId)
      calls++
      if (calls === 1) return void res.writeHead(429).end()
      const real = await fetch(worker.endpoint + '/invocations', {
        method: 'POST',
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json', [SESSION_HEADER]: String(req.headers[SESSION_HEADER]) },
      })
      const text = await real.text()
      // The worker accepted the job, but the controller never hears about it.
      if (calls === 2) return void res.destroy()
      if (calls === 4) return void res.writeHead(503).end()
      res.writeHead(200).end(text)
    }, async (endpoint) => {
      const before = worker.log().split('"started"').length
      const { output } = await runAgentCore({ ...settings, endpoint },
        { model, writable: true, prompt: scripted([{ action: 'write', path: 'a', content: 'b' }], 'fine') }, cwd, quick)
      assert.equal(output, 'fine')
      assert.equal(ids.size, 1)
      assert.equal(worker.log().split('"started"').length, before + 1)
    })
  }))

test('stopping the controller stops its session, and a silent controller loses its lease', () =>
  checkout(async (cwd) => {
    const short = await startWorker({ TEST_LEASE: '1500' })
    const code = `
      import { runAgentCore } from './src/agentcore/client.js'
      runAgentCore(${JSON.stringify({ ...settings, endpoint: short.endpoint })},
        { model: 'x', writable: true, prompt: '{"actions":[],"hang":true}' }, ${JSON.stringify(cwd)})
        .catch((error) => console.log(error.message))`
    for (const signal of ['SIGTERM', 'SIGKILL'] as const) {
      const child = spawn(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', code], { cwd: dir })
      children.push(child)
      const exit = new Promise((resolve) => child.once('exit', (_code, by) => resolve(by)))
      let output = ''
      child.stdout.on('data', (chunk) => (output += chunk))
      while ((await ping(short.endpoint)) !== 'HealthyBusy') await sleep(50)
      child.kill(signal)
      assert.equal(await exit, signal)
      if (signal === 'SIGTERM') {
        assert.match(output, /Interrupted by SIGTERM/)
        assert.equal(await ping(short.endpoint), 'Healthy')
      } else {
        assert.equal(await ping(short.endpoint), 'HealthyBusy')
        await sleep(2000)
        assert.equal(await ping(short.endpoint), 'Healthy')
      }
    }
  }))

test('the worker checks its input and keeps one job per session', async () => {
  const post = async (body: unknown, session = 's1', headers: Record<string, string> = {}, endpoint = worker.endpoint) => {
    const result = await fetch(endpoint + '/invocations', {
      method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body),
      headers: { 'content-type': 'application/json', [SESSION_HEADER]: session, ...headers },
    })
    return { status: result.status, body: (await result.json()) as Response & { error?: string } }
  }
  const status = (jobId: string) => ({ version: VERSION, action: 'status', jobId })
  assert.equal((await fetch(worker.endpoint + '/other')).status, 404)
  assert.equal((await post('{}')).status, 400)
  assert.equal((await post(status(randomUUID()), 's1', { 'content-type': 'text/plain' })).status, 415)
  assert.equal((await post({ ...status(randomUUID()), prompt: ['tool'] })).status, 400)
  assert.equal((await post(status(randomUUID()))).body.status, 'unknown')
  await checkout(async (cwd) => {
    const { archive } = await pack(cwd, 1e6)
    const start = (jobId: string): Start => ({
      version: VERSION, action: 'start', jobId, prompt: '{"actions":[],"hang":true}', model: 'm', region: 'eu-west-1',
      writable: true, checkout: archive.toString('base64'),
    })
    const [first, second] = [randomUUID(), randomUUID()]
    assert.equal((await post(start(first), 'job')).body.status, 'running')
    assert.equal((await post(start(first), 'job')).body.status, 'running')
    const refused = (await post(start(second), 'job')).body
    assert.ok(refused.status === 'failed' && /another job/.test(refused.error))
    assert.equal((await post({ ...status(second), action: 'stop' }, 'job')).body.status, 'failed')
    assert.equal((await post({ ...status(first), action: 'stop' }, 'job')).body.status, 'stopped')
    // In AgentCore the process serves one session for its whole life.
    const server = createWorker({ microvm: true })
    await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready))
    const endpoint = 'http://127.0.0.1:' + (server.address() as AddressInfo).port
    assert.equal((await post(status(first), 'mine', {}, endpoint)).body.status, 'unknown')
    const other = (await post(start(second), 'theirs', {}, endpoint)).body
    assert.ok(other.status === 'failed' && /another session/.test(other.error))
    server.closeAllConnections()
    server.close()
  })
  assert.ok(!readdirSync(tmpdir()).some((name) => name.startsWith('stranded-pack-')))
})

test('the worker refuses to start where no write sandbox works', async () => {
  const bin = temp()
  try {
    for (const tool of ['bwrap', 'sandbox-exec']) writeFileSync(join(bin, tool), '#!/bin/sh\nexit 1\n', { mode: 0o700 })
    // The macOS tool has a fixed path, but it cannot start inside another sandbox.
    const outer = process.platform === 'darwin' ? ['/usr/bin/sandbox-exec', '-p', '(version 1)(allow default)(deny file-write* (subpath "/private/nowhere"))'] : []
    const [file, ...args] = [...outer, process.execPath, '--import', 'tsx', 'src/agentcore/worker.ts']
    const child = spawn(file, args, {
      cwd: dir, env: { ...process.env, PATH: bin + ':' + process.env.PATH, STRANDED_WORKER_PORT: '0' }, stdio: 'pipe',
    })
    children.push(child)
    let output = ''
    child.stdout.on('data', (chunk) => (output += chunk))
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000)
    assert.equal(await new Promise((resolve) => child.once('exit', resolve)), 1, output)
    clearTimeout(timer)
    assert.equal(output, '')
  } finally {
    discard(bin)
  }
})

// The real AWS client against a local stand-in for the AgentCore API, in front of the real worker.
test('the AWS client signs, throttles, invokes and stops one session', () =>
  checkout((cwd) => {
    const requests: { path: string; session?: string; signed: boolean }[] = []
    return hostile(async (body, res, req) => {
      const session = req.headers[SESSION_HEADER] as string
      requests.push({ path: decodeURIComponent(req.url!), session, signed: !!req.headers.authorization })
      if (requests.length === 1)
        return void res.writeHead(429, { 'x-amzn-errortype': 'ThrottlingException' }).end('{"message":"slow down"}')
      if (req.url!.includes('/stopruntimesession')) return void res.writeHead(200).end('{}')
      const real = await fetch(worker.endpoint + '/invocations', {
        method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json', [SESSION_HEADER]: session },
      })
      reply(res, (await real.json()) as object)
    }, async (endpoint) => {
      const fake = {
        AWS_ENDPOINT_URL_BEDROCK_AGENTCORE: endpoint, AWS_ACCESS_KEY_ID: 'test', AWS_SECRET_ACCESS_KEY: 'test',
      }
      const saved = Object.keys(fake).map((key) => [key, process.env[key]] as const)
      Object.assign(process.env, fake)
      try {
        const { output } = await runAgentCore({ ...settings, qualifier: 'prod' },
          { model, writable: true, prompt: scripted([{ action: 'write', path: 'a', content: 'b' }], 'fine') }, cwd, quick)
        assert.equal(output, 'fine')
      } finally {
        for (const [key, value] of saved) value === undefined ? delete process.env[key] : (process.env[key] = value)
      }
      assert.equal(readFileSync(join(cwd, 'a'), 'utf8'), 'b')
      assert.ok(requests.every((item) => item.signed && item.session!.length >= 33))
      assert.equal(new Set(requests.map((item) => item.session)).size, 1)
      assert.equal(requests[0].path, '/runtimes/' + arn + '/invocations?qualifier=prod')
      assert.equal(requests.at(-1)!.path, '/runtimes/' + arn + '/stopruntimesession?qualifier=prod')
    })
  }))

test('settings accept agentcore only with a complete, safe setup', () => {
  assert.equal(checkSpec('a', spec, settings).provider, 'bedrock')
  assert.equal(checkSpec('a', { ...spec, runner: 'strands' }).model, model)
  const cases: [object, AgentCore | undefined, RegExp][] = [
    [spec, undefined, /agentcore section/],
    [{ ...spec, cli: 'claude' }, settings, /conflicting/],
    [{ ...spec, provider: 'anthropic', model: 'claude-sonnet-4-6' }, settings, /provider bedrock/],
    [{ ...spec, provider: 'anthropic' }, settings, /disagree/],
    [{ ...spec, model: 'claude-sonnet-4-6' }, settings, /disagree/],
    [{ ...spec, customHarness: './x' }, settings, /custom harness/],
    [{ runner: 'headless', cli: 'claude', model }, settings, /matching CLI/],
  ]
  for (const [value, section, message] of cases) assert.throws(() => checkSpec('a', value, section), message)
  const scratch = temp()
  try {
    const load = (agentcore: object, ...args: string[]) => {
      const file = join(scratch, 'harness.yaml')
      const gate = { maxRetries: 0, commands: [['true']] }
      writeFileSync(file, stringify({
        session: 'test', activeProfile: 'cloud', mainBranch: 'main', accounts: {}, setup: [], agentcore,
        profiles: { cloud: { architect: spec, backend: spec, ui: { runner: 'headless', cli: 'codex', model: 'gpt-5.4' }, verifier: spec } },
        gates: { backend: gate, ui: gate, verifier: gate },
      }))
      return configure(['--config', file, ...args])
    }
    assert.equal(load(settings).nodes.backend.runner, 'agentcore')
    assert.equal(load(settings, '--backend-runner', 'strands').nodes.backend.provider, 'bedrock')
    assert.equal(load(settings, '--backend-cli', 'strands').nodes.backend.runner, 'agentcore')
    assert.throws(() => load(settings, '--backend-runner', 'headless'), /matching CLI/)
    for (const endpoint of ['http://127.0.0.1:8080', 'http://localhost:9', 'http://[::1]:8080/'])
      assert.equal(load({ ...settings, endpoint }).agentcore?.endpoint, endpoint)
    for (const endpoint of [
      'https://127.0.0.1:8080', 'http://example.com', 'http://127.0.0.1.example.com', 'http://user:pass@127.0.0.1',
      'http://127.0.0.1/path', 'http://0.0.0.0:8080', 'file:///etc/passwd',
    ]) assert.throws(() => load({ ...settings, endpoint }), /endpoint/)
    assert.throws(() => load({ ...settings, region: 'us-east-1' }), /disagree/)
    assert.throws(() => load({ ...settings, runtimeArn: 'arn:aws:s3:::x' }))
  } finally {
    discard(scratch)
  }
})

test('headless Claude reports usage without changing the answer', () => {
  const answer = '{"verdict":"pass","commit":"abc"}'
  const result = {
    type: 'result', subtype: 'success', is_error: false, result: answer + '\n', total_cost_usd: 0.5,
    usage: { input_tokens: 11, cache_creation_input_tokens: 3, cache_read_input_tokens: 5, output_tokens: 7 },
  }
  assert.deepEqual(claudeResult(JSON.stringify(result)),
    { output: answer, usage: { inputTokens: 19, outputTokens: 7, costUsd: 0.5 } })
  assert.deepEqual(claudeResult(JSON.stringify({ ...result, usage: 'new shape' })), { output: answer, usage: undefined })
  // Plain text, including an answer that happens to be JSON, passes through untouched.
  for (const text of ['# Plan', answer, 'null', '[1]']) assert.deepEqual(claudeResult(text), { output: text })
  assert.throws(() => claudeResult(JSON.stringify({ ...result, is_error: true, result: 'Not logged in' })), /Not logged in/)
  assert.throws(() => claudeResult('{"type":"result","subtype":"error_max_turns"}'), /error_max_turns/)
  const args = cliArgs({ runner: 'headless', cli: 'claude', model: 'sonnet' }, 'hi', false)
  assert.deepEqual(args.slice(-4), ['-p', '--output-format', 'json', 'hi'])
})
