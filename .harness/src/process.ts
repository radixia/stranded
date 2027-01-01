import { isUtf8 } from 'node:buffer'
import { execFile } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export type Job = { argv: string[]; cwd: string; env: NodeJS.ProcessEnv }
type Failure = { stderr?: string; stdout?: string; code?: string; signal?: string; killed?: boolean }

// A failed agent step: what it used anyway, and why it ended. 'stopped' means that the agent ran and reached
// a limit, so the same thing again would do the same. 'throttled' means that the service was too busy.
// Cached tokens are not part of `inputTokens`. A runner that cannot tell them apart leaves them in there.
export type Usage = { inputTokens: number; outputTokens: number; cacheReadTokens?: number; cacheWriteTokens?: number; costUsd?: number }
// In USD, with a price per million tokens. Writing to the cache for five minutes costs a quarter more than
// sending the text, and reading a tenth. Some models read for less, so this never counts too little.
export const priced = ({ inputTokens, outputTokens, cacheReadTokens = 0, cacheWriteTokens = 0 }: Usage, price: { input: number; output: number }) =>
  ((inputTokens + 1.25 * cacheWriteTokens + 0.1 * cacheReadTokens) * price.input + outputTokens * price.output) / 1e6
export const unused = (u: Usage) => !u.inputTokens && !u.outputTokens && !u.cacheReadTokens && !u.cacheWriteTokens

type Details = { usage?: Usage; kind?: 'stopped' | 'throttled'; retryAfterMs?: number }
export class StepError extends Error {
  usage?: Details['usage']
  kind?: Details['kind']
  retryAfterMs?: number
  constructor(message: string, { usage, kind, retryAfterMs }: Details = {}) {
    super(message)
    this.usage = usage
    this.kind = kind
    this.retryAfterMs = retryAfterMs
  }
}

type Extra = {
  // Gets the process number as soon as the command runs.
  began?: (pid: number) => void
  // Keep whitespace at both ends of the output.
  trim?: boolean
  signal?: AbortSignal
  // Makes a better error from everything the command wrote. The message is shortened and has no logins in it.
  failed?: (message: string, end: { stdout: string; stderr: string; timedOut: boolean }) => Error
}
export async function run(
  { argv: [file, ...args], cwd, env }: Job,
  timeout = 900_000,
  maxBuffer = 8 * 1024 * 1024,
  { signal, failed, trim = true, began }: Extra = {},
) {
  const running = exec(file, args, { cwd, env, timeout, maxBuffer, encoding: 'utf8', signal })
  try {
    if (running.child.pid) began?.(running.child.pid)
  } catch (error) {
    // Nothing would know about this process.
    running.catch(() => {})
    running.child.kill('SIGKILL')
    throw error
  }
  // Nobody will type anything. Some programs, such as Pi, wait for the end of their input first.
  running.child.stdin?.end()
  try {
    const { stdout } = await running
    return trim ? stdout.trim() : stdout
  } catch (error) {
    // An interrupted command is still ending, and may be writing where the caller wants to clean up.
    const { child } = running
    if (signal?.aborted && child.pid && child.exitCode === null && child.signalCode === null) {
      const kill = setTimeout(() => child.kill('SIGKILL'), 3000)
      await once(child, 'exit')
      clearTimeout(kill)
    }
    const e = error as Failure
    // Output that stops mid-line can end inside a password, where no pattern would recognise it.
    const cut = e.signal || e.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    const shown = (output = '') =>
      clip(problems(redact(cut ? output.slice(0, output.lastIndexOf('\n') + 1) : output, env), 2000), 2000)
    const message = [file, e.signal || e.code, shown(e.stdout), shown(e.stderr)].filter(Boolean).join('\n')
    const timedOut = !!e.killed && !signal?.aborted && e.code !== 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
    throw failed?.(message, { stdout: e.stdout ?? '', stderr: e.stderr ?? '', timedOut }) ?? Error(message)
  }
}

const quoted = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/-]/g, '\\$&')
// Match one character as URLs, JSON, shells and logs may write it, including percent-encoding twice.
function spelled(char: string) {
  const hex = (n: number, width: number) =>
    n
      .toString(16)
      .padStart(width, '0')
      .replace(/[a-f]/g, (h) => '[' + h + h.toUpperCase() + ']')
  const percent = (encoding: 'utf8' | 'latin1') =>
    Array.from(Buffer.from(char, encoding), (byte) => '%(?:25){0,3}' + hex(byte, 2)).join('')
  const units = Array.from({ length: char.length }, (_, i) => '\\\\u' + hex(char.charCodeAt(i), 4)).join('')
  const plain = /[a-z0-9]/i.test(char)
    ? char
    : char === '\\'
      ? '\\\\{1,4}'
      : '\\\\{0,4}' + (char === ' ' ? '[ +]' : quoted(char))
  return '(?:' + [plain, percent('utf8'), percent('latin1'), units].join('|') + ')'
}
const decoded = (text: string) =>
  text.replace(/(?:%[0-9a-f]{2})+/gi, (run) => {
    const bytes = Buffer.from(run.replaceAll('%', ''), 'hex')
    return bytes.toString(isUtf8(bytes) ? 'utf8' : 'latin1')
  })

// Proxy passwords can come back in a child's output on their own, decoded, or as a Basic header.
function secrets(env: NodeJS.ProcessEnv) {
  const plain = new Set<string>()
  const base64 = new Set<string>()
  for (const [key, value] of Object.entries(env)) {
    // Up to the last @: people also paste passwords that contain an unencoded / or @.
    const login = /proxy/i.test(key) && value?.match(/^(?:[a-z][a-z0-9+.-]*:\/\/)?(.+)@/is)?.[1]
    if (!login) continue
    const [user, ...rest] = login.split(':')
    for (const form of [String, decoded]) {
      // Without a colon the whole login is a token.
      const password = form(rest.length ? rest.join(':') : user)
      const text = rest.length ? form(user) + ':' + password : password
      plain.add(text)
      // Shorter ones would blank out ordinary text. They are still caught inside a URL or a header.
      if (password.length >= 4) plain.add(password)
      for (const pair of [rest.length ? text : text + ':', password])
        for (const encoding of ['utf8', 'latin1'] as const)
          if (pair.length >= 4) base64.add(Buffer.from(pair, encoding).toString('base64').replace(/=+$/, ''))
    }
  }
  const longest = (set: Set<string>) => [...set].sort((a, b) => b.length - a.length)
  return [
    ...longest(plain).map((text) => Array.from(text, spelled).join('')),
    ...longest(base64).map(
      (text) =>
        text.replaceAll('+', '(?:\\+|-|%2[Bb])').replaceAll('/', '(?:\\\\?/|_|%2[Ff])') + '(?:=|%3[Dd]){0,2}',
    ),
  ].map((source) => new RegExp(source, 'g'))
}

const encodedLogin = RegExp(
  /(P3aP2fP2f)(?:(?!P2f)[^\s"'<>/&])*P40/.source.replaceAll('P', '%(?:25){0,3}'),
  'gi',
)
const authorization =
  /(authorization["']?\s*[:=,]\s*["']?(?:basic|bearer|digest|ntlm|negotiate) +)[^\s"',]+/gi

// Remove logins from text that people, logs or a model will see. Apply it before shortening the text.
export function redact(text: string, env: NodeJS.ProcessEnv = {}) {
  for (const secret of [...secrets(process.env), ...secrets(env)]) text = text.replace(secret, '***')
  return text
    .replace(/(:(?:\\{0,4}\/){2})[^\s/?#"<>\\]*@/g, '$1***@')
    .replace(encodedLogin, '$1***@')
    .replace(authorization, '$1***')
}

// Shortens text to `max` characters from its start and its end. Some tools print the problem first, others last.
// Use redact first: a cut can go through a password, and no pattern would recognise the rest.
export function clip(text: string, max: number) {
  if (text.length <= max) return text
  const note = (left: number) => '\n[' + left + ' characters left out]\n'
  const keep = Math.max(0, max - note(text.length).length)
  const head = Math.ceil(keep / 2)
  return text.slice(0, head) + note(text.length - keep) + text.slice(text.length - (keep - head))
}

// Tests that passed would push the one that failed out of a shortened log. Knows the output of Node's test runner.
export const problems = (log: string, max: number) =>
  log.length <= max ? log
    : log.replace(/^( *)# Subtest: .*\n\1ok .*\n(?:\1  ---\n(?:\1  .*\n)*?\1  \.\.\.\n)?/gm, '').replace(/^ *✔ .*\n/gm, '')

// Lets actions through in order while their weights fit in `size`. One that never fits runs alone.
export class Gate {
  private used = 0
  private readonly waiting: { weight: number; go: () => void }[] = []
  constructor(private readonly size: number) {}
  private fits(weight: number) {
    return !this.used || this.used + weight <= this.size
  }
  // Returns the function that lets the next one in.
  async enter(weight = 1) {
    if (this.waiting.length || !this.fits(weight)) await new Promise<void>((go) => this.waiting.push({ weight, go }))
    else this.used += weight
    let inside = true
    return () => {
      if (!inside) return
      inside = false
      this.used -= weight
      for (let next; (next = this.waiting[0]) && this.fits(next.weight); this.waiting.shift()) {
        this.used += next.weight
        next.go()
      }
    }
  }
}

// Without this, Ctrl-C would leave paid agents running until their own time limit, and copies of logins on disk.
const live = new Map<AbortController, Promise<unknown>>()
const signals = ['SIGHUP', 'SIGINT', 'SIGTERM'] as const
const interrupted = async (signal: NodeJS.Signals) => {
  const steps = [...live]
  for (const [controller] of steps) controller.abort(Error('Interrupted by ' + signal))
  await Promise.allSettled(steps.map(([, step]) => step))
  for (const name of signals) process.removeListener(name, interrupted)
  if (!process.listenerCount(signal)) process.kill(process.pid, signal)
}
export function interruptible<T>(action: (interrupt: AbortSignal) => Promise<T>) {
  const controller = new AbortController()
  const step = action(controller.signal).finally(() => {
    live.delete(controller)
    if (!live.size) for (const name of signals) process.removeListener(name, interrupted)
  })
  if (!live.size) for (const name of signals) process.on(name, interrupted)
  live.set(controller, step)
  return step
}

export function temp(prefix = 'stranded-') {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)))
}
export const discard = (path: string) => rmSync(path, { recursive: true, force: true })

// Networks behind a proxy need these to install anything. Proxy addresses can hold a password: see redact.
const proxy = [
  ...['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY', 'NO_PROXY'],
  ...['NPM_CONFIG_PROXY', 'NPM_CONFIG_HTTPS_PROXY', 'NPM_CONFIG_NOPROXY', 'NPM_CONFIG_CAFILE'],
].flatMap((name) => [name, name.toLowerCase()])
const certificates = [
  ...['NODE_USE_ENV_PROXY', 'NODE_USE_SYSTEM_CA', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE', 'SSL_CERT_DIR'],
  ...['REQUESTS_CA_BUNDLE', 'CURL_CA_BUNDLE', 'GIT_SSL_CAINFO', 'GIT_SSL_CAPATH'],
]
export function environment(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const name of ['PATH', 'LANG', 'TERM', 'USER', 'HOME', ...proxy, ...certificates]) {
    const value = process.env[name]
    // npm run exports an empty npm_config_noproxy, which would switch NO_PROXY off in a nested npm.
    if (value === undefined || (!value && /^npm_config_/i.test(name))) continue
    env[name] = value
  }
  return env
}

const content = (file: string) => (statSync(file, { throwIfNoEntry: false })?.isFile() ? readFileSync(file, 'utf8') : '')

// The entries of `shared`, a folder about to be covered, that a step needs: those with the repository behind a
// worktree, the harness, the command, a folder on PATH or a certificate. Whole entries, because a tool finds
// its other files next to it.
function needed(shared: string, cwd: string, argv: string[], env: NodeJS.ProcessEnv) {
  const link = content(join(cwd, '.git')).match(/^gitdir: (.+)$/m)?.[1]
  const git = resolve(cwd, link ?? '.git')
  const common = resolve(git, content(join(git, 'commondir')).trim())
  const objects = join(common, 'objects')
  const borrowed = content(join(objects, 'info/alternates')).split('\n').filter(Boolean)
  const files = certificates.concat('NPM_CONFIG_CAFILE').flatMap((name) => [env[name], env[name.toLowerCase()]])
  const paths = [
    cwd, git, common, ...borrowed.map((path) => resolve(objects, path)),
    resolve(import.meta.dirname, '..'), process.execPath, ...argv, ...(env.PATH ?? '').split(delimiter), ...files,
  ].filter((path): path is string => !!path && isAbsolute(path) && existsSync(path))
  // A path can lead here through a link.
  return new Set(
    paths.flatMap((path) => [resolve(path), realpathSync(path)])
      .filter((path) => path.startsWith(shared + '/'))
      .map((path) => join(shared, path.slice(shared.length + 1).split('/')[0])),
  )
}

// Sockets of services that act for whoever connects, outside the fence: container engines and the message bus
// can start any command, and key agents sign with the user's keys. A read-only mount does not stop a connection.
// This covers the usual places. Other sockets, and Linux sockets that have no file, stay reachable.
function doors() {
  const home = homedir()
  const uid = process.getuid?.()
  const given = ['DOCKER_HOST', 'CONTAINER_HOST', 'SSH_AUTH_SOCK', 'DBUS_SESSION_BUS_ADDRESS']
    .map((name) => process.env[name]?.replace(/^unix:(?:path=|\/\/)?/, '').split(/[,;]/)[0] ?? '')
  const files = [
    '/run/docker.sock', '/run/podman/podman.sock', '/run/containerd/containerd.sock', '/run/crio/crio.sock',
    '/run/buildkit/buildkitd.sock', '/run/dbus/system_bus_socket', '/run/systemd/private', ...given,
    ...['.docker/run/docker.sock', '.docker/desktop/docker.sock', '.colima/default/docker.sock', '.1password/agent.sock',
      '.gnupg/S.gpg-agent', '.gnupg/S.gpg-agent.extra', '.gnupg/S.gpg-agent.ssh'].map((path) => join(home, path)),
  ]
  // The first is where the desktop, rootless containers and most agents keep theirs.
  const folders = ['/run/user/' + uid, join(home, '.ssh/agent')]
  const real = (paths: string[], fits: (path: string) => boolean | undefined) =>
    [...new Set(paths.filter((path) => isAbsolute(path) && existsSync(path)).map((path) => realpathSync(path)))].filter(fits)
  return {
    files: real(files, (path) => statSync(path, { throwIfNoEntry: false })?.isSocket()),
    folders: real(folders, (path) => statSync(path, { throwIfNoEntry: false })?.isDirectory()),
  }
}

// Checkouts whose installed packages come from a shared base, each with a private layer for changes in its home.
export const layered = new Map<string, { home: string; folders: { base: string; at: string }[] }>()
const layers = resolve(import.meta.dirname, '../tools/layers.sh')
const fileTool = resolve(import.meta.dirname, '../tools/fs.sh')

// Run untrusted tools, external CLIs and build scripts under a write fence.
// Only the controller can write Git metadata. Never silently run unsandboxed.
// It cannot read the folders in `hide` either, apart from its own checkout.
export function fenced(cwd: string, scratch: string, argv: string[], writable = true, hide: string[] = []): Job {
  cwd = realpathSync(cwd)
  scratch = realpathSync(scratch)
  hide = hide.filter((path) => existsSync(path)).map((path) => realpathSync(path))
  const env = {
    ...environment(),
    HOME: scratch,
    TMPDIR: scratch,
    TMP: scratch,
    TEMP: scratch,
    ALLOWED_WORKTREE: cwd,
    GIT_OPTIONAL_LOCKS: '0',
    CI: '1',
  }
  const git = join(cwd, '.git')
  if (process.platform === 'darwin') {
    const quote = JSON.stringify
    const policy = [
      '(version 1)',
      '(allow default)',
      '(deny file-write*)',
      '(allow file-write* (literal "/dev/null") (literal "/dev/tty") (regex #"^/dev/ttys[0-9]+$"))',
      '(allow file-write* (subpath ' + quote(scratch) + '))',
      writable ? '(allow file-write* (subpath ' + quote(cwd) + '))' : '',
      '(deny file-write* (subpath ' + quote(git) + '))',
      // Tools look up the folders above their own, so they may still see that these exist.
      ...hide.map((path) => '(deny file-read-data (subpath ' + quote(path) + '))'),
      ...(hide.length ? [cwd, scratch] : []).map((path) => '(allow file-read-data (subpath ' + quote(path) + '))'),
    ].join('\n')
    return { argv: ['/usr/bin/sandbox-exec', '-p', policy, ...argv], cwd, env }
  }
  if (process.platform === 'linux') {
    const args = [
      'bwrap',
      '--die-with-parent',
      '--unshare-pid',
      '--unshare-ipc',
      '--ro-bind',
      '/',
      '/',
      '--dev',
      '/dev',
      '--proc',
      '/proc',
    ]
    const { files, folders } = doors()
    // Version managers keep links to Node in the same folder as the sockets.
    const shown: string[] = []
    const show = (folder: string) => {
      for (const path of needed(folder, cwd, argv, env)) {
        if (statSync(path).isSocket()) continue
        args.push('--ro-bind', path, path)
        shown.push(path)
      }
    }
    const covered = folders.filter((path) => path !== cwd)
    for (const path of covered) {
      args.push('--tmpfs', path)
      show(path)
    }
    // Some tools write to a fixed place in /tmp whatever TMPDIR says, as pnpm does with its lock. Give each
    // step its own /tmp on the scratch disk, where nothing of the machine's /tmp shows except what it needs.
    const shared = existsSync('/tmp') ? realpathSync('/tmp') : ''
    if (shared && cwd !== shared && !shared.startsWith(cwd + '/') && scratch !== shared) {
      const own = join(scratch, '.tmp')
      mkdirSync(own, { recursive: true })
      args.push('--bind', own, shared)
      covered.push(shared)
      show(shared)
    }
    const inside = (list: string[], path: string) => list.some((entry) => path === entry || path.startsWith(entry + '/'))
    for (const path of files)
      if (!inside(covered, path) || inside(shown, path)) args.push('--ro-bind', '/dev/null', path)
    for (const path of hide) {
      if (statSync(path).isDirectory()) { if (!covered.includes(path)) args.push('--tmpfs', path) }
      else if (!inside(covered, path) || inside(shown, path)) args.push('--ro-bind', '/dev/null', path)
    }
    if (inside(hide, cwd)) args.push('--ro-bind', cwd, cwd)
    args.push('--bind', scratch, scratch)
    if (writable) {
      args.push('--bind', cwd, cwd)
      if (existsSync(git)) args.push('--ro-bind', git, git)
    }
    // Without this, a command that runs as root could make the whole disk writable again.
    args.push('--cap-drop', 'ALL')
    const over = layered.get(cwd)
    if (!over) return { argv: [...args, '--chdir', cwd, '--', ...argv], cwd, env }
    // Mounts need rights that only the outer namespace has. The command runs in one of its own, as the same user.
    const user = ['--unshare-user', '--uid', String(process.getuid!()), '--gid', String(process.getgid!())]
    return {
      argv: [
        'bwrap', '--die-with-parent', '--unshare-user', '--uid', '0', '--gid', '0', '--cap-add', 'ALL', '--dev-bind', '/', '/', '--',
        'sh', layers, over.home, writable && argv[0] !== fileTool ? 'work' : 'look', String(over.folders.length),
        ...over.folders.flatMap(({ base, at }) => [base, join(cwd, at)]), ...args, ...user, '--chdir', cwd, '--', ...argv,
      ],
      cwd, env,
    }
  }
  throw Error('A write sandbox is required. Use macOS sandbox-exec or Linux bubblewrap.')
}

// Where this machine keeps logins and keys. Code under test has no business there.
export const logins = () =>
  ['.aws', '.claude', '.claude.json', '.codex', '.gemini', '.config/anthropic', '.config/gcloud', '.config/gh', '.netrc', '.ssh'].map((path) => join(homedir(), path))

export async function isolated(cwd: string, argv: string[], writable = true, hide: string[] = []) {
  const scratch = temp()
  try {
    return await run(fenced(cwd, scratch, argv, writable, hide))
  } finally {
    discard(scratch)
  }
}
