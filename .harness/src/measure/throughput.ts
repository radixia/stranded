import { git } from '../git.js'

const day = 86_400_000
export const target = 3
export const defaultGrace = 14

// Both dates are midnight UTC. The end date itself is not part of the window.
export type Window = { start: number; end: number }
const iso = (time: number) => new Date(time).toISOString().slice(0, 10)
export function window(text: string, label: string): Window {
  const [start, end, extra] = text.split('..').map((date) => {
    const time = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(date + 'T00:00:00Z') : NaN
    // Some engines roll 30 February over to March.
    return Number.isFinite(time) && iso(time) === date ? time : NaN
  })
  if (extra !== undefined || !Number.isFinite(start) || !Number.isFinite(end))
    throw Error('--' + label + ' needs START..END as two dates, such as 2026-03-02..2026-03-30. Got: ' + text)
  if (end <= start) throw Error('--' + label + ' ends before it has a full day: ' + text)
  return { start, end }
}

type Commit = {
  sha: string
  parents: string[]
  time: number
  authored: number
  name: string
  email: string
  committer: string
  subject: string
  body: string
}
const page = 500
// Newest first. Reads in pages, because one Git call may return 8 MB at most, and stops at the first
// page that lies wholly before `since`. `complete` says whether the walk reached the oldest commit.
async function log(repo: string, since: number, ...range: string[]) {
  const commits: Commit[] = []
  for (;;) {
    const format = '--format=' + ['%H', '%P', '%ct', '%at', '%an', '%ae', '%ce', '%s', '%b'].join('%x00')
    const limits = ['--max-count=' + page, '--skip=' + commits.length]
    const output = await git(repo, 'log', '-z', '--no-show-signature', '--no-color', format, ...limits, ...range, '--')
    const fields = output.split('\0')
    const found: Commit[] = []
    for (let i = 0; i + 8 < fields.length; i += 9) {
      const [sha, parents, time, authored, name, email, committer, subject, body] = fields.slice(i, i + 9)
      found.push({
        ...{ sha, name, email, committer, subject, body },
        parents: parents ? parents.split(' ') : [],
        time: Number(time) * 1000,
        authored: Number(authored) * 1000,
      })
    }
    commits.push(...found)
    if (found.length < page) return { commits, complete: true }
    if (found.every((commit) => commit.time < since)) return { commits, complete: false }
  }
}

export const kinds = ['change', 'revert', 'dependency', 'release', 'bot', 'sync', 'empty'] as const
type Kind = (typeof kinds)[number]
type Change = {
  commits: Commit[]
  time: number
  title: string
  pr?: string
  kind: Kind
  plain: boolean
  undoes: string[]
  restores: string[]
  unmatched: boolean
}

const number = ' ?\\(#\\d+\\)$'
const scope = '(?:\\w+(?:\\([^)]*\\))?!?: *)?'
const bot = /\[bot\]|^(?:dependabot|renovate|github-actions|greenkeeper|snyk)(?:[-_ ]?bot)?$/i
const updater = /dependabot|renovate|greenkeeper|snyk/i
const revert = /^(?:\w+(?:\([^)]*\))?!?: *)?(?:revert:|revert(?= *(?:"|PR\b|#\d|[0-9a-f]{7,40}\b)))/i
const reapply = /^reapply "/i
const dependency = [
  /^\w+\(deps[^)]*\)!?:/i,
  RegExp('^' + scope + '(?:bump|update|upgrade) (?:dependency \\S+|\\S+/\\S+|\\S+ (?:from \\S+ )?to v?\\d+\\.\\d)', 'i'),
]
const release = [
  /^(?:\S+@|v)?\d+\.\d+\.\d+\S*$/i,
  /^(?:chore|build|ci)(?:\([^)]*\))?!?: *(?:release|publish)(?:$|.*\d+\.\d+)/i,
  /^(?:release|publish)(?: version)?:? +(?:\S+@|v)?\d+\.\d+/i,
  RegExp('^' + scope + '(?:version packages$|bump version\\b)', 'i'),
]
function classify(title: string, commit?: Commit): Kind {
  const text = title.replace(RegExp(number), '').trim()
  if (revert.test(title) || reapply.test(title) || commit?.body.startsWith('This reverts commit ')) return 'revert'
  const automatic = !!commit && [commit.name, commit.email].some((who) => bot.test(who))
  if (dependency.some((rule) => rule.test(text)) || (automatic && updater.test(commit.name + commit.email)))
    return 'dependency'
  if (release.some((rule) => rule.test(text))) return 'release'
  return automatic ? 'bot' : 'change'
}

const pullRequest = (subject: string) => subject.match(/\(#(\d+)\)$|^Merge pull request #(\d+)\b/)?.slice(1).find(Boolean)
const quoted = (branch: string) => branch.replace(/[^\w]/g, '\\$&')
// Main merged into something else that then became main: `git pull`, or Stranded's own
// "Merge main into the roadmap". The earlier main is the second parent there.
const synced = (branch: string, { parents, subject }: Commit) =>
  parents.length === 2 &&
  RegExp('^Merge (?:remote-tracking )?(?:branch )?\'?(?:origin/)?' + quoted(branch) + "'?(?: |$)").test(subject)

// GitHub's rebase merge puts every commit of a pull request on main and leaves no link between them.
// It rewrites them in one go, so they share a committer, land within seconds of each other, and carry
// an author date from before that.
const together = (a: Commit, b: Commit) =>
  a.committer === b.committer &&
  Math.abs(a.time - b.time) <= 10_000 &&
  [a, b].every((c) => c.parents.length === 1 && c.authored !== c.time && !pullRequest(c.subject))

async function mainline(repo: string, branch: string, since: number) {
  const changes: Change[] = []
  const seen = new Set<string>()
  const walk = async (...range: string[]) => {
    const { commits, complete } = await log(repo, since, '--first-parent', ...range)
    let group: Commit[] = []
    for (const commit of commits.reverse()) {
      if (seen.has(commit.sha)) continue
      seen.add(commit.sha)
      const sync = synced(branch, commit)
      if (sync && commit.time >= since) await walk(commit.parents[1], '^' + commit.parents[0])
      if (group.length && together(group[group.length - 1], commit)) {
        group.push(commit)
        const change = changes[changes.length - 1]
        Object.assign(change, { time: commit.time, plain: false })
        continue
      }
      group = [commit]
      const merge = commit.parents.length > 1
      const pr = pullRequest(commit.subject)
      changes.push({
        ...{ commits: group, time: commit.time, pr, plain: !merge && !pr },
        // GitHub and GitLab put the pull request's title in the first line of a merge commit's body.
        title: (merge && commit.body.split('\n')[0].trim()) || commit.subject,
        kind: sync ? 'sync' : 'change',
        ...{ undoes: [], restores: [], unmatched: false },
      })
    }
    return { oldest: commits[0], complete }
  }
  const { oldest, complete } = await walk(branch)
  return { changes: changes.sort((a, b) => a.time - b.time), oldest, complete }
}

// What a change is, and which earlier changes it takes back.
async function describe(repo: string, change: Change, all: Change[]) {
  const [first] = change.commits
  const merge = first.parents.length > 1
  const inner = merge
    ? (await log(repo, 0, '--no-merges', first.sha, '^' + first.parents[0])).commits
    : change.commits
  if (change.kind !== 'sync') {
    const own = merge ? classify(change.title) : 'change'
    const parts = inner.map((commit) => classify(commit.subject, commit))
    change.kind = own !== 'change' ? own : parts.includes('change') || !parts.length ? 'change' : parts[0]
  }
  const earlier = all.filter((other) => other !== change && other.time <= change.time)
  const shas = (list: Change[]) => list.flatMap((other) => other.commits.map((commit) => commit.sha))
  const known = shas(earlier)
  const latest = (rule: (other: Change) => boolean) => shas(earlier.filter(rule).slice(-1))
  for (const { body } of merge ? [first, ...inner] : inner) {
    // Only at the start of a line and only for commits on main. A squash message often lists reverts
    // that happened inside its own branch.
    for (const [, sha] of body.matchAll(/^This reverts commit ([0-9a-f]{7,40})\b/gm))
      change.undoes.push(...known.filter((full) => full.startsWith(sha)))
    for (const [, pr] of body.matchAll(/^Reverts (?:[\w.-]+\/[\w.-]+)?#(\d+)\b/gm))
      change.undoes.push(...latest((other) => other.pr === pr))
  }
  if (change.undoes.length || change.commits.length > 1) return
  const back = reapply.test(change.title)
  if (!back && !revert.test(change.title)) return
  const named = change.title
    .replace(RegExp(number), '')
    .replace(back ? reapply : revert, '')
    .replace(/^[\s"]+/, '')
    .replace(/"\s*$/, '')
    .trim()
  const pr = named.match(/\(#(\d+)\)$|^(?:PR )?#(\d+)$/i)?.slice(1).find(Boolean)
  const bare = (title: string) => title.replace(RegExp(number), '').trim()
  let found = pr ? latest((other) => other.pr === pr) : known.filter((sha) => /^[0-9a-f]{7,40}$/.test(named) && sha.startsWith(named))
  if (!found.length) found = latest((other) => bare(other.title) === bare(named))
  change[back ? 'restores' : 'undoes'].push(...found)
  change.unmatched = !found.length
}

// Commits whose effect is gone at a moment in time. Reverting a revert brings the first change back.
function undone(changes: Change[], until: number) {
  const gone = new Set<string>()
  const apply = ({ undoes, restores }: Change, on: boolean) => {
    for (const [list, take] of [[undoes, on], [restores, !on]] as const)
      for (const sha of list) {
        if (take) gone.add(sha)
        else gone.delete(sha)
        const owner = changes.find((change) => change.commits.some((commit) => commit.sha === sha))
        if (owner && (owner.undoes.length || owner.restores.length)) apply(owner, !take)
      }
  }
  for (const change of changes) if (change.time < until) apply(change, true)
  return gone
}

async function lines(repo: string, { commits }: Change) {
  const last = commits[commits.length - 1].sha
  const range = commits[0].parents.length ? [commits[0].parents[0], last] : ['--root', '--no-commit-id', last]
  const flags = ['-r', '-M', '--numstat', '--no-ext-diff', '--no-textconv', '--no-color']
  const files = (await git(repo, 'diff-tree', ...flags, ...range, '--')).split('\n').filter(Boolean)
  // Git prints "-" for a binary file.
  const count = (text: string) => Number(text) || 0
  return { files: files.length, lines: files.reduce((sum, file) => sum + file.split('\t').slice(0, 2).map(count).reduce((a, b) => a + b), 0) }
}

const sorted = (values: number[]) => [...values].sort((a, b) => a - b)
function size(values: number[]) {
  if (!values.length) return { median: null, p90: null }
  const list = sorted(values)
  const middle = list.length / 2
  return {
    median: (list[Math.ceil(middle) - 1] + list[Math.floor(middle)]) / 2,
    p90: list[Math.ceil(list.length * 0.9) - 1],
  }
}

export type Options = {
  repo: string
  before: Window
  after: Window
  people: number
  peopleAfter?: number
  branch?: string
  grace?: number
  now?: number
}
export async function measure(options: Options) {
  const { repo, before, after, people, peopleAfter = people, branch = 'main', grace = defaultGrace } = options
  const now = options.now ?? Date.now()
  for (const count of [people, peopleAfter])
    if (!Number.isFinite(count) || count <= 0) throw Error('The number of people must be above zero')
  if (!Number.isInteger(grace) || grace < 0) throw Error('--grace needs a whole number of days')
  if (after.end > now || before.end > now)
    throw Error('A window ends in the future. The latest possible end is ' + iso(now) + '.')
  if (after.start < before.end)
    throw Error(before.start < after.end ? 'The windows overlap.' : 'The before window comes after the after window.')
  const ref = 'refs/heads/' + branch
  await git(repo, 'rev-parse', '--verify', '--quiet', ref + '^{commit}').catch(() => {
    throw Error('No local branch ' + branch + ' in ' + repo + '. Name one with --branch.')
  })
  const { changes, oldest, complete } = await mainline(repo, branch, before.start)
  const warnings: string[] = []
  if (complete) {
    // Git hides the parents of the commit where a shallow clone stops. The raw commit still has them.
    const header = (await git(repo, 'cat-file', 'commit', oldest.sha)).split('\n\n')[0]
    const cut = !oldest.parents.length && /^parent /m.test(header)
    if (cut && before.start <= oldest.time)
      throw Error(
        'This clone is shallow. Its history stops at ' + iso(oldest.time) + ', so a window from ' + iso(before.start) +
          ' would be counted too low. Run git fetch --unshallow, or use later windows.',
      )
    if (!cut && before.start < oldest.time)
      warnings.push('The project started on ' + iso(oldest.time) + ', inside or after the before window. That lowers its rate.')
  }
  // Give both windows the same time for a revert to arrive, or the newer one would look better.
  const patience = Math.min(grace, Math.floor((now - after.end) / day))
  if (patience < grace)
    warnings.push(
      'Reverts are followed for ' + patience + ' days after each window instead of ' + grace +
        ', because no more time has passed. Later reverts can still lower the result.',
    )
  const horizon = after.end + patience * day
  for (const change of changes) if (change.time >= before.start && change.time < horizon) await describe(repo, change, changes)

  const count = async ({ start, end }: Window, headcount: number) => {
    const until = end + patience * day
    const gone = undone(changes, until)
    const landed = changes.filter((change) => change.time >= start && change.time < end)
    const accepted: { change: Change; lines: number }[] = []
    const excluded = Object.fromEntries(kinds.slice(1).map((kind) => [kind, 0])) as Record<Exclude<Kind, 'change'>, number>
    let reverted = 0
    for (const change of landed) {
      if (change.kind !== 'change') excluded[change.kind]++
      else if (change.commits.every((commit) => gone.has(commit.sha))) reverted++
      else {
        const diff = await lines(repo, change)
        if (diff.files) accepted.push({ change, lines: diff.lines })
        else excluded.empty++
      }
    }
    const days = (end - start) / day
    return {
      ...{ start: iso(start), end: iso(end), days, people: headcount, accepted: accepted.length },
      perPersonWeek: accepted.length / (days / 7) / headcount,
      ...{ reverted, excluded, changedLines: size(accepted.map((entry) => entry.lines)) },
      plainCommits: accepted.filter((entry) => entry.change.plain).length,
      unmatchedReverts: changes.filter((change) => change.unmatched && change.time >= start && change.time < until).length,
    }
  }
  const was = await count(before, people)
  const is = await count(after, peopleAfter)
  const ratio = was.accepted ? is.perPersonWeek / was.perPersonWeek : null

  for (const [label, side] of [['before', was], ['after', is]] as const) {
    if (side.days !== 28) warnings.push('The ' + label + ' window is ' + side.days + ' days. The target compares 28 with 28.')
    if (side.accepted < 10)
      warnings.push('Only ' + side.accepted + ' accepted changes in the ' + label + ' window. A few more or less would move the ratio a lot.')
    if (side.excluded.bot > 0.2 * (side.accepted + side.excluded.bot))
      warnings.push(
        side.excluded.bot + ' changes by bot accounts are left out of the ' + label +
          ' window. If coding agents commit under a bot account, their work is missing from the rate.',
      )
    if (side.plainCommits > 0.2 * side.accepted)
      warnings.push(
        side.plainCommits + ' of ' + side.accepted + ' accepted changes in the ' + label +
          ' window are single commits without a pull request number. If one piece of work was pushed as several commits, it counts several times.',
      )
    if (side.unmatchedReverts)
      warnings.push(
        side.unmatchedReverts + ' reverts in or soon after the ' + label +
          ' window name no change that could be found. Check them by hand.',
      )
  }
  const [large, small] = [was.changedLines.median, is.changedLines.median]
  if (large !== null && small !== null && small <= large * 0.67)
    warnings.push(
      'The median change shrank from ' + large + ' to ' + small +
        ' lines. Splitting work into smaller pieces raises the count without delivering more.',
    )
  const remote = 'refs/remotes/origin/' + branch
  const behind = await git(repo, 'rev-list', '--count', remote, '^' + ref).catch(() => '0')
  if (behind !== '0')
    warnings.push('Local ' + branch + ' lacks ' + behind + ' commits that origin/' + branch + ' has. They are not counted.')
  const newest = Number(await git(repo, 'log', '-1', '--no-show-signature', '--format=%ct', ref, '--')) * 1000
  if (newest < after.end)
    warnings.push('The newest commit is from ' + iso(newest) + '. If this clone is out of date, the after window is counted too low.')
  return {
    ...{ branch, graceDays: patience, before: was, after: is, ratio, target },
    // The rates are fractions, so an exact 3 can come out just below it.
    meetsTarget: ratio === null ? null : ratio >= target - 1e-9,
    warnings,
    note: 'This compares two periods. It does not show what caused a difference: the team, the work and the season also change.',
  }
}
export type Result = Awaited<ReturnType<typeof measure>>
