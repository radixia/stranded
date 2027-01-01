import type { Result } from './setup.js'

const time = (ms: number) => (ms < 60_000 ? (ms / 1000).toFixed(1) + ' s' : (ms / 60_000).toFixed(1) + ' min')
const amount = (n: number | null) => (n === null ? 'unknown' : n.toLocaleString('en-US'))
const usd = (n: number) => '$' + n.toFixed(4)
const line = (text: string) => text.split('\n')[0].slice(0, 300)
const cell = (text: string) => text.replace(/\s+/g, ' ').replaceAll('|', '\\|')

const spent = ({ cost: c, tokens: t }: Result) =>
  c.usd === null ? 'unknown (' + c.callsOfUnknownCost + ' calls without usage or price; with the guess per call: ' + usd(c.estimateUsd) + ' estimated)'
    : usd(c.usd) + (!t.input && !t.output && !c.usd ? '' : c.source === 'computed' ? ' computed from tokens' : ' reported by the runner')
const input = ({ tokens: t }: Result, of: 'input' | 'cached' | 'output') =>
  amount(t[of]) + (t[of] !== null && t.callsWithoutTokens ? ' (' + t.callsWithoutTokens + ' calls unknown)' : '')

// Numbers of runs under different conditions must not be compared without saying so.
const same = ['start', 'harness', 'cli', 'cliVersion', 'model', 'effort', 'machine', 'system', 'node', 'price', 'budgetUsd', 'limitMinutes'] as const
export function report(results: Result[]) {
  const runs = { stranded: 0, single: 0 }
  for (const r of results) runs[r.mode]++
  const warnings = same.flatMap((key) => (new Set(results.map((r) => JSON.stringify(r.conditions[key]))).size > 1 ? ['The runs differ in ' + key + '.'] : []))
  for (const mode of ['stranded', 'single'] as const)
    if (!runs[mode]) warnings.push('There is no ' + mode + ' run to compare with.')
    else if (runs[mode] === 1) warnings.push('Only one ' + mode + ' run. Models vary from run to run, so a small difference means nothing.')
  if (results.some((r) => r.outcome === 'running')) warnings.push('A run still goes on or was killed. Its numbers are not complete.')
  if (results.some((r) => r.cost.usd === null)) warnings.push('The cost of at least one run is unknown, so the costs cannot be compared.')
  return { format: 'stranded-benchmark-report-1' as const, date: new Date().toISOString(), runs, warnings, results }
}

export function markdown({ runs, warnings, results, date }: ReturnType<typeof report>) {
  const ids = [...new Set(results.flatMap((r) => (r.hidden && 'features' in r.hidden ? Object.keys(r.hidden.features) : [])))]
  const rows: [string, (r: Result) => string][] = [
    ['Outcome', (r) => r.outcome],
    ['Wall-clock', (r) => time(r.wallMs)],
    ['Summed agent time', (r) => time(r.agentMs)],
    ['Model calls', (r) => String(r.modelCalls)],
    ['Tokens: input', (r) => input(r, 'input')],
    ['Tokens: cached', (r) => input(r, 'cached')],
    ['Tokens: output', (r) => input(r, 'output')],
    ['Cost', spent],
    ['Features landed', (r) => (r.features.landed === null ? 'one delivery' : r.features.landed + '/' + r.features.total)],
    ['npm test', (r) => (r.npmTest ? (r.npmTest.passed ? 'passes' : 'fails') : 'not run')],
    ['Hidden score', (r) => (!r.hidden ? 'not run' : 'error' in r.hidden ? 'no score' : r.hidden.passed + '/' + r.hidden.total)],
    ...ids.map((id): [string, (r: Result) => string] => ['Hidden: ' + id, (r) => {
      const part = r.hidden && 'features' in r.hidden ? r.hidden.features[id] : undefined
      return part ? part.passed + '/' + part.total : '–'
    }]),
    ['Agents at once', (r) => String(r.conditions.agents)],
    ['Model', (r) => r.conditions.model + ' with ' + (r.conditions.cliVersion ?? r.conditions.cli) + (r.conditions.effortSent ? ', effort ' + r.conditions.effort : '')],
    ['Machine', (r) => r.conditions.machine + ', ' + r.conditions.system],
    ['Date', (r) => r.conditions.date],
  ]
  const seen = { stranded: 0, single: 0 }
  const names = results.map((r) => r.mode + ' ' + ++seen[r.mode])
  const table = [['', ...names], names.map(() => '---').concat('---'), ...rows.map(([name, of]) => [name, ...results.map(of)])]
  const problems = results.flatMap((r, i) => [r.detail && r.outcome !== 'complete' && r.detail, r.npmTest?.detail, r.hidden && 'error' in r.hidden && r.hidden.error].flatMap((text) => (text ? ['- ' + names[i] + ': ' + line(text)] : [])))
  return [
    '# Benchmark: Stranded and one single agent', '',
    'Runs: ' + runs.stranded + ' stranded, ' + runs.single + ' single. Report of ' + date + '.', '',
    ...table.map((row) => '| ' + row.map(cell).join(' | ') + ' |'), '',
    ...[...new Set(results.flatMap((r) => r.notes))].map((text) => '- ' + text),
    ...warnings.map((text) => '- Warning: ' + text), ...problems, '',
  ].join('\n')
}
