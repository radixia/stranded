import { resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { defaultGrace, measure, window, type Result } from './throughput.js'

const usage =
  'measure --repo PATH --before START..END --after START..END --people N [--people-after N]\n' +
  '        [--branch main] [--grace DAYS] [--json]\n' +
  'Dates are UTC. END is the first day after the window: 2026-03-02..2026-03-30 is 28 days.'

// Round down, so that a ratio just under the target never shows as the target.
const short = (value: number) => (Math.floor(value * 100 + 1e-6) / 100).toFixed(2)
const labels = {
  revert: 'reverts',
  dependency: 'dependency updates',
  release: 'releases',
  bot: 'other bot changes',
  sync: 'merges of main into itself',
  empty: 'without a file change',
}
function print({ branch, graceDays, before, after, ratio, target, meetsTarget, warnings, note }: Result) {
  const side = (name: string, s: Result['before']) => [
    name + ' ' + s.start + ' to ' + s.end + ' (' + s.days + ' days, ' + s.people + ' people)',
    '  ' + s.accepted + ' accepted changes, ' + short(s.perPersonWeek) + ' per person per week',
    '  Changed lines per change: median ' + (s.changedLines.median ?? 'none') + ', p90 ' + (s.changedLines.p90 ?? 'none'),
    '  Not counted: ' + [
      s.reverted + ' reverted later',
      ...Object.entries(labels).map(([kind, label]) => s.excluded[kind as keyof typeof labels] + ' ' + label),
    ].join(', '),
  ]
  const verdict =
    ratio === null
      ? 'No ratio: the before window has no accepted change.'
      : 'Ratio ' + short(ratio) + '. The target of ' + target + ' is ' + (meetsTarget ? 'met.' : 'not met.')
  return [
    'Branch ' + branch + '. Reverts are followed for ' + graceDays + ' days after each window.',
    ...side('Before', before),
    ...side('After', after),
    verdict,
    note,
    ...warnings.map((warning) => 'Warning: ' + warning),
  ].join('\n')
}

function amount(text: string | undefined, name: string) {
  const value = Number(text)
  if (!text?.trim() || !Number.isFinite(value)) throw Error('--' + name + ' needs a number\n' + usage)
  return value
}
async function main() {
  const text = { type: 'string' } as const
  const { values } = parseArgs({
    options: {
      ...{ repo: text, before: text, after: text, people: text, 'people-after': text, branch: text, grace: text },
      json: { type: 'boolean' },
      help: { type: 'boolean' },
    },
  })
  if (values.help) return console.log(usage)
  const { repo, before, after } = values
  if (!repo || !before || !after || !values.people)
    throw Error('--repo, --before, --after and --people are required. The number of people is never guessed.\n' + usage)
  const result = await measure({
    // npm --prefix changes the directory. INIT_CWD is where the user typed the command.
    repo: resolve(process.env.INIT_CWD || process.cwd(), repo),
    before: window(before, 'before'),
    after: window(after, 'after'),
    people: amount(values.people, 'people'),
    peopleAfter: values['people-after'] === undefined ? undefined : amount(values['people-after'], 'people-after'),
    branch: values.branch,
    grace: values.grace === undefined ? defaultGrace : amount(values.grace, 'grace'),
  })
  console.log(values.json ? JSON.stringify(result, null, 2) : print(result))
}
main().catch((error) => {
  console.error(error.message)
  process.exitCode = 1
})
