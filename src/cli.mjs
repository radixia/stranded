import { spawn } from 'node:child_process'
import { chmodSync, lstatSync, mkdirSync, realpathSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { parseArgs } from 'node:util'

const help = `Stranded — create and run a local development harness

  stranded init [directory] [--dry-run]   Create .harness/ in an existing project
  stranded check                          Check the current project's harness
  stranded plan "idea"                    From an idea to an approved roadmap file, with agents
  stranded record new | approve           Write and approve PRDs and ADRs
  stranded run --prd ID "feature"         Build one feature of an approved PRD
  stranded roadmap run FILE               Build many approved features at once
  stranded roadmap resume | status        Continue or inspect a roadmap run
  stranded roadmap demo                   Try it with simulated agents
  stranded judge [options]                Judge a committed change against its base
  stranded --version                      Print the CLI version

After init, review .harness/harness.yaml and install the locked dependencies.
Use stranded run --help for workflow options.`

const stat = (path) => lstatSync(path, { throwIfNoEntry: false })

function init(files, args) {
  const { values, positionals } = parseArgs({
    args, allowPositionals: true, options: { 'dry-run': { type: 'boolean' } },
  })
  if (positionals.length > 1) throw Error('Expected one project directory.')
  const target = realpathSync(resolve(positionals[0] ?? '.'))
  if (!stat(target).isDirectory()) throw Error('Expected a project directory.')
  const destination = join(target, '.harness')
  if (stat(destination)) {
    throw Error('Existing .harness left unchanged at ' + destination)
  }
  if (values['dry-run']) {
    console.log('Would create ' + destination)
    for (const name of Object.keys(files)) console.log('  ' + name)
    return
  }
  // Exclusive creation also rejects a path that appeared after the initial check.
  mkdirSync(destination)
  for (const [file, contents] of Object.entries(files)) {
    const path = join(destination, file)
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, contents, { flag: 'wx' })
    if (file.endsWith('.sh') || file.startsWith('hooks/')) chmodSync(path, 0o755)
  }
  console.log('Created ' + destination)
  console.log('From the target root, review .harness/harness.yaml and run:')
  console.log('  npm --prefix .harness ci --ignore-scripts\n  stranded check')
  console.log('Commit the reviewed harness before running a feature. See .harness/README.md.')
}

function run(args) {
  const cwd = resolve('.harness')
  if (!stat(cwd)?.isDirectory() || !stat(join(cwd, 'pipeline.ts'))?.isFile())
    throw Error('Run stranded init first or switch to the project root.')
  const tsx = join(cwd, 'node_modules/tsx/package.json')
  if (!stat(tsx)?.isFile()) throw Error('Install dependencies with npm --prefix .harness ci --ignore-scripts')
  const child = spawn(process.execPath, ['--import', 'tsx', 'pipeline.ts', ...args], {
    cwd, stdio: 'inherit', env: { ...process.env, INIT_CWD: process.cwd() },
  })
  // Ctrl+C reaches the controller by itself. Wait for it, so that it can stop in an orderly way.
  process.on('SIGINT', () => {})
  for (const signal of ['SIGTERM', 'SIGHUP']) process.on(signal, () => child.kill(signal))
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1 })
  child.on('close', (code) => { process.exitCode = code ?? 1 })
}

function main({ version, files }) {
  const [command, ...args] = process.argv.slice(2)
  try {
    if (!command || command === '--help' || command === '-h') console.log(help)
    else if (command === '--version' || command === '-v') console.log(version)
    else if (command === 'init' && args.includes('--help')) console.log(help)
    else if (command === 'init') init(files, args)
    else if (command === 'check') run(['--check', ...args])
    else if (command === 'judge') run(['--judge', ...args])
    else if (command === 'run') run(args)
    else if (command === 'record') run(['--record', ...args])
    else if (command === 'plan') run(['--plan', ...args])
    else if (command === 'roadmap') run(['--roadmap', ...args])
    else throw Error('Unknown command. Run stranded --help.')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
