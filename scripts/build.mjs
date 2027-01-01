// Bundle the same runtime this repository runs. Never copy a checkout wholesale.
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const harness = join(root, '.harness')
const read = (file) => readFileSync(join(harness, file), 'utf8')
const { parse, stringify } = createRequire(join(harness, 'package.json'))('yaml')
const files = {}
for (const file of [
  'pipeline.ts', 'tsconfig.json', 'package-lock.json', '.env.example', 'start-herdr.sh',
  'src/config.ts', 'src/pipeline.ts', 'src/git.ts', 'src/process.ts', 'src/runner.ts', 'src/scratch.ts', 'src/planning.ts', 'src/plan/guardrails.ts', 'src/plan/plan.ts', 'src/roles.ts', 'src/rules.ts', 'src/judge.ts',
  'src/strands-coder.ts', 'src/agentcore/protocol.ts', 'src/agentcore/checkout.ts',
  'src/agentcore/client.ts', 'src/agentcore/worker.ts', 'agentcore/Dockerfile',
  'agentcore/Dockerfile.dockerignore', 'agentcore/README.md', 'agentcore/execution-policy.json',
  'agentcore/trust-policy.json', 'agentcore/controller-policy.json', 'agentcore/account.yaml',
  ...['model', 'journal', 'state', 'checkout', 'packages', 'sealed', 'mockups', 'relay', 'evaluations', 'evaluate', 'engine', 'simulate', 'compare', 'cli'].map((name) => `src/roadmap/${name}.ts`),
  ...readdirSync(join(harness, 'roles')).map((name) => 'roles/' + name),
  'hooks/fence-worktree.mjs', 'tools/fs.sh', 'tools/fs.mjs', 'tools/layers.sh', 'tools/browser.mjs',
]) files[file] = read(file)

const manifest = JSON.parse(read('package.json'))
manifest.scripts = { start: manifest.scripts.start, typecheck: manifest.scripts.typecheck }
files['package.json'] = JSON.stringify(manifest, null, 2) + '\n'
files['.gitignore'] = 'node_modules/\n.env\n.env.*\n!.env.example\n.runs/\n'
for (const kind of ['prd', 'adr']) files['records/' + kind + '.md'] = readFileSync(join(root, '.project/templates', kind + '.md'), 'utf8')
files['README.md'] = read('templates/README.md')

// Ship the role definitions, but keep Stranded's own build gates out of target projects.
const { profiles } = parse(read('harness.yaml'))
const config = parse(read('templates/project.yaml'))
config.profiles = profiles
files['harness.yaml'] = stringify(config)
const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
const source = readFileSync(join(root, 'src/cli.mjs'), 'utf8')
const path = join(root, 'dist/stranded.mjs')
mkdirSync(join(root, 'dist'), { recursive: true })
writeFileSync(path, '#!/usr/bin/env node\n' + source + '\nmain(' + JSON.stringify({ version, files }) + ')\n')
chmodSync(path, 0o755)
console.log('Built dist/stranded.mjs')
