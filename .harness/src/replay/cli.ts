import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { gunzipSync, gzipSync } from 'node:zlib'
import { parse, stringify } from 'yaml'
import { git } from '../git.js'
import { readRoadmap } from '../roadmap/model.js'
import { chain, draft, draftMark, history } from './history.js'
import { rehearse } from './rehearse.js'
import { canary, fileOf, forged, type Results } from './results.js'
import { keygen, open, seal } from './seal.js'
import { collect, judge, settings as schema, type Sealed, type Settings } from './tree.js'

const usage = `npm --prefix .harness run replay -- COMMAND

  keygen NAME                         Write NAME.key, which stays with the scorer, and NAME.pub
  prepare --repo PATH --from DATE --to DATE --settings FILE --key NAME.pub --out DIR --sealed FILE
                                      Write the builders' repository and the sealed tests
  check DIR                           List specifications that are still drafts
  rehearse --repo PATH --from DATE --to DATE --settings FILE --public DIR --out DIR [--agents N] [--seconds N]
                                      Land the real changes with a scripted agent, to test the joining alone
  score --sealed FILE --key NAME.key --repo PATH --rev COMMIT [--log FILE]
                                      Print totals only`

const specs = 'docs/replay'
const passed = (r: Results, test: string) => r.get(test) === true
const canaries = (files: Sealed['files'], s: Settings) => (s.canary ? files.filter((f) => f.runs).map((f) => f.path) : [])

// The last main-branch commit up to each of the two moments.
const period = (repo: string, o: Record<string, string>) => Promise.all(['from', 'to'].map(async (name) => {
  const time = new Date(o[name])
  if (Number.isNaN(time.getTime())) throw Error('--' + name + ' needs a date')
  const commit = await git(repo, 'rev-list', '--first-parent', '-1', '--before=' + time.toISOString(), 'HEAD')
  if (!commit) throw Error('No commit before --' + name + '. A shallow clone may lack that part of the history')
  return commit
}))

async function prepare(o: Record<string, string>) {
  const at = (path: string) => resolve(process.env.INIT_CWD || '.', path)
  const [repo, out, target] = [at(o.repo), at(o.out), at(o.sealed)]
  if (existsSync(out) || existsSync(target)) throw Error('--out and --sealed must not exist yet')
  const inside = relative(out, target)
  if (!inside.startsWith('..')) throw Error('Keep the sealed file out of the builders\' folder')
  const s = schema.parse(parse(readFileSync(at(o.settings), 'utf8')))
  const [start, end] = await period(repo, o)
  const { features, skipped } = await history(repo, start, end, s)
  if (!features.length) throw Error('No features in this period')
  const log = (text: string) => console.error(text)
  log(features.length + ' features. Running the final tests ' + s.repeats + ' times on each end of the period')

  const files = await collect(repo, end, s)
  const runs = { start: [] as Results[], end: [] as Results[] }
  for (let i = 0; i < s.repeats; i++)
    for (const [name, rev] of [['end', end], ['start', start]] as const) {
      const { results, silent, stray } = await judge(repo, rev, { settings: s, files })
      if (!results.size) throw Error('No test of the ' + name + ' commit was reported' + (stray ? '. The report names ' + stray + ' instead of the test file' : ''))
      log(name + ' commit, run ' + (i + 1) + ': ' + [...results.values()].filter(Boolean).length + ' of ' + results.size +
        ' pass' + (silent ? ', ' + silent + ' files without a report' : ''))
      runs[name].push(results)
    }
  const broken = forged(runs.end[0], canaries(files, s))
  if (broken.size) throw Error('The ' + canary + ' test does not fail in ' + [...broken].slice(0, 5).join(', '))

  const covered = new Set(features.flatMap((f) => f.tests))
  const excluded: Record<string, number> = {}
  const [hidden, regression]: [string[], string[]] = [[], []]
  for (const test of new Set(runs.end.flatMap((r) => [...r.keys()]))) {
    if (test.endsWith(canary)) continue
    const late = runs.end.map((r) => passed(r, test))
    const early = runs.start.map((r) => passed(r, test))
    const reason = !late.some(Boolean) ? 'fails or is skipped at the end commit'
      : late.includes(false) || (early.includes(false) && early.includes(true)) ? 'flaky'
        : !early[0] && !covered.has(fileOf(test)) ? 'no feature touches its file' : undefined
    if (reason) excluded[reason] = (excluded[reason] ?? 0) + 1
    else (early[0] ? regression : hidden).push(test)
  }
  if (!hidden.length) throw Error('No test separates the start commit from the end commit')

  // Builders must not find a line of a hidden test in a specification. Lines of the start commit they have anyway.
  const lines = (from: Sealed['files']) =>
    from.flatMap((f) => Buffer.from(f.content, 'base64').toString('utf8').split('\n').map((l) => l.trim()))
  const known = new Set(lines(await collect(repo, start, s)))
  const secrets = [...new Set(lines(files))].filter((line) => line.length >= 20 && !known.has(line))
  mkdirSync(out)
  const drafts = { features: features.length, withoutDescription: 0, withheldLines: 0, longestChain: chain(features),
    // Often the merge of a long-lived branch. Split these by hand or leave them out with `omit`.
    over1000Lines: features.filter((f) => f.lines > 1000).map((f) => f.id + ': ' + f.lines) }
  try {
    const tree = join(out, 'tree.tar')
    await git(repo, 'archive', '--format=tar', '--output=' + tree, start)
    await unpack(out, tree)
    mkdirSync(join(out, specs, 'specs'), { recursive: true })
    for (const f of features) {
      const { text, withheld, empty } = draft(f, secrets)
      drafts.withheldLines += withheld
      drafts.withoutDescription += Number(empty)
      writeFileSync(join(out, specs, 'specs', f.id + '.md'), text)
    }
    const roadmap = stringify({
      name: 'Replay',
      features: features.map((f) => ({
        id: f.id, title: f.title, spec: specs + '/specs/' + f.id + '.md', ...(f.dependsOn.length ? { dependsOn: f.dependsOn } : {}),
      })),
    })
    readRoadmap(roadmap)
    writeFileSync(join(out, specs, 'roadmap.yaml'), roadmap)
    const date = await git(repo, 'log', '-1', '--format=%cI', start)
    await git(out, 'init', '--quiet', '--initial-branch=main')
    await git(out, 'add', '--all', '--force')
    await git(out, '-c', 'user.name=Replay', '-c', 'user.email=replay@localhost', '-c', 'commit.gpgsign=false',
      'commit', '--quiet', '--date=' + date, '-m', 'Start of the replay')
    const content: Sealed = { start, end, settings: s, files, hidden, regression }
    writeFileSync(target, seal(gzipSync(JSON.stringify(content)), at(o.key)), { flag: 'wx' })
  } catch (error) {
    rmSync(out, { recursive: true, force: true })
    throw error
  }
  console.log(JSON.stringify({ ...drafts, skipped, hiddenTests: hidden.length, regressionTests: regression.length, excludedTests: excluded }, null, 2))
}
async function unpack(cwd: string, tar: string) {
  const { run, environment } = await import('../process.js')
  await run({ argv: ['tar', '-xf', tar, '-C', cwd], cwd, env: environment() })
  rmSync(tar)
}

async function check(folder: string) {
  const open = (await git(resolve(process.env.INIT_CWD || '.', folder), 'grep', '-lF', draftMark, '--', specs).catch(() => ''))
    .split('\n').filter(Boolean)
  for (const file of open) console.log(file)
  console.log(open.length + ' drafts left')
  if (open.length) process.exitCode = 1
}

const share = (part: number, total: number) => ({ passed: part, total, percent: total ? Math.floor((part / total) * 1000) / 10 : 100 })
export async function score(sealedFile: string, key: string, repo: string, rev: string) {
  const sealed = JSON.parse(gunzipSync(open(readFileSync(sealedFile), key)).toString('utf8')) as Sealed
  const commit = await git(repo, 'rev-parse', '--verify', '--end-of-options', rev + '^{commit}')
  const { results, silent } = await judge(repo, commit, sealed, [key])
  const bad = forged(results, canaries(sealed.files, sealed.settings))
  const count = (tests: string[]) => share(tests.filter((t) => passed(results, t) && !bad.has(fileOf(t))).length, tests.length)
  // Repeated scoring lets a builder search for a passing result, so every attempt is on record.
  const ledger = sealedFile + '.log'
  appendFileSync(ledger, new Date().toISOString() + ' ' + commit + '\n')
  const attempts = readFileSync(ledger, 'utf8').trim().split('\n').length
  return { commit, hidden: count(sealed.hidden), regression: count(sealed.regression), filesWithoutReport: silent, tamperedFiles: bad.size, attempts }
}

async function main() {
  const [name, ...rest] = process.argv.slice(2)
  const names = ['repo', 'from', 'to', 'settings', 'key', 'out', 'sealed', 'rev', 'log', 'public', 'agents', 'seconds']
  const { values, positionals } = parseArgs({
    args: rest, allowPositionals: true, options: Object.fromEntries(names.map((n) => [n, { type: 'string' as const }])),
  })
  const o = values as Record<string, string>
  const need = (...wanted: string[]) => {
    const missing = wanted.filter((n) => !o[n])
    if (missing.length) throw Error('Missing --' + missing.join(', --') + '\n\n' + usage)
  }
  const at = (path: string) => resolve(process.env.INIT_CWD || '.', path)
  if (name === 'keygen' && positionals.length === 1) return keygen(at(positionals[0]))
  if (name === 'check' && positionals.length === 1) return check(positionals[0])
  if (name === 'prepare') {
    need('repo', 'from', 'to', 'settings', 'key', 'out', 'sealed')
    return prepare(o)
  }
  if (name === 'rehearse') {
    need('repo', 'from', 'to', 'settings', 'public', 'out')
    const s = schema.parse(parse(readFileSync(at(o.settings), 'utf8')))
    const [start, end] = await period(at(o.repo), o)
    const { features } = await history(at(o.repo), start, end, s)
    const result = await rehearse(at(o.repo), at(o.public), at(o.out), features, s, Number(o.agents ?? 200), Number(o.seconds ?? 0))
    return console.log(JSON.stringify(result, null, 2))
  }
  if (name === 'score') {
    need('sealed', 'key', 'repo', 'rev')
    try {
      return console.log(JSON.stringify(await score(at(o.sealed), at(o.key), at(o.repo), o.rev), null, 2))
    } catch (error) {
      // The reason can quote a hidden test, so it only goes to the file the scorer asked for.
      if (o.log) appendFileSync(at(o.log), String((error as Error).stack) + '\n', { mode: 0o600 })
      throw Error('Scoring failed. ' + (o.log ? 'The reason is in the log file.' : 'Use --log FILE to record the reason.'))
    }
  }
  throw Error(usage)
}
if (process.argv[1] === import.meta.filename)
  main().catch((error: Error) => {
    console.error(error.message)
    process.exitCode = 1
  })
