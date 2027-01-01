import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readdirSync, readFileSync, readlinkSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { discard, temp } from './process.js'

// Temporary folders that hold a copy of a login. The name says which process made one, because a step can
// write inside its folder but cannot rename it. So a later run can tell what a killed controller left.
const short = (text: string) => createHash('sha256').update(text).digest('hex').slice(0, 6)
const ps = (...args: string[]) =>
  execFileSync('/bin/ps', args, { encoding: 'utf8', env: { LC_ALL: 'C' }, maxBuffer: 256 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })

// Process numbers mean something only on one machine, until it restarts, and in one container.
const place = () =>
  short(process.platform === 'linux'
    ? readFileSync('/proc/sys/kernel/random/boot_id', 'utf8') + readlinkSync('/proc/self/ns/pid') : hostname())

// Numbers are used again, so the start time belongs to the identity.
function started(pid: number) {
  try {
    process.kill(pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return undefined
    throw error
  }
  if (process.platform !== 'linux') return short(ps('-o', 'lstart=', '-p', String(pid)))
  // The name in the second field can contain spaces and brackets.
  const stat = readFileSync('/proc/' + pid + '/stat', 'utf8')
  return short(stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19])
}

// A command line agent can outlive its controller, in a Herdr pane or on macOS. Its folder holds its process
// number. A step can change that file, but only to keep its own folder longer.
export const agentFile = 'agent-process'
export const occupy = (folder: string, pid: number) => writeFileSync(join(folder, agentFile), pid + ' ' + (started(pid) ?? 'ended'))
function occupied(folder: string) {
  const path = join(folder, agentFile)
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat?.isFile() || stat.size > 100) return false
  const [, pid, start] = readFileSync(path, 'utf8').match(/^([1-9]\d{0,9})(?: (\w+))?\s*$/) ?? []
  const now = pid && started(Number(pid))
  // Without a start time, any process with this number counts.
  return !!now && (!start || now === start)
}
// The environment also names the folder, which finds what the agent started. macOS hides it for its own programs.
function environments() {
  if (process.platform !== 'linux') return ps('-axEww', '-o', 'command=')
  return readdirSync('/proc').filter((name) => /^\d+$/.test(name)).map((pid) => {
    try {
      return readFileSync('/proc/' + pid + '/environ', 'latin1')
    } catch {
      return ''
    }
  }).join('\n')
}

const mine = new Set<string>()
let prefix: string | undefined
export function ownTemp() {
  if (!prefix) {
    prefix = 'stranded-' + process.pid + '-' + place() + started(process.pid) + '-'
    // Also for a second Ctrl-C, which does not wait for anything.
    process.once('exit', () => mine.forEach(discard))
  }
  const path = temp(prefix)
  mine.add(path)
  return path
}
export function discardOwn(path: string) {
  discard(path)
  mine.delete(path)
}

// Removes folders of controllers that no longer run. Anything in doubt stays.
export function sweep() {
  const here = place()
  const left = readdirSync(tmpdir()).filter((name) => {
    const [, pid, where, start] = name.match(/^stranded-(\d+)-([0-9a-f]{6})([0-9a-f]{6})-[a-zA-Z0-9]{6}$/) ?? []
    if (!pid || where !== here) return false
    try {
      const stat = lstatSync(join(tmpdir(), name))
      return stat.isDirectory() && stat.uid === process.getuid?.() && started(Number(pid)) !== start
    } catch {
      return false
    }
  })
  if (!left.length) return
  const users = environments()
  for (const name of left) {
    const folder = join(tmpdir(), name)
    try {
      if (!users.includes(name) && !occupied(folder)) discard(folder)
    } catch {
      // In doubt.
    }
  }
}
