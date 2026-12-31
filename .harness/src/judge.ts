import { flat, git, gitRaw, type Worktrees } from './git.js'
import { isolated } from './process.js'
import { fsTool } from './strands-coder.js'
import {
  changedLines,
  classify,
  definesCheck,
  decide,
  inspect,
  parseDiff,
  plantFaults,
  surface,
  toolKeys,
  type Decision,
  type FileChange,
  type Finding,
} from './rules.js'

export type Check = { name: 'gates' | 'approved-tests' | 'revert' | 'fault'; path: string; detail: string; ok: boolean; log: string }
export type Report = {
  version: 1
  base: string
  candidate: string
  decision: Decision
  findings: Finding[]
  checks: Check[]
}
type Request = {
  repo: string
  base: string
  candidate: string
  setup: string[][]
  commands: string[][]
  // A record the owner approved during this run. It may differ from the base only if it is exactly this version.
  approved?: { path: string; commit: string }
  // False to skip undoing and breaking the change, when that already happened for the same work.
  probes?: boolean
}
// Each probe runs every gate once. Beyond this, a person reads the rest.
export const maxProbes = 20
export const maxFaults = 20

const literal = (cwd: string, ...args: string[]) => git(cwd, '--literal-pathspecs', ...args)
const list = (output: string) => output.split('\0').filter(Boolean)

// What the approved gates reach. The candidate cannot say which scripts matter.
async function approvedSurface(repo: string, base: string, commands: string[][]) {
  const tree: string[] = []
  const links: Record<string, string> = {}
  for (const entry of list(await gitRaw(repo, 'ls-tree', '-r', '-z', base))) {
    const path = entry.slice(entry.indexOf('\t') + 1)
    tree.push(path)
    if (entry.startsWith('120000 ')) links[path] = await gitRaw(repo, 'cat-file', 'blob', entry.split(/[ \t]/)[2])
  }
  const manifests = []
  for (const path of tree.filter((file) => /(^|\/)package\.json$/.test(file) && !file.includes('node_modules/'))) {
    try {
      const { scripts = {} } = JSON.parse(await git(repo, 'show', base + ':' + path))
      manifests.push({ dir: path.slice(0, -'package.json'.length), scripts })
    } catch {
      // No package manager can run a script from it either. Templates often look like this.
      if (path === 'package.json') throw Error('Unreadable approved manifest: ' + path)
    }
  }
  return { tree, gates: surface(commands, manifests, tree, links) }
}

// Changed files that decide what the checks of a roadmap run do.
export async function checkFiles(repo: string, base: string, candidate: string, commands: string[][]) {
  const changed = list(await gitRaw(repo, 'diff', '--name-status', '--no-renames', '--no-ext-diff', '-z', base, candidate))
  const { gates } = await approvedSurface(repo, base, commands)
  const found: string[] = []
  const settings = async (commit: string, path: string) => {
    const text = await gitRaw(repo, 'cat-file', 'blob', commit + ':' + path).catch(() => '{}')
    try {
      return (JSON.parse(text) ?? {}) as Record<string, unknown>
    } catch {
      return {}
    }
  }
  for (let i = 0; i < changed.length; i += 2) {
    const [status, path] = [changed[i], changed[i + 1]]
    if (definesCheck(path, status === 'A', gates)) found.push(path)
    else if (status !== 'A' && /(^|\/)package\.json$/i.test(path)) {
      const [before, after] = [await settings(base, path), await settings(candidate, path)]
      for (const key of toolKeys)
        if (JSON.stringify(before[key]) !== JSON.stringify(after[key])) found.push(path + ' setting "' + key + '"')
    }
  }
  return found
}

export async function inspectChange({ repo, base, candidate, setup, commands, approved }: Request) {
  await git(repo, 'merge-base', '--is-ancestor', base, candidate).catch(() => {
    throw Error('The base must be an ancestor of the candidate')
  })
  const { tree, gates } = await approvedSurface(repo, base, [...setup, ...commands])
  // --text and --no-textconv stop attributes from hiding content.
  const options = ['--no-renames', '--no-ext-diff', '--no-textconv']
  const files: FileChange[] = []
  const changed = list(await gitRaw(repo, 'diff', ...options, '--name-status', '-z', base, candidate))
  for (let i = 0; i < changed.length; i += 2) {
    const [letter, path] = [changed[i], changed[i + 1]]
    if (path === approved?.path) {
      const entry = (commit: string) => gitRaw(repo, '--literal-pathspecs', 'ls-tree', '-z', commit, '--', path)
      if ((await entry(candidate)) === (await entry(approved.commit))) continue
    }
    const status = letter === 'A' ? 'added' : letter === 'D' ? 'deleted' : 'modified'
    try {
      const diff = await gitRaw(
        repo, '--literal-pathspecs', '-c', 'core.quotePath=false', 'diff', ...options, '--text',
        '--src-prefix=a/', '--dst-prefix=b/', '-U1000000', base, candidate, '--', path,
      )
      // A path can also match a directory that replaced the file.
      const found = parseDiff(diff).filter((file) => file.path === path)
      if (letter === 'T' && found.length)
        // A file that became a link, or the reverse, appears as a removal and an addition.
        files.push({ path, status, special: true, exact: true, rows: found.flatMap((file) => file.rows) })
      else if (found.length === 1) files.push({ ...found[0], exact: found[0].rows.length > 0 })
      else throw Error('The judge could not read ' + path)
    } catch (error) {
      if (!String(error).includes('MAXBUFFER')) throw error
      // Too large to read here, so a person reads it.
      files.push({ path, status, special: true, exact: true, rows: [] })
    }
  }
  return { files, gates, tree: new Set(tree), findings: inspect(files, gates) }
}

export async function judge(request: Request, trees: Worktrees): Promise<Report> {
  const { repo, base, candidate, setup, commands } = request
  const { files, gates, tree, findings } = await inspectChange(request)
  const checks: Check[] = []
  const kinds = new Map(files.map((file) => [file, classify(file.path, gates)]))
  const of = (kind: string) => files.filter((file) => kinds.get(file) === kind)
  const add = (rule: string, decision: 'person' | 'block', file: FileChange | undefined) =>
    findings.push({ rule, decision, path: file?.path ?? '', detail: '', lines: file ? changedLines(file) : [] })

  // Gates always run from approved files, whatever the candidate says.
  const blocked = new Set(findings.filter((finding) => finding.decision === 'block').map((finding) => finding.path))
  const gateFiles = files.filter((file) => blocked.has(file.path))
  async function restore(cwd: string, changed: FileChange[]) {
    // Remove additions first in case one replaced an approved directory.
    for (const { path } of changed.filter((file) => !tree.has(file.path)))
      await literal(cwd, 'rm', '-r', '-f', '-q', '--ignore-unmatch', '--', path)
    for (const { path } of changed.filter((file) => tree.has(file.path)))
      await literal(cwd, 'checkout', '-f', base, '--', path)
  }
  async function reset() {
    // The candidate's code has run here. It must not leave a repository whose settings Git would obey.
    await flat(cwd)
    await git(cwd, 'reset', '--hard', '-q', candidate)
    await git(cwd, 'clean', '-fdq')
  }
  async function attempt(cwd: string, steps: string[][], name: Check['name'], path = '', detail = '') {
    let log = ''
    try {
      for (const argv of steps) await isolated(cwd, argv)
    } catch (error) {
      log = String(error).slice(-2000)
    }
    checks.push({ name, path, detail, ok: !log, log })
    return !log
  }
  const everything = [...setup, ...commands]
  const cwd = await trees.add('judge-' + candidate.slice(0, 12), candidate)
  await restore(cwd, gateFiles)
  let sound = await attempt(cwd, everything, 'gates')
  if (!sound) add('gates-failed', 'block', undefined)

  // A changed test may follow the spec or hide a fault. Ask the approved version.
  const edited = of('test').filter((file) => tree.has(file.path))
  if (sound && edited.length) {
    const fresh = await trees.add('judge-tests-' + candidate.slice(0, 12), candidate)
    await restore(fresh, [...gateFiles, ...edited])
    if (!(await attempt(fresh, everything, 'approved-tests'))) {
      sound = false
      for (const file of edited) add('approved-tests-failed', 'person', file)
    }
  }

  // Undo one source file at a time. If every gate still passes, nothing in the
  // evidence depends on that file.
  if (sound && !blocked.size && request.probes !== false) {
    const sources = of('source')
    const noticed: FileChange[] = []
    for (const [index, file] of sources.entries()) {
      if (index >= maxProbes) {
        add('not-probed', 'person', file)
        continue
      }
      await reset()
      await restore(cwd, [file])
      if (await attempt(cwd, commands, 'revert', file.path)) add('unnoticed-change', 'person', file)
      else noticed.push(file)
    }
    // Then break the new code on purpose. Gates that still pass do not check it.
    const planted = noticed.flatMap(plantFaults)
    const step = Math.max(1, planted.length / maxFaults)
    for (let index = 0; index < planted.length; index += step) {
      const { path, line, detail, content } = planted[Math.floor(index)]
      await reset()
      const lines = [{ path, side: 'new' as const, start: line, end: line }]
      try {
        // The candidate's code has run here, so write only through the sandbox.
        await isolated(cwd, [fsTool, 'write', path, content])
      } catch {
        findings.push({ rule: 'not-probed', decision: 'person', path, detail: '', lines })
        continue
      }
      if (await attempt(cwd, commands, 'fault', path, line + ': ' + detail))
        findings.push({ rule: 'unnoticed-fault', decision: 'person', path, detail, lines })
    }
  }
  return { version: 1, base, candidate, decision: decide(findings), findings, checks }
}

export function describe({ decision, findings }: Pick<Report, 'decision' | 'findings'>) {
  const place = (finding: Finding) =>
    finding.lines
      .map(({ path, side, start, end }) => `${path}:${start}${end > start ? '-' + end : ''}${side === 'old' ? ' (removed)' : ''}`)
      .join(', ') || finding.path
  return [
    'Judge: ' + decision,
    ...findings.map((finding) => {
      const detail = finding.detail && ' (' + finding.detail + ')'
      return `  ${finding.decision} ${finding.rule}${detail} ${place(finding)}`.trimEnd()
    }),
  ]
    .join('\n')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f]/g, '')
}
