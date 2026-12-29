import { execFileSync } from 'node:child_process'
import { closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, rmSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Event, Recorded } from './state.js'

// A process ID can be reused after a restart, so remember when the process started too.
function started(pid: number) {
  try {
    process.kill(pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ESRCH') return
  }
  try {
    return execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], {
      encoding: 'utf8',
      env: { PATH: process.env.PATH, LC_ALL: 'C', TZ: 'UTC' },
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim() || undefined
  } catch {
    return 'unknown'
  }
}

export function readJournal(file: string) {
  const text = readFileSync(file, 'utf8')
  // A crash can cut the last line short. It was never acknowledged, so drop it.
  const whole = text.slice(0, text.lastIndexOf('\n') + 1)
  const events = whole.split('\n').slice(0, -1).map((line, index) => {
    let event: Recorded
    try {
      event = JSON.parse(line)
    } catch {
      throw Error('Damaged journal at line ' + (index + 1) + ': ' + file)
    }
    if (event.seq !== index + 1) throw Error('Missing journal entry before line ' + (index + 1) + ': ' + file)
    return event
  })
  return { events, bytes: Buffer.byteLength(whole) }
}

// One writer, and every event is on disk before the controller acts on it.
export class Journal {
  private constructor(
    readonly file: string,
    private readonly fd: number,
    private seq: number,
  ) {}
  static open(file: string) {
    mkdirSync(dirname(file), { recursive: true })
    const lock = file + '.lock'
    for (let attempt = 0; ; attempt++) {
      try {
        const fd = openSync(lock, 'wx', 0o600)
        writeSync(fd, JSON.stringify({ pid: process.pid, started: started(process.pid) }))
        closeSync(fd)
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        let holder: { pid: number; started?: string } | undefined
        try {
          holder = JSON.parse(readFileSync(lock, 'utf8'))
        } catch {}
        const now = holder && started(holder.pid)
        if (attempt > 1 || (now && (now === 'unknown' || now === holder?.started)))
          throw Error('This run is already active in process ' + holder?.pid + '. Lock file: ' + lock)
        rmSync(lock, { force: true })
      }
    }
    try {
      const previous = existsSync(file) ? readJournal(file) : { events: [], bytes: 0 }
      const fd = openSync(file, 'a', 0o600)
      ftruncateSync(fd, previous.bytes)
      const dir = openSync(dirname(file), 'r')
      fsyncSync(dir)
      closeSync(dir)
      return { journal: new Journal(file, fd, previous.events.length), events: previous.events }
    } catch (error) {
      rmSync(lock, { force: true })
      throw error
    }
  }
  append(event: Event): Recorded {
    const recorded = { seq: this.seq + 1, at: Date.now(), ...event }
    const line = Buffer.from(JSON.stringify(recorded) + '\n')
    for (let sent = 0; sent < line.length; ) sent += writeSync(this.fd, line, sent)
    fsyncSync(this.fd)
    this.seq++
    return recorded
  }
  close() {
    closeSync(this.fd)
    rmSync(this.file + '.lock', { force: true })
  }
}
