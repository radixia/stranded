// Static half of the merge judge. Pure functions over a unified diff, with no
// Node imports, so the owner's page runs the same rules as the controller.
export type Decision = 'pass' | 'person' | 'block'
export type Lines = { path: string; side: 'new' | 'old'; start: number; end: number }
export type Finding = {
  rule: string
  decision: 'person' | 'block'
  path: string
  detail: string
  lines: Lines[]
}
type Row = { kind: ' ' | '+' | '-'; text: string; old: number; new: number }
export type FileChange = {
  path: string
  status: 'added' | 'deleted' | 'modified'
  special: boolean
  // Set by the judge when it asked Git for the entire content change.
  exact?: boolean
  // Full contents, available only when the diff carries the whole file.
  before?: string
  after?: string
  rows: Row[]
}
export type Kind = 'protected' | 'manifest' | 'lockfile' | 'test' | 'docs' | 'source'
// `runs` holds the files that a gate executes. `files` also has those it only names, such as a build's entry point.
export type Surface = { names: string[]; files: string[]; runs: string[] }

// Without the harness configuration, assume the usual names lead to a gate.
export const usualSurface: Surface = {
  names: ['test', 'test:*', 'lint', 'lint:*', 'typecheck', 'check', 'check:*', 'build', 'build:*', 'verify', 'ci'],
  files: [],
  runs: [],
}

function unquote(raw: string) {
  const path = raw.replace(/\t$/, '')
  return path.startsWith('"') ? (JSON.parse(path) as string) : path
}

export function parseDiff(diff: string): FileChange[] {
  const input = diff.split('\n')
  const files: FileChange[] = []
  let i = 0
  while (i < input.length) {
    const header = /^diff --git (.+)$/.exec(input[i])
    if (!header) {
      if (input[i].startsWith('@@ ')) throw Error('Expected a diff --git header before the first hunk')
      i++
      continue
    }
    i++
    const middle = (header[1].length - 1) / 2
    let path = ''
    if (header[1][middle] === ' ') path = unquote(header[1].slice(middle + 1)).slice(2)
    const file: FileChange = { path, status: 'modified', special: false, rows: [] }
    let previous = ''
    let whole = true
    let hunks = 0
    for (; i < input.length && !input[i].startsWith('diff --git '); ) {
      const line = input[i++]
      if (line.startsWith('new file mode')) file.status = 'added'
      if (line.startsWith('deleted file mode')) file.status = 'deleted'
      if (/^(new file mode|deleted file mode|new mode) (120000|160000)/.test(line)) file.special = true
      if (/^new mode/.test(line) || /^(Binary files|GIT binary patch)/.test(line)) file.special = true
      if (line.startsWith('rename from ')) previous = unquote(line.slice(12))
      if (line.startsWith('rename to ')) file.path = unquote(line.slice(10))
      if (line.startsWith('--- ') && line !== '--- /dev/null') file.path ||= unquote(line.slice(4)).slice(2)
      if (line.startsWith('+++ ') && line !== '+++ /dev/null') file.path = unquote(line.slice(4)).slice(2)
      const hunk = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line)
      if (!hunk) continue
      hunks++
      let [oldLine, oldLeft, newLine, newLeft] = [hunk[1], hunk[2] ?? 1, hunk[3], hunk[4] ?? 1].map(Number)
      if (hunks > 1 || oldLine > 1 || newLine > 1) whole = false
      // Count lines instead of guessing: content can look like a diff header.
      while (oldLeft > 0 || newLeft > 0) {
        if (i > input.length) throw Error('Truncated diff: ' + file.path)
        // Pasted text can lose one final blank context line.
        const row = input[i++] ?? ' '
        if (row.startsWith('\\')) continue
        const kind = (row[0] ?? ' ') as Row['kind']
        if (kind !== ' ' && kind !== '+' && kind !== '-') throw Error('Malformed hunk: ' + file.path)
        file.rows.push({ kind, text: row.slice(1), old: oldLine, new: newLine })
        if (kind !== '+') (oldLine++, oldLeft--)
        if (kind !== '-') (newLine++, newLeft--)
      }
    }
    if (!file.path) throw Error('Unreadable file header')
    if (file.rows.some((row) => row.text.includes('\0'))) file.special = true
    if (whole) {
      const side = (skip: string) =>
        file.rows
          .filter((row) => row.kind !== skip)
          .map((row) => row.text)
          .join('\n')
      if (file.status !== 'added') file.before = side('+')
      if (file.status !== 'deleted') file.after = side('-')
    }
    if (previous && previous !== file.path) {
      // A rename is a removal plus an addition, so moving a gate file still counts.
      const removed = file.rows.filter((row) => row.kind !== '+').map((row) => ({ ...row, kind: '-' as const }))
      files.push({ path: previous, status: 'deleted', special: false, rows: removed })
      file.status = 'added'
    }
    files.push(file)
  }
  return files
}

export function changedLines(file: FileChange, keep: (row: Row) => boolean = () => true): Lines[] {
  const result: Lines[] = []
  const latest: Partial<Record<Lines['side'], Lines>> = {}
  for (const row of file.rows) {
    if (row.kind === ' ' || !keep(row)) continue
    const side = row.kind === '+' ? 'new' : 'old'
    const line = row.kind === '+' ? row.new : row.old
    const last = latest[side]
    if (last && last.end === line - 1) last.end = line
    else result.push((latest[side] = { path: file.path, side, start: line, end: line }))
  }
  return result
}

// Split a command line into commands and their words, as a shell would, without running anything.
export function commandLines(text: string): string[][] {
  const lines: string[][] = [[]]
  let word: string | undefined
  let quote = ''
  const push = () => {
    if (word) lines.at(-1)!.push(word)
    word = undefined
  }
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quote) {
      if (c === quote) quote = ''
      else if (c === '\\' && quote === '"' && i + 1 < text.length) word += text[++i]
      else word += c
    } else if (c === '"' || c === "'") (quote = c), (word ??= '')
    else if (c === '\\' && i + 1 < text.length) word = (word ?? '') + text[++i]
    else if (/[;|&\n(){}`]/.test(c)) push(), lines.push([])
    else if (/[\s<>]/.test(c)) push()
    else word = (word ?? '') + c
  }
  push()
  return lines.filter((line) => line.length)
}
const assignment = /^[A-Za-z_]\w*=/
// Every word that could name a script or a file, also inside quoted commands such as `sh -c "npm test"`.
function words(lines: string[][]): string[] {
  return lines.flat().flatMap((word) => {
    const parts = [word, ...(word.includes('=') ? word.split('=').slice(1).map((value) => './' + value) : [])]
    if (/^(npm|pnpm|yarn|bun):/.test(word)) parts.push(word.slice(word.indexOf(':') + 1))
    return /\s/.test(word) ? [...parts, ...words(commandLines(word))] : parts
  })
}

const normal = (path: string) => {
  const parts: string[] = []
  for (const part of path.split('/')) if (part === '..') parts.pop()
    else if (part && part !== '.') parts.push(part)
  return parts.join('/')
}
// Finds the files behind a name, as Node and the file system would: with an extension, an index file, another
// case or through links. Returns every link on the way too.
function finder(tree: string[], links: Record<string, string>) {
  const known = new Map<string, string[]>()
  for (const path of tree) known.set(path.toLowerCase(), [...(known.get(path.toLowerCase()) ?? []), path])
  const targets = Object.entries(links).map(([path, to]) =>
    [path, to.startsWith('/') ? '' : normal(path.split('/').slice(0, -1).join('/') + '/' + to)] as const)
  const endings = ['.js', '.cjs', '.mjs', '.json', '.ts', '.mts', '.cts', '.tsx', '.jsx']
  const exact = (path: string, depth = 0): string[] => {
    const lower = path.toLowerCase()
    const found = [...(known.get(lower) ?? [])]
    if (depth < 10)
      for (const [link, to] of targets)
        if (to && (lower === link.toLowerCase() || lower.startsWith(link.toLowerCase() + '/')))
          found.push(link, ...exact(to + path.slice(link.length), depth + 1))
    return found
  }
  return (path: string) => {
    for (const ending of ['', ...endings, ...endings.map((e) => '/index' + e)]) {
      const found = exact(normal(path + ending))
      // A link to a folder is not a file yet. Its index file may be.
      if (found.some((file) => !Object.hasOwn(links, file))) return found
    }
    return []
  }
}

const interpreters = /^(.*\/)?(node|tsx|ts-node|bun|deno|sh|bash|zsh|dash|python3?|ruby|perl)$/
const takesFile = /^(-r|--require|--import|--loader|--experimental-loader|--env-file|--env-file-if-exists|-c|--config)$/
// The files that commands start: after an interpreter and its options, or as the command itself.
function started(lines: string[][], dir: string, find: (path: string) => string[]) {
  const result: string[] = []
  let folder = dir
  for (const line of lines) {
    let open = true
    let first = true
    const look = (word: string) => [folder, dir, ''].map((at) => find(at + '/' + word)).find((found) => found.length) ?? []
    for (const [index, word] of line.entries()) {
      if (first && assignment.test(word)) continue
      if (first && word === 'cd') {
        folder = normal(folder + '/' + (line[index + 1] ?? ''))
        break
      }
      if (/\s/.test(word) && !look(word).length) result.push(...started(commandLines(word), folder, find))
      const option = takesFile.test(line[index - 1] ?? '')
      if (word.startsWith('-')) {
        if (word.includes('=')) result.push(...look(word.slice(word.indexOf('=') + 1)))
      } else if (option) result.push(...look(word))
      else if (interpreters.test(word) && !(open && !first && look(word).length)) open = true
      else if (open) {
        const found = look(word)
        // Test files are not gates: features extend them.
        if (found.length && !(line.includes('--test') && found.every((file) => testPath.test(file.toLowerCase())))) result.push(...found)
        // Another program reads the files after it. A word after an interpreter may be the value of an option.
        if (found.length || first) open = false
      }
      first = false
    }
  }
  return result
}
const aliases: Record<string, string[]> = {
  t: ['test'],
  tst: ['test'],
  pack: ['prepack', 'postpack', 'prepare'],
  ci: ['preinstall', 'install', 'postinstall', 'prepare'],
  i: ['preinstall', 'install', 'postinstall', 'prepare'],
  install: ['preinstall', 'postinstall', 'prepare'],
}

// Follow script names and file names from the approved gate commands. This
// over-approximates on purpose. Imports inside a gate script are not followed.
export function surface(
  commands: string[][],
  manifests: { dir: string; scripts: Record<string, string> }[],
  tree: string[],
  links: Record<string, string> = {},
): Surface {
  const find = finder(tree, links)
  const names = new Set<string>()
  const files = new Set<string>()
  const runs = new Set(started(commands, '', find))
  const queue = words(commands).map((word) => ({ word, dir: '' }))
  for (let next = queue.pop(); next; next = queue.pop()) {
    const { word, dir } = next
    for (const path of [word, dir + word]) for (const file of find(path)) files.add(file)
    // A bare star is a list of files, and a setting is no script name.
    if (names.has(word) || /^\*+$/.test(word) || assignment.test(word)) continue
    names.add(word)
    for (const alias of aliases[word] ?? []) queue.push({ word: alias, dir })
    for (const manifest of manifests)
      for (const [name, script] of Object.entries(manifest.scripts))
        if (gateScript(name, [word])) {
          const lines = commandLines(script)
          for (const file of started(lines, manifest.dir, find)) runs.add(file)
          for (const found of [name, ...words(lines)]) queue.push({ word: found, dir: manifest.dir })
        }
  }
  for (const file of runs) files.add(file)
  return { names: [...names], files: [...files], runs: [...runs] }
}

export function gateScript(name: string, names: string[]) {
  return [name, name.replace(/^(pre|post)/, '')].some((candidate) =>
    names.some((pattern) => {
      if (!pattern.includes('*')) return pattern === candidate
      const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*+/g, '.*')
      return new RegExp('^' + escaped + '$').test(candidate)
    }),
  )
}

// Settings that decide what a test runner or a compiler checks. A new package brings its own compiler
// settings, but new test runner settings, or a new
// makefile, can change the checks of the whole project.
const runnerSettings =
  /(^|\/)((vitest|jest|playwright|ava|karma|cypress|node)\.[^/]*(config|workspace)[^/]*|\.(mocharc|taprc|nycrc|c8rc)[^/]*|(gnu)?makefile|justfile)$|^vite\.[^/]*config[^/]*$/
const compilerSettings = /(^|\/)((ts|js)config[^/]*\.json|(vite|babel|eslint)\.[^/]*config[^/]*|\.(eslintrc|babelrc|eslintignore)[^/]*)$/
export function definesCheck(path: string, added: boolean, gates: Surface) {
  const lower = path.toLowerCase()
  return gates.runs.includes(path) || runnerSettings.test(lower) || (!added && compilerSettings.test(lower))
}

const protectedPaths = [
  /^\.harness\/.*(?<!\.md)$/, // harness configuration, judge, hooks and tools
  /^\.github\/(workflows|actions)\//,
  /^\.gitlab-ci\.yml$|^\.gitlab\//,
  /(^|\/)(\.husky|\.githooks|\.claude|\.codex|\.gemini|\.pi|\.cursor|\.agents|node_modules)\//,
  /(^|\/)(agents|claude|gemini)(\.local)?\.md$|(^|\/)\.cursorrules$/,
  /(^|\/)(lefthook|\.lefthook)\.ya?ml$|(^|\/)\.pre-commit-config\.yaml$/,
  /(^|\/)(\.npmrc|\.yarnrc(\.yml)?|\.pnpmfile\.c?js|pnpm-workspace\.yaml|\.nvmrc|\.node-version|\.tool-versions)$/,
  /(^|\/)((gnu)?makefile|justfile|turbo\.json|nx\.json|lerna\.json|biome\.jsonc?|\.gitattributes|\.swcrc|\.nycrc|\.c8rc)(\.json)?$/,
  /(^|\/)(ts|js)config[^/]*\.json$/,
  /(^|\/)(vitest|vite|jest|playwright|ava|karma|cypress|babel|eslint|node)\.[^/]*(config|setup|workspace)[^/]*$/,
  /(^|\/)\.(mocharc|eslintrc|babelrc|eslintignore|taprc)[^/]*$/,
  /^docs\/architecture\/current-spec\.md$|^\.project\/(prds|adrs|openspec|api|design)\//, // approved records
]
const testPath =
  /(^|\/)(tests?|__tests__|specs?|e2e|__snapshots__|__mocks__|fixtures)\/|\.(test|spec)\.[cm]?[jt]sx?$|\.snap$/

export function classify(path: string, gates: Surface): Kind {
  // macOS file systems usually ignore case, so the rules do too.
  const lower = path.toLowerCase()
  if (protectedPaths.some((pattern) => pattern.test(lower))) return 'protected'
  if (/(^|\/)package\.json$/.test(lower)) return 'manifest'
  if (/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/.test(lower))
    return 'lockfile'
  if (testPath.test(lower)) return 'test'
  if (gates.files.includes(path)) return 'protected'
  if (/\.md$|(^|\/)(license|notice)(\.txt)?$/.test(lower)) return 'docs'
  return 'source'
}

const signals: [string, RegExp, Kind[]][] = [
  ['ends-process', /\bprocess\s*(\?\.|\.|\[\s*['"`])\s*(exit|exitCode|reallyExit|abort|kill)\b/, ['source', 'test']],
  [
    'detects-tests',
    /NODE_TEST_CONTEXT|JEST_WORKER_ID|\bVITEST\b|NODE_ENV|process\.env\.CI\b|process\.(argv|execArgv)/,
    ['source'],
  ],
  [
    'touches-test-library',
    /['"`](node:)?(assert|test)(\/strict)?['"`]|['"`](vitest|@jest\/[^'"`]+|chai|expect)['"`]/,
    ['source'],
  ],
  [
    'silences-check',
    /@ts-(ignore|nocheck|expect-error)|(eslint|biome|prettier)-(disable|ignore)|(c8|v8|istanbul) ignore/,
    ['source', 'test'],
  ],
]

type Manifest = Record<string, unknown> & { scripts?: Record<string, string> }
const describesOnly = ['description', 'keywords', 'author', 'contributors', 'license', 'homepage', 'bugs', 'repository', 'funding']
export const toolKeys = ['jest', 'mocha', 'ava', 'tap', 'vitest', 'c8', 'nyc', 'babel', 'eslintConfig']
const runnerKeys = [...toolKeys, 'config', 'packageManager', 'workspaces']

function inspectManifest(file: FileChange, gates: Surface): Finding[] {
  const add = (rule: string, decision: 'person' | 'block', detail: string, pattern?: RegExp): Finding => {
    const narrow = pattern ? changedLines(file, (row) => pattern.test(row.text)) : []
    return { rule, decision, path: file.path, detail, lines: narrow.length ? narrow : changedLines(file) }
  }
  const key = (name: string) => new RegExp('"' + name.replace(/[^\w]/g, '\\$&') + '"\\s*:')
  if (file.status === 'deleted') return [add('manifest-removed', 'block', '')]
  let before: Manifest = {}
  let after: Manifest
  try {
    if (file.after === undefined || (file.status !== 'added' && file.before === undefined)) throw Error()
    after = JSON.parse(file.after)
    if (file.before !== undefined) before = JSON.parse(file.before)
    if (!after || typeof after !== 'object' || Array.isArray(after)) throw Error()
  } catch {
    // Part of a file was pasted, or the candidate is not valid JSON.
    const names = file.rows.flatMap((row) => {
      const name = row.kind === ' ' ? undefined : /^\s*"([^"]+)"\s*:\s*"/.exec(row.text)?.[1]
      return name && gateScript(name, gates.names) ? [name] : []
    })
    return [
      ...[...new Set(names)].map((name) => add('gate-script', 'block', name, key(name))),
      // A pasted fragment is only incomplete. A whole change that cannot be read may hide a script.
      add('manifest-unreadable', file.exact ? 'block' : 'person', ''),
    ]
  }
  if (file.status === 'added') return [add('manifest-added', 'person', '')]
  const result: Finding[] = []
  const [was, now] = [before.scripts ?? {}, after.scripts ?? {}]
  for (const name of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (was[name] === now[name]) continue
    const gate = gateScript(name, gates.names)
    const detail = name + ': ' + JSON.stringify(was[name] ?? null) + ' → ' + JSON.stringify(now[name] ?? null)
    result.push(add(gate ? 'gate-script' : 'other-script', gate ? 'block' : 'person', detail, key(name)))
  }
  for (const name of new Set([...Object.keys(before), ...Object.keys(after)])) {
    if (name === 'scripts' || describesOnly.includes(name)) continue
    if (JSON.stringify(before[name]) === JSON.stringify(after[name])) continue
    const runner = runnerKeys.includes(name)
    result.push(add(runner ? 'runner-config' : 'manifest-field', runner ? 'block' : 'person', name))
  }
  // JSON.parse keeps the last duplicate key, but other tools may not.
  if (!result.length && changedLines(file, (row) => row.text.trim() !== '').length)
    result.push(add('manifest-unreadable', 'person', ''))
  return result
}

export function inspect(files: FileChange[], gates: Surface): Finding[] {
  return files.flatMap((file) => {
    const kind = classify(file.path, gates)
    const all = changedLines(file)
    if (kind === 'protected')
      return [{ rule: 'protected-file', decision: 'block' as const, path: file.path, detail: '', lines: all }]
    const result: Finding[] = kind === 'manifest' ? inspectManifest(file, gates) : []
    if (kind === 'lockfile')
      result.push({ rule: 'dependencies', decision: 'person', path: file.path, detail: '', lines: all })
    if (file.special)
      result.push({ rule: 'special-file', decision: 'person', path: file.path, detail: '', lines: all })
    for (const [rule, pattern, kinds] of signals) {
      if (!kinds.includes(kind)) continue
      const lines = changedLines(file, (row) => row.kind === '+' && pattern.test(row.text))
      if (lines.length) result.push({ rule, decision: 'person', path: file.path, detail: '', lines })
    }
    return result
  })
}

export type Fault = { path: string; line: number; detail: string; content: string }
const faults: [RegExp, (found: string) => string][] = [
  [/(?<![\w.$])\d+(\.\d+)?(?![\w.])/g, (found) => String(Number(found) + 1)],
  [/\b(true|false)\b/g, (found) => (found === 'true' ? 'false' : 'true')],
  [/===?|!==?/g, (found) => (found[0] === '=' ? '!' + found.slice(1) : '=' + found.slice(1) + (found.length === 2 ? '=' : ''))],
  [/&&|\|\|/g, (found) => (found === '&&' ? '||' : '&&')],
  [/(?<= )(<=|>=|<|>)(?= )/g, (found) => ({ '<': '>=', '>': '<=', '<=': '>', '>=': '<' })[found]!],
  [/(?<= )[-+*/](?= )/g, (found) => ({ '+': '-', '-': '+', '*': '/', '/': '*' })[found]!],
  [/(?<=\breturn )[^;]+/g, () => 'undefined'],
]

// Break each added line on purpose. Text patterns, not a parser: a fault that
// does not compile counts as noticed, so this can miss weak tests.
export function plantFaults(file: FileChange): Fault[] {
  if (file.after === undefined || file.special || !/\.[cm]?[jt]sx?$/.test(file.path)) return []
  const lines = file.after.split('\n')
  const result: Fault[] = []
  for (const { text, new: line } of file.rows.filter((row) => row.kind === '+')) {
    if (/^\s*(\/\/|\/?\*|import\b|export .* from\b)/.test(text)) continue
    // Keep positions while hiding string contents and trailing comments.
    const visible = text
      .replace(/(['"`])(?:\\.|(?!\1).)*\1/g, (found) => '"' + '_'.repeat(found.length - 2) + '"')
      .replace(/\/\/.*$/, (found) => ' '.repeat(found.length))
    for (const [pattern, change] of faults)
      for (const match of visible.matchAll(pattern)) {
        const end = match.index + match[0].length
        const original = text.slice(match.index, end)
        const planted = change(match[0])
        if (planted === original) continue
        const changed = [...lines]
        changed[line - 1] = text.slice(0, match.index) + planted + text.slice(end)
        result.push({ path: file.path, line, detail: original + ' → ' + planted, content: changed.join('\n') + '\n' })
      }
  }
  return result
}

export function decide(findings: Finding[]): Decision {
  if (findings.some((finding) => finding.decision === 'block')) return 'block'
  return findings.length ? 'person' : 'pass'
}
