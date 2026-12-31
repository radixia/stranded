import { readFileSync } from 'node:fs'
import { isAbsolute, relative } from 'node:path'
import { z } from 'zod'

// Every hidden test file ends with a test of this name that must fail. If it passes, or is missing while
// others of the file ran, the code under test has tampered with the test library.
export const canary = 'stranded-canary'
export type Results = Map<string, boolean>
const id = (file: string, name: string) => file + '\0' + name
export const fileOf = (test: string) => test.slice(0, test.indexOf('\0'))

const report = z.object({
  testResults: z.array(
    z.object({ name: z.string(), assertionResults: z.array(z.object({ fullName: z.string(), status: z.string() })) }),
  ),
})
const entities: Record<string, string> = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }
const text = (value = '') =>
  value.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    name ? (entities[name] ?? all) : String.fromCodePoint(hex ? parseInt(hex, 16) : Number(dec)))

export function readResults(path: string, format: 'jest' | 'junit', cwd: string): Results {
  const source = readFileSync(path, 'utf8')
  const found: Results = new Map()
  const local = (file: string) => (isAbsolute(file) ? relative(cwd, file) : file)
  // A name used twice counts as one test, which passes only if all of them do.
  const add = (file: string, name: string, passed: boolean) => {
    const key = id(local(file), name.trim())
    found.set(key, passed && (found.get(key) ?? true))
  }
  if (format === 'jest') {
    for (const file of report.parse(JSON.parse(source)).testResults)
      for (const test of file.assertionResults) add(file.name, test.fullName, test.status === 'passed')
    return found
  }
  for (const [, attributes, body = ''] of source.matchAll(/<testcase\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const attribute = (name: string) => {
      const [, a, b] = attributes.match(RegExp('\\s' + name + '=(?:"([^"]*)"|\'([^\']*)\')')) ?? []
      return text(a ?? b)
    }
    const output = body.replace(/<!\[CDATA\[[\s\S]*?\]\]>/g, '')
    const file = attribute('file') || attribute('classname')
    add(file, (attribute('file') ? attribute('classname') + ' ' : '') + attribute('name'), !/<(?:failure|error|skipped)\b/.test(output))
  }
  return found
}

export function forged(results: Results, files: Iterable<string>) {
  const seen = new Set([...results.keys()].map(fileOf))
  return new Set([...files].filter((file) => {
    if (!seen.has(file)) return false
    const own = [...results].filter(([test]) => fileOf(test) === file && test.endsWith(canary))
    return !own.length || own.some(([, passed]) => passed)
  }))
}
