import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { dirname, join } from 'node:path'
import { inspect } from 'node:util'
import { git } from '../src/git.js'
import { environment, isolated, redact, run, temp, discard } from '../src/process.js'

// Run an action with exactly these network variables, whatever this machine uses.
async function network(set: Record<string, string>, action: () => unknown) {
  const saved = { ...process.env }
  for (const name of Object.keys(process.env))
    if (/proxy|cert|_ca|cafile|cainfo/i.test(name)) delete process.env[name]
  Object.assign(process.env, set)
  try {
    await action()
  } finally {
    for (const name of Object.keys(process.env)) delete process.env[name]
    Object.assign(process.env, saved)
  }
}

test('children receive the proxy and certificate variables that are set, and no others', async () => {
  const set = {
    HTTP_PROXY: 'http://proxy.invalid:1',
    https_proxy: 'http://proxy.invalid:2',
    ALL_PROXY: 'socks5://proxy.invalid:3',
    NO_PROXY: 'localhost',
    NODE_EXTRA_CA_CERTS: '/ca.pem',
    SSL_CERT_FILE: '/ca.pem',
    GIT_SSL_CAINFO: '/ca.pem',
    npm_config_cafile: '/ca.pem',
    NPM_CONFIG_HTTPS_PROXY: 'http://proxy.invalid:4',
  }
  await network({ ...set, npm_config_noproxy: '', SOME_PROVIDER_API_KEY: 'secret' }, async () => {
    const env = environment()
    const names = ['PATH', 'LANG', 'TERM', 'USER', 'HOME']
    assert.deepEqual(Object.fromEntries(Object.entries(env).filter(([name]) => !names.includes(name))), set)
    const cwd = temp()
    try {
      const child = JSON.parse(await isolated(cwd, [process.execPath, '-p', 'JSON.stringify(process.env)']))
      for (const [name, value] of Object.entries(set)) assert.equal(child[name], value)
      assert.ok(!('SOME_PROVIDER_API_KEY' in child) && !('HTTPS_PROXY' in child))
    } finally {
      discard(cwd)
    }
  })
  await network({}, () => assert.ok(!Object.keys(environment()).some((name) => /proxy|cert|ca/i.test(name))))
})

const password = 'pä$$/w@r"d\\+1 '
for (const [form, proxy] of [
  ['encoded', 'http://me:' + encodeURIComponent(password) + '@proxy.invalid:8080'],
  ['pasted without encoding', 'http://me:' + password + '@proxy.invalid:8080'],
  ['without a scheme', 'me:' + encodeURIComponent(password) + '@proxy.invalid:8080'],
])
  test('a proxy password stays out of errors however a tool writes it: ' + form, async () => {
    const lower = encodeURIComponent(password).replace(/%../g, (code) => code.toLowerCase())
    const basic = Buffer.from('me:' + password)
    const spellings = {
      environment: proxy,
      decoded: 'http://me:' + password + '@proxy.invalid:8080',
      alone: 'password=' + password + ';',
      encoded: encodeURIComponent(password),
      'lower-case encoding': lower,
      'encoded twice': encodeURIComponent(encodeURIComponent(password)),
      'URL parser': new URL('http://me:' + encodeURIComponent(password) + '@proxy.invalid').href,
      'form encoding': new URLSearchParams({ password }).toString(),
      JSON: JSON.stringify({ proxy, password }),
      'JSON in JSON': JSON.stringify(JSON.stringify({ password })),
      'escaped JSON': JSON.stringify(password).replace('ä', '\\u00e4'),
      inspect: inspect({ password }),
      header: 'Proxy-Authorization: Basic ' + basic.toString('base64'),
      'header list': inspect(['Proxy-Authorization', 'Basic ' + basic.toString('base64')]),
      'base64 alone': basic.toString('base64'),
      base64url: basic.toString('base64url'),
      'latin1 header': 'Basic ' + Buffer.from('me:' + password, 'latin1').toString('base64'),
    }
    await network({ HTTPS_PROXY: proxy }, async () => {
      for (const [name, text] of Object.entries(spellings)) {
        const clean = redact('before ' + text + ' after')
        assert.match(clean, /^before .*\*\*\*.* after$/s, name)
        // Neither the password nor a recognisable part of it survives.
        assert.doesNotMatch(clean, /w@r|w%|r%2|bWU6|r\\*"d|%40r/i, name + ': ' + clean)
      }
      const script = 'console.log(process.env.HTTPS_PROXY); console.error(process.argv[1]); process.exit(3)'
      for (const text of Object.values(spellings)) {
        const error = await run({
          cwd: '/',
          env: environment(),
          argv: [process.execPath, '-e', script, text],
        }).then(
          () => assert.fail(),
          (e: Error) => e,
        )
        assert.match(error.message, /\n3\n/)
        assert.doesNotMatch(inspect(error), /w@r|w%|r%2|bWU6|r\\*"d|%40r/i)
      }
    })
  })

test('logins of unknown services are redacted and ordinary text is kept', async () => {
  await network({}, () => {
    for (const [text, expected] of [
      ['git clone https://user:hunter2@git.invalid/a.git', 'git clone https://***@git.invalid/a.git'],
      ['https://token@git.invalid', 'https://***@git.invalid'],
      ['{"url":"https:\\/\\/a:b@c.invalid"}', '{"url":"https:\\/\\/***@c.invalid"}'],
      ['next=https%3A%2F%2Fa%3Ab%40c.invalid', 'next=https%3A%2F%2F***@c.invalid'],
      ['> Proxy-Authorization: Basic YTpi', '> Proxy-Authorization: Basic ***'],
      ["authorization: 'Bearer abc.def'", "authorization: 'Bearer ***'"],
    ])
      assert.equal(redact(text), expected)
    for (const text of [
      'see http://localhost:3000/a?email=me@example.invalid and mail you@example.invalid',
      '{"url":"http://localhost:3000","email":"me@example.invalid"}',
      'npm error 407 Proxy Authentication Required. Basic checks failed at 12:30',
      'git@github.com:owner/repo.git',
    ])
      assert.equal(redact(text), text)
  })
  // Text without spaces or line breaks must not make the patterns slow.
  const started = Date.now()
  redact('a%2f://\\'.repeat(200_000))
  assert.ok(Date.now() - started < 5000)
})

test('shortening the output never leaves the end or the start of a password', async () => {
  const secret = 'S3cretValue'.repeat(20)
  await network({ HTTPS_PROXY: 'http://me:' + secret + '@proxy.invalid' }, async () => {
    const fail = (script: string, timeout?: number, maxBuffer?: number) =>
      run({ cwd: '/', env: environment(), argv: [process.execPath, '-e', script] }, timeout, maxBuffer).then(
        () => assert.fail(),
        (e: Error) => e.message,
      )
    // The last 2,000 characters start inside the password.
    const start = await fail(
      'process.stdout.write(process.env.HTTPS_PROXY + "x".repeat(1900)); process.exitCode = 1',
    )
    assert.doesNotMatch(start, /Value/)
    const buffer = await fail('process.stdout.write("kept\\n" + process.env.HTTPS_PROXY)', undefined, 60)
    assert.match(buffer, /kept/)
    assert.doesNotMatch(buffer, /S3cret/)
    const killed = await fail(
      'process.stdout.write("kept\\n" + process.env.HTTPS_PROXY.slice(0, 40)); setInterval(() => {}, 1000)',
      1500,
    )
    assert.match(killed, /SIGTERM\nkept/)
    assert.doesNotMatch(killed, /S3cret/)
  })
})

// macOS cannot give a process its own /tmp, so there such a tool still fails.
if (process.platform === 'linux') test('each sandbox has its own /tmp, for tools that ignore TMPDIR', async () => {
  const name = '/tmp/stranded-fixed-place-' + process.pid
  const lock = 'mkdir ' + name + ' && sleep 0.5 && echo mine > ' + name + '/lock && cat ' + name + '/lock'
  const [one, two] = [temp(), temp()]
  try {
    const runs = [isolated(one, ['sh', '-c', lock]), isolated(two, ['sh', '-c', lock]), isolated(one, ['sh', '-c', lock], false)]
    assert.deepEqual(await Promise.all(runs), ['mine', 'mine', 'mine'])
    assert.ok(!existsSync(name), 'nothing reaches the /tmp of this machine')
    await assert.rejects(isolated(one, ['sh', '-c', 'echo x > ' + join(one, 'x')], false), /Read-only file system/)
    assert.deepEqual(readdirSync(one), [])
  } finally {
    discard(one)
    discard(two)
    discard(name)
  }
})

const refused = /Read-only file system|Operation not permitted/
test('a worktree under /tmp works in the sandbox, and nothing beside it can be written', async () => {
  const [root, elsewhere] = [mkdtempSync('/tmp/stranded repo '), mkdtempSync('/tmp/stranded-tree-')]
  try {
    const repo = join(root, 'product')
    const cwd = join(elsewhere, 'product')
    mkdirSync(repo)
    await git(repo, 'init', '-b', 'main')
    await git(repo, '-c', 'user.name=T', '-c', 'user.email=t@example.invalid', 'commit', '--allow-empty', '-m', 'first')
    await git(repo, 'worktree', 'add', '--detach', cwd)
    writeFileSync(join(cwd, 'new'), '')
    for (const writable of [true, false]) {
      assert.equal(await isolated(cwd, ['git', 'status', '--porcelain'], writable), '?? new')
      for (const path of [join(repo, 'x'), join(repo, '.git/x'), join(root, 'x'), join(elsewhere, 'x'), join(cwd, '.git')])
        await assert.rejects(isolated(cwd, ['sh', '-c', 'echo x >> "$0"', path], writable), refused, path)
      await assert.rejects(isolated(cwd, ['git', 'add', 'new'], writable), refused)
    }
    assert.match(readFileSync(join(cwd, '.git'), 'utf8'), /^gitdir: .+\n$/)
    assert.deepEqual([readdirSync(root), readdirSync(elsewhere), readdirSync(repo)], [['product'], ['product'], ['.git']])
  } finally {
    discard(root)
    discard(elsewhere)
  }
})

if (process.platform === 'linux') test('sockets that would act for a step outside the sandbox are out of its reach', async () => {
  // Outside /tmp, which a step does not see anyway.
  const home = mkdtempSync('/var/tmp/stranded-home-')
  const cwd = temp()
  const saved = { ...process.env }
  const paths = ['.docker/run/docker.sock', '.ssh/agent/s.1', '.gnupg/S.gpg-agent', 'given.sock', 'other.sock'].map((path) => join(home, path))
  const servers = await Promise.all(paths.map(async (path) => {
    mkdirSync(dirname(path), { recursive: true })
    const server = createServer((socket) => socket.end())
    await new Promise<void>((ready) => server.listen(path, ready))
    return server
  }))
  try {
    Object.assign(process.env, { HOME: home, SSH_AUTH_SOCK: join(home, 'given.sock') })
    const script = `for (const path of process.argv.slice(1)) require('net').connect(path)
      .on('connect', () => console.log(path)).on('error', () => {})`
    for (const writable of [true, false])
      // An ordinary socket stays reachable, for example that of a local database.
      assert.equal(await isolated(cwd, ['node', '-e', script, ...paths], writable), join(home, 'other.sock'))
  } finally {
    for (const name of ['HOME', 'SSH_AUTH_SOCK'])
      if (saved[name] === undefined) delete process.env[name]
      else process.env[name] = saved[name]
    for (const server of servers) server.close()
    discard(cwd)
    discard(home)
  }
})

test('a failed command keeps the start and the end of its output, without a password across the gap', async () => {
  const cwd = temp()
  try {
    await network({ HTTPS_PROXY: 'http://me:pa55-w0rd@proxy.invalid:1' }, async () => {
      // As esbuild does: the problem first, then a long command line and a stack trace.
      for (const stream of ['stdout', 'stderr']) {
        const script = `process.${stream}.write('src/a.ts:3:7: ERROR: Expected ";"\\n' + 'pa55-w0rd at x\\n'.repeat(500) + 'the end', () => process.exit(1))`
        const { message } = await isolated(cwd, ['node', '-e', script], false).then(() => assert.fail(), (error: Error) => error)
        assert.match(message, /ERROR: Expected ";"/)
        assert.match(message, /the end$/)
        assert.match(message, /\[\d+ characters left out\]/)
        assert.doesNotMatch(message, /pa55|w0rd/)
        assert.ok(message.length < 2100)
      }
    })
  } finally {
    discard(cwd)
  }
})
