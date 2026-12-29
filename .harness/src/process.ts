import { execFile } from 'node:child_process'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'

const exec = promisify(execFile)
export type Job = { argv: string[]; cwd: string; env: NodeJS.ProcessEnv }
export async function run({ argv: [file, ...args], cwd, env }: Job, timeout = 900_000, trim = true) {
  try {
    const { stdout } = await exec(file, args, {
      cwd,
      env,
      timeout,
      maxBuffer: 8 * 1024 * 1024,
      encoding: 'utf8',
    })
    return trim ? stdout.trim() : stdout
  } catch (error) {
    const e = error as { stderr?: string; stdout?: string; code?: string; signal?: string }
    throw Error(
      [file, e.signal || e.code, e.stdout?.slice(-2000), e.stderr?.slice(-2000)].filter(Boolean).join('\n'),
    )
  }
}

export function temp(prefix = 'stranded-') {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)))
}
export const discard = (path: string) => rmSync(path, { recursive: true, force: true })
export function environment(): NodeJS.ProcessEnv {
  const { PATH, LANG, TERM, USER, HOME } = process.env
  return { PATH, LANG, TERM, USER, HOME }
}

// Run untrusted tools, external CLIs and build scripts under a write fence.
// Only the controller can write Git metadata. Never silently run unsandboxed.
export function fenced(cwd: string, scratch: string, argv: string[], writable = true): Job {
  cwd = realpathSync(cwd)
  scratch = realpathSync(scratch)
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
      '--bind',
      scratch,
      scratch,
    ]
    if (writable) {
      args.push('--bind', cwd, cwd)
      if (existsSync(git)) args.push('--ro-bind', git, git)
    }
    return { argv: [...args, '--chdir', cwd, '--', ...argv], cwd, env }
  }
  throw Error('A write sandbox is required. Use macOS sandbox-exec or Linux bubblewrap.')
}

export async function isolated(cwd: string, argv: string[], writable = true) {
  const scratch = temp()
  try {
    return await run(fenced(cwd, scratch, argv, writable))
  } finally {
    discard(scratch)
  }
}
