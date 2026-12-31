import { git } from '../git.js'
import { plain } from '../roadmap/model.js'
import { product, testing, type Settings } from './tree.js'

export type Change = {
  id: string
  commit: string
  title: string
  body: string
  names: string[]
  moved: string[]
  dependsOn: string[]
  tests: string[]
  files: string[]
  lines: number
}
export type History = { features: Change[]; skipped: Record<string, number> }

// References that would lead a builder, or its model, straight to the original change.
export const anonymous = (text: string) =>
  plain(text)
    .replace(/^(?:co-authored-by|signed-off-by|reviewed-by|reported-by):.*$/gim, '')
    .replace(/https?:\/\/\S+/g, '')
    .replace(/\s*\((?:[\w.-]+\/[\w.-]+)?#\d+\)/g, '')
    .replace(/(?:[\w.-]+\/[\w.-]+)?#\d+\b/g, '')
    .replace(/\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()

const slug = (text: string, n: number) =>
  ('f' + String(n).padStart(3, '0') + '-' + text.toLowerCase().replace(/[^a-z0-9]+/g, '-')).slice(0, 56).replace(/-+$/, '')
const split = (text: string) => text.split('\0').filter(Boolean)

const declaration = /\b(?:function|class|interface|type|const|let|enum|def|struct|trait|func)\s+\*?\s*([A-Za-z_$][\w$]*)/

// One change per first-parent commit: a squashed or a merged pull request, or a direct commit.
export async function history(repo: string, start: string, end: string, s: Settings): Promise<History> {
  const commits = (await git(repo, 'rev-list', '--first-parent', '--reverse', start + '..' + end)).split('\n').filter(Boolean)
  const omit = (commit: string) => s.omit.some((prefix) => commit.startsWith(prefix))
  const unwanted = s.skip.map((source) => RegExp(source, 'i'))
  const messages = new Map<string, string>()
  for (const commit of commits) messages.set(commit, await git(repo, 'log', '-1', '--format=%B', commit))
  const undone = new Set<string>()
  for (const [commit, message] of messages)
    for (const [, sha] of message.matchAll(/This reverts commit ([0-9a-f]{40})/g))
      if (messages.has(sha)) undone.add(sha).add(commit)

  const skipped: Record<string, number> = {}
  const features: Change[] = []
  const byCommit = new Map<string, string>()
  const madeBy = new Map<string, string>()
  const ignored: string[] = []
  const declared = new Map<string, string>()
  const exported = new Map<string, string>()
  const exists = (name: string, file?: string) =>
    git(repo, 'grep', '-qwF', '-e', name, start, '--', ...(file ? [':(top,literal)' + file] : product(s))).then(() => true, () => false)
  const signature = RegExp(s.interface)
  for (const commit of commits) {
    const range = [commit + '^1', commit]
    const [title, ...rest] = messages.get(commit)!.split('\n')
    const files = split(await git(repo, 'diff', '--name-status', '-z', '-M', ...range, '--', ...product(s)))
    const tests = split(await git(repo, 'diff', '--name-only', '-z', '--no-renames', '--diff-filter=d', ...range, '--', ...testing(s)))
    const reason = omit(commit) ? 'left out by the settings'
      : undone.has(commit) ? 'reverted in the same period'
        : unwanted.some((r) => r.test(title)) ? 'matches a skip pattern'
          : files.length ? undefined : tests.length ? 'tests only' : 'documentation, build or configuration only'
    if (reason) {
      skipped[reason] = (skipped[reason] ?? 0) + 1
      if (files.length) ignored.push('--ignore-rev', commit)
      continue
    }
    const lines = (await git(repo, 'diff', '--numstat', '-M', ...range, '--', ...product(s))).split('\n')
      .reduce((sum, line) => sum + line.split('\t', 2).reduce((n, x) => n + (Number(x) || 0), 0), 0)
    const id = slug(anonymous(title), features.length + 1)
    const needs = new Set<string>()
    const moved: string[] = []
    const touched: string[] = []
    for (let i = 0; i < files.length; ) {
      const status = files[i++]
      const old = files[i++]
      const now = /^[RC]/.test(status) ? files[i++] : old
      touched.push(now)
      // Whoever created or moved a file within the period has to land first.
      if (status !== 'A' && madeBy.has(old)) needs.add(madeBy.get(old)!)
      if (/^[ARC]/.test(status)) madeBy.set(now, id)
      if (status === 'A') moved.push('Add ' + now)
      if (status === 'D') moved.push('Remove ' + old)
      if (/^R/.test(status)) moved.push('Move ' + old + ' to ' + now)
      if (/^[MRD]/.test(status)) {
        // So does the last change to a line that this one replaces or removes.
        const parts = [...(await git(repo, 'diff', '-U0', '-M', ...range, '--', ':(top,literal)' + old, ':(top,literal)' + now))
          .matchAll(/^@@ -(\d+)(?:,(\d+))? /gm)]
          .filter(([, , count]) => count !== '0')
          .flatMap(([, from, count = '1']) => ['-L', from + ',+' + count])
        if (!parts.length) continue
        const blame = await git(repo, 'blame', '--porcelain', '--first-parent', ...ignored, ...parts, start + '..' + commit + '^1', '--', old)
        for (const [, sha] of blame.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) if (byCommit.has(sha)) needs.add(byCommit.get(sha)!)
      }
    }
    const diff = (await git(repo, 'diff', '-U0', '--no-renames', ...range, '--', ...product(s))).split('\n')
    // It also needs whoever first declared a name that its new lines use.
    let file = ''
    const declares: [string, string, boolean][] = []
    for (const line of diff) {
      if (line.startsWith('+++ ')) file = line.slice(6)
      if (!/^\+(?!\+\+)/.test(line)) continue
      const code = line.slice(1).replace(/(?:^|\s)(?:\/\/|\/?\*).*$/, '')
      for (const [word] of code.matchAll(/[A-Za-z_$][\w$]*/g)) {
        const by = declared.get(file + '\0' + word) ?? exported.get(word)
        if (by) needs.add(by)
      }
      const [, name] = code.match(declaration) ?? []
      if (name) declares.push([file, name, /^\s*export\b/.test(code)])
    }
    for (const [where, name, open] of declares) {
      if (!(await exists(name, where))) declared.set(where + '\0' + name, declared.get(where + '\0' + name) ?? id)
      // Short names are often used for something else in another file.
      if (open && name.length >= 6 && !(await exists(name))) exported.set(name, exported.get(name) ?? id)
    }
    needs.delete(id)
    const before = new Set(diff.filter((l) => /^-(?!--)/.test(l)).map((l) => l.slice(1).trim()))
    const names = new Set(diff.filter((l) => /^\+(?!\+\+)/.test(l)).map((l) => l.slice(1).match(signature)?.[0].trim())
      .filter((l): l is string => !!l && !before.has(l)).map((l) => l.replace(/\s*\{?\s*$/, '').slice(0, 300)))
    // A merge commit says little. The commits it brings in say what it is about.
    const merged = await git(repo, 'log', '--reverse', '--format=%B', commit + '^1..' + commit + '^2').catch(() => '')
    features.push({
      id, commit, title: anonymous(title).split('\n')[0].slice(0, 200) || id, tests, moved, files: touched, lines,
      body: anonymous([rest.join('\n'), merged].join('\n\n')), names: [...names], dependsOn: [...needs],
    })
    byCommit.set(commit, id)
  }
  return { features: reduce(features), skipped }
}

// Drop a dependency that another one already implies.
function reduce(features: Change[]) {
  const all = new Map<string, Set<string>>()
  return features.map((f) => {
    const implied = new Set(f.dependsOn.flatMap((d) => [...all.get(d)!]))
    all.set(f.id, new Set([...f.dependsOn, ...implied]))
    return { ...f, dependsOn: f.dependsOn.filter((d) => !implied.has(d)) }
  })
}

export function chain(features: Pick<Change, 'id' | 'dependsOn'>[]) {
  const depth = new Map<string, number>()
  for (const f of features) depth.set(f.id, 1 + Math.max(0, ...f.dependsOn.map((d) => depth.get(d)!)))
  return Math.max(0, ...depth.values())
}

// Only what the change says about itself and the names it makes public. Lines that quote a
// hidden test stay out, and are counted.
export function draft(change: Change, hidden: string[]) {
  let withheld = 0
  const allowed = (line: string) => {
    const leak = hidden.some((secret) => line.includes(secret))
    if (leak) withheld++
    return !leak
  }
  const body = change.body.split('\n').filter(allowed).join('\n').trim()
  const names = change.names.filter(allowed)
  const list = (title: string, lines: string[]) => (lines.length ? ['## ' + title, '', ...lines.map((l) => '- `' + l + '`'), ''] : [])
  const text = [
    '# ' + change.title, '',
    draftMark, '',
    '## What is wanted', '', body || 'The original change has no description. Write one.', '',
    ...list('Public names', names),
    ...list('Files', change.moved),
  ].join('\n')
  return { text, withheld, empty: !body }
}
export const draftMark = '> DRAFT. A person completes this from the original change, without quoting its tests, and removes this line.'
