import { closeSync, existsSync, fsyncSync, ftruncateSync, mkdirSync, openSync, readFileSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { hold } from '../git.js'
import { format, type Event, type Recorded } from './state.js'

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
  const [first] = events
  // Guessing what a newer format means could land something twice.
  if (first?.type === 'run.started' && first.v !== undefined && !(first.v <= format))
    throw Error('This run was written by a newer Stranded, in journal format ' + first.v + '. This version reads up to ' + format + '. Update the harness to open ' + file)
  return { events, bytes: Buffer.byteLength(whole) }
}

// Garbage collection would close the lock of a journal that nothing refers to, and let a second writer in.
const held = new Set<Journal>()
// One writer, and every event is on disk before the controller acts on it.
export class Journal {
  private broken = false
  private constructor(
    readonly file: string,
    private readonly fd: number,
    private readonly release: () => void,
    private seq: number,
    private bytes: number,
  ) {}
  static open(file: string) {
    mkdirSync(dirname(file), { recursive: true })
    const release = hold(file + '.lock')
    if (!release) throw Error('This run is already active in another process: ' + file)
    try {
      const { events, bytes } = existsSync(file) ? readJournal(file) : { events: [], bytes: 0 }
      const fd = openSync(file, 'a', 0o600)
      ftruncateSync(fd, bytes)
      const dir = openSync(dirname(file), 'r')
      fsyncSync(dir)
      closeSync(dir)
      const journal = new Journal(file, fd, release, events.length, bytes)
      held.add(journal)
      return { journal, events }
    } catch (error) {
      release()
      throw error
    }
  }
  append(event: Event): Recorded {
    if (this.broken) throw Error('The journal could not be written before: ' + this.file)
    const recorded = { seq: this.seq + 1, at: Date.now(), ...event }
    const line = Buffer.from(JSON.stringify(recorded) + '\n')
    try {
      for (let sent = 0; sent < line.length; ) sent += writeSync(this.fd, line, sent)
      fsyncSync(this.fd)
    } catch (error) {
      // A full disk can leave half a line. Remove it, so that nothing is ever written after it.
      this.broken = true
      ftruncateSync(this.fd, this.bytes)
      throw error
    }
    this.seq++
    this.bytes += line.length
    return recorded
  }
  close() {
    held.delete(this)
    closeSync(this.fd)
    this.release()
  }
}
