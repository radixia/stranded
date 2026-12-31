import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { checkSpec, dir } from '../config.js'
import { single, stranded } from './arms.js'
import { markdown, report } from './report.js'
import { approval, readResult, resultFile, type Options } from './setup.js'

const usage = `npm --prefix .harness run benchmark -- COMMAND

  stranded --input DIR --out DIR --model NAME [options]   Build the features with the roadmap engine
  single   --input DIR --out DIR --model NAME [options]   Build them with one agent
  report   --out DIR RUN...                               Write report.json and report.md from the --out folders of runs

  --cli codex             Command line agent, always headless
  --provider NAME         Only for pi
  --effort LEVEL          Used only if the runner passes it on to this agent. The result says so
  --price-input N, --price-output N
                          USD per million tokens. Without them, a runner that reports only tokens has no known cost
  --call-cost 1           Guess in USD for one call. It only limits spending while the real cost is unknown
  --budget 20             Spending limit in USD
  --minutes 120           Wall-clock limit
  --hide PATH             One more folder that no agent may read. Can be repeated
  --agents 4              stranded: agents at once
  --separate-testers      stranded: other agents write tests too, run with node --test
  --follow-ups 3          single: more calls while npm test fails`

const at = (path: string) => resolve(process.env.INIT_CWD || '.', path)
const text = { type: 'string' } as const
async function main() {
  const [name, ...args] = process.argv.slice(2)
  if (!name || args.includes('--help') || name === '--help') return console.log(usage)
  const { values: o, positionals } = parseArgs({ args, allowPositionals: name === 'report', options: {
    input: text, out: text, model: text, cli: text, provider: text, effort: text, 'price-input': text, 'price-output': text, 'call-cost': text,
    budget: text, minutes: text, agents: text, 'follow-ups': text, hide: { type: 'string', multiple: true }, 'separate-testers': { type: 'boolean' },
  } })
  const need = (key: 'input' | 'out' | 'model') => {
    if (!o[key]) throw Error('Missing --' + key + '\n\n' + usage)
    return o[key]
  }
  if (name === 'report') {
    if (!positionals.length) throw Error('Name the --out folder of at least one run\n\n' + usage)
    const made = report(positionals.map((path) => readResult(statSync(at(path)).isDirectory() ? resultFile(at(path)) : at(path))))
    const out = at(need('out'))
    mkdirSync(out, { recursive: true })
    writeFileSync(join(out, 'report.json'), JSON.stringify(made, null, 2) + '\n')
    writeFileSync(join(out, 'report.md'), markdown(made))
    return console.log(markdown(made))
  }
  if (name !== 'stranded' && name !== 'single') throw Error(usage)
  const number = (key: 'price-input' | 'price-output' | 'call-cost' | 'budget' | 'minutes' | 'agents' | 'follow-ups', fallback: number, least: number, whole = false) => {
    const value = o[key] === undefined ? fallback : Number(o[key].trim() || NaN)
    if (!Number.isFinite(value) || value < least || (whole && !Number.isInteger(value))) throw Error('--' + key + ' needs a ' + (whole ? 'whole ' : '') + 'number from ' + least)
    return value
  }
  if ((o['price-input'] === undefined) !== (o['price-output'] === undefined)) throw Error('Give both --price-input and --price-output, or none')
  // setTimeout cannot hold much more than 24 days.
  const minutes = number('minutes', 120, 0.01)
  if (minutes > 10_000) throw Error('--minutes can be at most 10000')
  const options: Options = {
    input: at(need('input')), out: at(need('out')),
    spec: checkSpec(name, { runner: 'headless', cli: o.cli ?? 'codex', model: need('model'), provider: o.provider, effort: o.effort }),
    price: o['price-input'] === undefined ? undefined : { input: number('price-input', 0, 0), output: number('price-output', 0, 0) },
    callCost: number('call-cost', 1, 0), budgetUsd: number('budget', 20, 0.01), minutes,
    agents: number('agents', 4, 1, true), followUps: number('follow-ups', 3, 0, true),
    testCheck: o['separate-testers'] ? ['node', '--test', '{files}'] : undefined, hide: o.hide?.map(at),
  }
  const envFile = join(dir, '.env')
  if (existsSync(envFile)) process.loadEnvFile(envFile)
  console.log(approval)
  const result = await (name === 'single' ? single : stranded)(options, console.log)
  console.log('\n' + markdown(report([result])) + '\nResult: ' + resultFile(options.out))
  if (result.outcome !== 'complete') process.exitCode = 1
}
main().catch((error: Error) => {
  console.error(error.message)
  process.exitCode = 1
})
