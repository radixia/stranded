# Multi-Agent Hybrid Development Harness (Amazon Strands + Herdr + CLI & Custom Runners)

Guida architetturale e codice sorgente completo per orchestrare lo sviluppo multi-agente in un monorepo (`pnpm` / `npm workspaces`), combinando:
- **Amazon Strands Graph (TypeScript)**: grafo deterministico con **Gate** umani, deterministici (`typecheck`, `test`, `build`) e di verifica QA, più **auto-merge** finale su `main`.
- **Execution Runner Ibrido**: supporto simultaneo per **Herdr** (terminali interattivi), **CLI Headless** (`claude -p`, `codex exec`, `agy -p`) e **Agenti Strands Nativi** (standalone o agganciati ad harness custom come `fs.sh` o `pi`).
- **Isolamento & Sicurezza**: dipendenze completamente separate dal monorepo del prodotto, gestione multi-account Claude (`CLAUDE_CONFIG_DIR`) e **Worktree Fence** (`PreToolUse` hook + guardrail Strands) che impedisce scritture fuori dal worktree assegnato.

---

## 1. Architettura del Grafo & Flusso Operativo

```text
                        ┌─────────────────────────┐
                        │   1. Architect Node     │ (Claude Opus Plan Mode · Herdr/Headless/Strands)
                        │   docs/architecture/    │
                        └────────────┬────────────┘
                                     ▼
                        🛑 [GATE 1: Approvazione Umana]
                                     │
                 ┌───────────────────┴───────────────────┐
                 ▼                                       ▼
   ┌──────────────────────────┐            ┌──────────────────────────┐
   │   2A. Backend Dev Node   │            │     2B. UI Dev Node      │
   │   (wt-backend · Fenced)  │            │     (wt-ui · Fenced)     │
   └─────────────┬────────────┘            └─────────────┬────────────┘
                 ▼                                       ▼
   🛑 [GATE 2A: Test & Typecheck]          🛑 [GATE 2B: Build & Typecheck]
                 │                                       │
                 └───────────────────┬───────────────────┘
                                     ▼
                        ┌─────────────────────────┐
                        │   3. QA Verifier Node   │ (agy / Strands + fs.sh · wt-qa)
                        └────────────┬────────────┘
                                     ▼
                        🛑 [GATE 3: Verdetto QA]
                                     ▼
                        ┌─────────────────────────┐
                        │  4. Git Auto-Merge Node │ (Merge su main + sync worktree)
                        └─────────────────────────┘
```

### Ruoli e Responsabilità
1. **Architect (`architect`)**: Analizza il requisito in `Plan Mode` (o via Strands), discute con te i trade-off e aggiorna `docs/architecture/current-spec.md`.
2. **Gate Umano (`human_arch_gate`)**: Blocca l'avanzamento finché non approvi esplicitamente la specifica (`y/n`).
3. **Backend Dev (`backend_dev`) & UI Dev (`ui_dev`)**: Lavorano **in parallelo** su due Git worktree isolati (`../wt-backend` e `../wt-ui`), protetti da hook `PreToolUse` e sottoposti a gate deterministici con ciclo di auto-fix (`maxRetries`).
4. **QA Verifier (`qa_verifier`)**: Unisce entrambi i branch in `../wt-qa` ed esegue la verifica end-to-end (tramite `agy` o un agente Strands dotato di tool custom).
5. **Auto-Merge (`auto_merge`)**: Se e solo se tutti i gate precedenti sono verdi, esegue il merge `--no-ff` su `main` e riallinea tutti i worktree con `git rebase main`.

---

## 2. Struttura Directory e Isolamento nel Monorepo

```text
tuo-monorepo/
├── pnpm-workspace.yaml              # Esclude .harness dai pacchetti del prodotto
├── package.json                     # Script root "pnpm harness"
├── .gitignore                       # Ignora .harness/node_modules e .harness/.env
├── HARNESS.md                       # Questo documento
├── docs/
│   └── architecture/                # Specifiche tecniche condivise
└── .harness/                        # 🔒 AMBIENTE ISOLATO DELL'HARNESS
    ├── package.json
    ├── tsconfig.json
    ├── .env.example
    ├── .env                         # (Non versionato) Chiavi API & path account
    ├── harness.yaml
    ├── pipeline.ts
    ├── runner.ts
    ├── strands-coder.ts
    ├── start-herdr.sh
    └── hooks/
        └── fence-worktree.mjs
```

### Configurazione Root del Monorepo

**`pnpm-workspace.yaml`** (nella root):
```yaml
packages:
  - 'apps/*'
  - 'packages/*'
  - '!.harness'
  - '!.harness/**'
```

**`package.json`** (script di comodità nella root):
```json
{
  "scripts": {
    "harness:setup": "pnpm --dir .harness install --ignore-workspace",
    "harness": "pnpm --dir .harness --ignore-workspace start"
  }
}
```
*(Alternativa per **npm workspaces**: rimuovi `pnpm-workspace.yaml`, assicurati che `"workspaces"` nella root elenchi solo `["apps/*", "packages/*"]` e usa `"harness:setup": "npm --prefix .harness install"` e `"harness": "npm --prefix .harness run start --"`).*

**`.gitignore`** (aggiungi nella root):
```gitignore
.env
.harness/.env
.harness/node_modules/
```

---

## 3. Codice Sorgente Completo (`.harness/`)

### 3.1 `.harness/package.json`

```json
{
  "name": "dev-harness",
  "private": true,
  "type": "module",
  "scripts": {
    "start": "tsx --env-file-if-exists=.env pipeline.ts",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@strands-agents/sdk": "^0.1.0",
    "yaml": "^2.7.0",
    "zod": "^3.24.0"
  },
  "devDependencies": {
    "@types/node": "^22.0.0",
    "tsx": "^4.19.0",
    "typescript": "^5.7.0"
  }
}
```

### 3.2 `.harness/tsconfig.json`

```json
{
  "compilerOptions": {
    "target": "ES2022",
    "module": "NodeNext",
    "moduleResolution": "NodeNext",
    "strict": true,
    "esModuleInterop": true,
    "skipLibCheck": true,
    "noEmit": true
  },
  "include": ["./**/*.ts"]
}
```

### 3.3 `.harness/.env.example`

```dotenv
# ==============================================================================
# CHIAVI API PER AGENTI NATIVI AMAZON STRANDS (cli: "strands")
# ==============================================================================
ANTHROPIC_API_KEY=sk-ant-api03-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx
OPENAI_API_KEY=sk-proj-xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx

# Opzionale: se usi Amazon Bedrock invece delle API dirette
# AWS_REGION=eu-central-1
# AWS_PROFILE=default

# ==============================================================================
# PERCORSI ACCOUNT MULTIPLI PER CLAUDE CODE CLI
# ==============================================================================
CLAUDE_WORK_DIR=~/.claude-work
CLAUDE_PERS_DIR=~/.claude-pers

# ==============================================================================
# OPZIONALE: WORKSPACE & CUSTOM HARNESS
# ==============================================================================
HARNESS_SESSION=product-harness
DEFAULT_CUSTOM_HARNESS=./tools/fs.sh
```

### 3.4 `.harness/harness.yaml`

```yaml
session: "product-harness"
activeProfile: "hybrid_default"

# Runner predefinito per ruolo: "herdr" | "headless" | "strands"
runners:
  architect: "herdr"     # Interattivo nel terminale per discutere l'architettura
  backend:   "headless"  # Processo CLI isolato con modello dinamico
  ui:        "headless"  # Processo CLI isolato con modello dinamico
  verifier:  "strands"   # Agente Strands nativo con tool custom

profiles:
  # 1. Modalità ibrida standard: CLI esterni + Strands QA
  hybrid_default:
    architect: { cli: "claude",  account: "work",    model: "opus",              effort: "high", planMode: true }
    backend:   { cli: "claude",  account: "work",    model: "sonnet",            effort: "medium" }
    ui:        { cli: "codex",   account: "default", model: "gpt-5.4" }
    verifier:  { cli: "strands", provider: "anthropic", model: "claude-sonnet-4-6", customHarness: "./tools/fs.sh" }

  # 2. Modalità Full-Strands (usa solo LLM + fs.sh / pi, zero terminali esterni)
  pure_strands:
    architect: { cli: "strands", provider: "anthropic", model: "claude-opus-4-6",   customHarness: "./tools/fs.sh" }
    backend:   { cli: "strands", provider: "anthropic", model: "claude-sonnet-4-6", customHarness: "./tools/fs.sh" }
    ui:        { cli: "strands", provider: "openai",    model: "gpt-5.4",           customHarness: "pi" }
    verifier:  { cli: "strands", provider: "anthropic", model: "claude-sonnet-4-6", customHarness: "./tools/fs.sh" }

  # 3. Modalità veloce ed economica
  fast:
    architect: { cli: "claude",  account: "pers",    model: "sonnet",            effort: "low", planMode: true }
    backend:   { cli: "strands", provider: "anthropic", model: "claude-haiku-4-5",  customHarness: "./tools/fs.sh" }
    ui:        { cli: "codex",   account: "default", model: "gpt-5.4-mini" }
    verifier:  { cli: "agy",     account: "default", model: "gemini-3-flash" }

accounts:
  work: "~/.claude-work"
  pers: "~/.claude-pers"

panes:
  architect: { target: "w1:p1", cwd: ".." }
  backend:   { target: "w1:p2", cwd: "../wt-backend" }
  ui:        { target: "w1:p3", cwd: "../wt-ui" }
  verifier:  { target: "w1:p4", cwd: "../wt-qa" }

git:
  mainBranch: "main"
  worktrees:
    backend: { path: "../wt-backend", branch: "feat/backend" }
    ui:      { path: "../wt-ui",      branch: "feat/ui" }
    qa:      { path: "../wt-qa",      branch: "feat/qa" }

gates:
  arch_review:
    type: "human"
    prompt: "Specifica architetturale aggiornata in docs/architecture/current-spec.md. Approvi per avviare sviluppo?"
  backend_check:
    type: "shell"
    cwd: "../wt-backend"
    maxRetries: 2
    commands:
      - "npm run typecheck"
      - "npm run test:backend"
  ui_check:
    type: "shell"
    cwd: "../wt-ui"
    maxRetries: 2
    commands:
      - "npm run typecheck"
      - "npm run build:ui"
  qa_verdict:
    type: "token"
    requiredToken: "VERIFICATION_PASSED"
    maxRetries: 1
```

### 3.5 `.harness/strands-coder.ts`

```typescript
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { Agent, tool } from '@strands-agents/sdk'
import { AnthropicModel } from '@strands-agents/sdk/models/anthropic'
import { OpenAIModel } from '@strands-agents/sdk/models/openai'
import { z } from 'zod'

export interface StrandsCoderSpec {
  provider?: 'anthropic' | 'openai'
  model: string
  customHarness?: string
}

export async function runStrandsCodingAgent(
  spec: StrandsCoderSpec,
  cwd: string,
  taskPrompt: string
): Promise<string> {
  const worktreeRoot = fs.realpathSync(cwd)

  const resolveSafe = (relPath: string) => {
    const target = path.resolve(worktreeRoot, relPath)
    if (target !== worktreeRoot && !target.startsWith(worktreeRoot + path.sep)) {
      throw new Error(`[WORKTREE FENCE] Path non autorizzato fuori da ${worktreeRoot}: ${relPath}`)
    }
    return target
  }

  const runHarnessTool = tool({
    name: 'run_workspace_command',
    description: spec.customHarness
      ? `Esegue operazioni tramite l'harness "${spec.customHarness}" oppure comandi nel worktree.`
      : 'Esegue un comando shell nel worktree corrente.',
    inputSchema: z.object({
      args: z.array(z.string()).describe('Argomenti da passare al comando o all’harness'),
      rawShellCmd: z.string().optional().describe('Comando shell diretto se non si usa customHarness'),
    }),
    callback: async ({ args, rawShellCmd }) => {
      try {
        if (spec.customHarness && !rawShellCmd) {
          return execFileSync(spec.customHarness, args, {
            cwd: worktreeRoot,
            env: { ...process.env, ALLOWED_WORKTREE: worktreeRoot },
            encoding: 'utf8',
          })
        }
        if (rawShellCmd) {
          return execFileSync('bash', ['-lc', rawShellCmd], {
            cwd: worktreeRoot,
            env: { ...process.env, ALLOWED_WORKTREE: worktreeRoot },
            encoding: 'utf8',
          })
        }
        return 'Nessun comando specificato.'
      } catch (err: any) {
        return `ERRORE (exit ${err.status}):\n${err.stderr || err.stdout || err.message}`
      }
    },
  })

  const writeFileTool = tool({
    name: 'write_worktree_file',
    description: 'Scrive o sovrascrive un file dentro il worktree assegnato.',
    inputSchema: z.object({
      filePath: z.string(),
      content: z.string(),
    }),
    callback: async ({ filePath, content }) => {
      const fullPath = resolveSafe(filePath)
      fs.mkdirSync(path.dirname(fullPath), { recursive: true })
      fs.writeFileSync(fullPath, content, 'utf8')
      return `File scritto: ${filePath}`
    },
  })

  const readFileTool = tool({
    name: 'read_worktree_file',
    description: 'Legge un file dal worktree (o da docs/architecture).',
    inputSchema: z.object({
      filePath: z.string(),
    }),
    callback: async ({ filePath }) => {
      const fullPath = filePath.startsWith('docs/architecture')
        ? path.resolve(worktreeRoot, '..', filePath)
        : resolveSafe(filePath)
      return fs.readFileSync(fullPath, 'utf8')
    },
  })

  const model =
    spec.provider === 'openai'
      ? new OpenAIModel({ modelId: spec.model })
      : new AnthropicModel({ modelId: spec.model })

  const coderAgent = new Agent({
    model,
    systemPrompt: `Sei un senior software engineer che opera esclusivamente nella directory ${worktreeRoot}.
Usa i tool disponibili (${spec.customHarness ? `in particolare run_workspace_command con \${spec.customHarness}` : 'write_worktree_file, read_worktree_file e run_workspace_command'}) per completare il task richiesto.
Non tentare mai di modificare file fuori dal tuo worktree.`,
    tools: [runHarnessTool, writeFileTool, readFileTool],
  })

  const response = await coderAgent.invoke(taskPrompt)
  return String(response)
}
```

### 3.6 `.harness/runner.ts`

```typescript
import { execFileSync } from 'node:child_process'
import * as os from 'node:os'
import * as path from 'node:path'
import { runStrandsCodingAgent } from './strands-coder.js'

export interface NodeSpec {
  cli: 'claude' | 'codex' | 'agy' | 'strands'
  provider?: 'anthropic' | 'openai'
  account?: string
  model: string
  effort?: 'low' | 'medium' | 'high' | 'xhigh'
  planMode?: boolean
  customHarness?: string
}

export type RunnerMode = 'herdr' | 'headless' | 'strands'

function resolveAccountDir(accountKey?: string, accountsMap: Record<string, string> = {}): string | undefined {
  if (!accountKey || accountKey === 'default') return undefined
  const envOverride = process.env[`CLAUDE_${accountKey.toUpperCase()}_DIR`]
  const raw = envOverride || accountsMap[accountKey] || accountKey
  return raw.startsWith('~/') ? path.join(os.homedir(), raw.slice(2)) : raw
}

export async function executeStep(params: {
  runner: RunnerMode
  session: string
  paneTarget: string
  cwd: string
  spec: NodeSpec
  accounts: Record<string, string>
  prompt: string
}): Promise<string> {
  const { runner, session, paneTarget, cwd, spec, accounts, prompt } = params

  // 1. AGENTE STRANDS NATIVO
  if (runner === 'strands' || spec.cli === 'strands') {
    return runStrandsCodingAgent(
      {
        provider: spec.provider,
        model: spec.model,
        customHarness: spec.customHarness || process.env.DEFAULT_CUSTOM_HARNESS,
      },
      cwd,
      prompt
    )
  }

  // 2. MODALITÀ HEADLESS
  if (runner === 'headless') {
    const env: NodeJS.ProcessEnv = { ...process.env, ALLOWED_WORKTREE: cwd }
    const claudeDir = resolveAccountDir(spec.account, accounts)
    if (claudeDir) env.CLAUDE_CONFIG_DIR = claudeDir

    if (spec.cli === 'claude') {
      const args = ['--model', spec.model]
      if (spec.effort) args.push('--effort', spec.effort)
      if (spec.planMode) args.push('--permission-mode', 'plan')
      args.push('-p', prompt)
      return execFileSync('claude', args, { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
    }

    if (spec.cli === 'codex') {
      return execFileSync(
        'codex',
        ['exec', '--model', spec.model, '--sandbox', 'workspace-write', '--dangerously-bypass-hook-trust', prompt],
        { cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }
      )
    }

    return execFileSync('agy', ['--model', spec.model, '-p', prompt], {
      cwd,
      env,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'inherit'],
    })
  }

  // 3. MODALITÀ INTERATTIVA SU HERDR
  const activeSession = process.env.HARNESS_SESSION || session
  execFileSync('herdr', ['--session', activeSession, 'agent', 'prompt', paneTarget, prompt, '--wait'], {
    stdio: 'inherit',
  })
  return execFileSync(
    'herdr',
    ['--session', activeSession, 'agent', 'read', paneTarget, '--source', 'recent', '--lines', '150'],
    { encoding: 'utf8' }
  )
}
```

### 3.7 `.harness/pipeline.ts`

```typescript
import { execSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import * as path from 'node:path'
import * as readline from 'node:readline/promises'
import { parseArgs } from 'node:util'
import yaml from 'yaml'
import { Graph, FunctionNode } from '@strands-agents/sdk'
import { executeStep, NodeSpec, RunnerMode } from './runner.js'

const HARNESS_DIR = import.meta.dirname
const ROOT_REPO = path.resolve(HARNESS_DIR, '..')
const rawConfig = yaml.parse(readFileSync(path.join(HARNESS_DIR, 'harness.yaml'), 'utf8'))

const { values: flags, positionals } = parseArgs({
  options: {
    profile:          { type: 'string', short: 'p' },
    runner:           { type: 'string', short: 'r' },
    'arch-runner':    { type: 'string' },
    'backend-runner': { type: 'string' },
    'ui-runner':      { type: 'string' },
    'qa-runner':      { type: 'string' },
    'arch-model':     { type: 'string' },
    'backend-model':  { type: 'string' },
    'ui-model':       { type: 'string' },
    'qa-model':       { type: 'string' },
    'backend-cli':    { type: 'string' },
    'ui-cli':         { type: 'string' },
    'custom-harness': { type: 'string' },
  },
  allowPositionals: true,
})

const profileName = flags.profile || rawConfig.activeProfile || 'hybrid_default'
const activeNodes: Record<string, NodeSpec> = structuredClone(rawConfig.profiles[profileName])
const activeRunners: Record<string, RunnerMode> = { ...rawConfig.runners }

if (!activeNodes) {
  throw new Error(`Profilo "${profileName}" non trovato in harness.yaml`)
}

const roleMap = [
  { key: 'architect', runnerFlag: flags['arch-runner'],    modelFlag: flags['arch-model'],    cliFlag: undefined },
  { key: 'backend',   runnerFlag: flags['backend-runner'], modelFlag: flags['backend-model'], cliFlag: flags['backend-cli'] },
  { key: 'ui',        runnerFlag: flags['ui-runner'],      modelFlag: flags['ui-model'],      cliFlag: flags['ui-cli'] },
  { key: 'verifier',  runnerFlag: flags['qa-runner'],      modelFlag: flags['qa-model'],      cliFlag: undefined },
]

for (const { key, runnerFlag, modelFlag, cliFlag } of roleMap) {
  if (flags.runner) activeRunners[key] = flags.runner as RunnerMode
  if (runnerFlag)   activeRunners[key] = runnerFlag as RunnerMode
  if (modelFlag)    activeNodes[key].model = modelFlag
  if (cliFlag)      activeNodes[key].cli = cliFlag as NodeSpec['cli']
  if (flags['custom-harness']) activeNodes[key].customHarness = flags['custom-harness']
}

interface PipelineState {
  requirement: string
  archSpecPath: string
  backendPassed: boolean
  uiPassed: boolean
  qaReport: string
  qaPassed: boolean
  mergedCommit: string
}

async function runRole(role: 'architect' | 'backend' | 'ui' | 'verifier', prompt: string): Promise<string> {
  const paneCfg = rawConfig.panes[role]
  return executeStep({
    runner: activeRunners[role],
    session: rawConfig.session,
    paneTarget: paneCfg.target,
    cwd: path.resolve(HARNESS_DIR, paneCfg.cwd),
    spec: activeNodes[role],
    accounts: rawConfig.accounts,
    prompt,
  })
}

async function runWithShellGate(
  role: 'backend' | 'ui',
  gateKey: string,
  initialPrompt: string
): Promise<boolean> {
  const gate = rawConfig.gates[gateKey]
  const gateCwd = path.resolve(HARNESS_DIR, gate.cwd)
  let currentPrompt = initialPrompt

  for (let attempt = 0; attempt <= gate.maxRetries; attempt++) {
    await runRole(role, currentPrompt)

    let failedCmd = ''
    let errorLogs = ''

    for (const cmd of gate.commands) {
      try {
        execSync(cmd, { cwd: gateCwd, stdio: 'pipe', encoding: 'utf8' })
      } catch (err: any) {
        failedCmd = cmd
        errorLogs = (err.stderr || err.stdout || '').slice(-1500)
        break
      }
    }

    if (!failedCmd) {
      console.log(`✅ [GATE ${gateKey}] Superato al tentativo ${attempt + 1}`)
      return true
    }

    console.warn(`❌ [GATE ${gateKey}] Fallito su "${failedCmd}". Invio fix a ${role}...`)
    currentPrompt = `Il gate di verifica "${failedCmd}" è fallito con questo errore:\n\`\`\`\n${errorLogs}\n\`\`\`\nCorreggi il problema e riprova.`
  }

  return false
}

function git(cmd: string, cwd: string): string {
  return execSync(`git ${cmd}`, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
}

const architectNode = new FunctionNode<PipelineState>({
  id: 'architect',
  fn: async (state) => {
    console.log('\n🧠 [1/5] Architect sta elaborando la specifica...')
    await runRole(
      'architect',
      `Analizza questo requisito: "${state.requirement}". Scrivi o aggiorna la specifica tecnica in docs/architecture/current-spec.md indicando contratti API, eventi delle pipeline e componenti UI.`
    )
    return { ...state, archSpecPath: 'docs/architecture/current-spec.md' }
  },
})

const humanGateNode = new FunctionNode<PipelineState>({
  id: 'human_arch_gate',
  fn: async (state) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout })
    const answer = await rl.question(`\n🛑 [GATE UMANO] ${rawConfig.gates.arch_review.prompt} (y/n): `)
    rl.close()

    if (answer.trim().toLowerCase() !== 'y') {
      throw new Error('Pipeline interrotta al Gate Architetturale.')
    }
    return state
  },
})

const backendNode = new FunctionNode<PipelineState>({
  id: 'backend_dev',
  fn: async (state) => {
    console.log('\n⚙️ [2A/5] Backend Dev al lavoro...')
    const passed = await runWithShellGate(
      'backend',
      'backend_check',
      `Leggi ${state.archSpecPath} e implementa le API backend e le pipeline. Al termine committa le modifiche sul tuo branch.`
    )
    if (!passed) throw new Error('Backend ha fallito il gate dopo tutti i retry.')
    return { ...state, backendPassed: true }
  },
})

const uiNode = new FunctionNode<PipelineState>({
  id: 'ui_dev',
  fn: async (state) => {
    console.log('\n🎨 [2B/5] UI Dev al lavoro...')
    const passed = await runWithShellGate(
      'ui',
      'ui_check',
      `Leggi ${state.archSpecPath} e implementa i componenti della console UI allineati agli endpoint definiti. Al termine committa le modifiche sul tuo branch.`
    )
    if (!passed) throw new Error('UI ha fallito il gate dopo tutti i retry.')
    return { ...state, uiPassed: true }
  },
})

const verifierNode = new FunctionNode<PipelineState>({
  id: 'qa_verifier',
  fn: async (state) => {
    console.log('\n🔍 [3/5] Pre-merge su wt-qa e verifica E2E...')
    const qaDir = path.resolve(HARNESS_DIR, rawConfig.git.worktrees.qa.path)
    const backendBranch = rawConfig.git.worktrees.backend.branch
    const uiBranch = rawConfig.git.worktrees.ui.branch

    git(`merge ${backendBranch} --no-edit`, qaDir)
    git(`merge ${uiBranch} --no-edit`, qaDir)

    const gate = rawConfig.gates.qa_verdict
    const output = await runRole(
      'verifier',
      `Verifica end-to-end l'implementazione unificata rispetto a ${state.archSpecPath} (test API + controllo visuale della console). Se tutto funziona scrivi esattamente ${gate.requiredToken}, altrimenti elenca i bug.`
    )

    if (!output.includes(gate.requiredToken)) {
      throw new Error(`Gate QA fallito. Output:\n${output.slice(-1000)}`)
    }

    console.log('✅ [GATE qa_verdict] Verifica E2E superata!')
    return { ...state, qaReport: output, qaPassed: true }
  },
})

const autoMergeNode = new FunctionNode<PipelineState>({
  id: 'auto_merge',
  fn: async (state) => {
    if (!state.backendPassed || !state.uiPassed || !state.qaPassed) {
      throw new Error('Impossibile eseguire auto-merge: uno o più gate non risultano superati.')
    }

    console.log('\n🔀 [4/5] Auto-merge dei worktree su main in corso...')
    const mainBranch = rawConfig.git.mainBranch
    const backendWt = rawConfig.git.worktrees.backend
    const uiWt = rawConfig.git.worktrees.ui
    const qaWt = rawConfig.git.worktrees.qa

    try {
      for (const wt of [backendWt, uiWt]) {
        const wtPath = path.resolve(HARNESS_DIR, wt.path)
        if (git('status --porcelain', wtPath)) {
          git('add -A', wtPath)
          git(`commit -m "chore(${wt.branch}): auto-commit pre-merge"`, wtPath)
        }
      }

      git(`checkout ${mainBranch}`, ROOT_REPO)
      git(`merge --no-ff ${backendWt.branch} -m "feat: merge ${backendWt.branch} (verified)"`, ROOT_REPO)
      git(`merge --no-ff ${uiWt.branch} -m "feat: merge ${uiWt.branch} (verified)"`, ROOT_REPO)

      const mergedCommit = git('rev-parse --short HEAD', ROOT_REPO)

      for (const wt of [backendWt, uiWt, qaWt]) {
        git(`rebase ${mainBranch}`, path.resolve(HARNESS_DIR, wt.path))
      }

      console.log(`🎉 [5/5] Merge completato su ${mainBranch} (commit ${mergedCommit}) e worktree riallineati!`)
      return { ...state, mergedCommit }
    } catch (err: any) {
      try { git('merge --abort', ROOT_REPO) } catch {}
      throw new Error(`Conflitto durante l'auto-merge su ${mainBranch}. Merge annullato:\n${err.message}`)
    }
  },
})

const harnessGraph = new Graph<PipelineState>({
  nodes: [architectNode, humanGateNode, backendNode, uiNode, verifierNode, autoMergeNode],
  edges: [
    { from: 'architect', to: 'human_arch_gate' },
    { from: 'human_arch_gate', to: 'backend_dev' },
    { from: 'human_arch_gate', to: 'ui_dev' },
    { from: 'backend_dev', to: 'qa_verifier' },
    { from: 'ui_dev', to: 'qa_verifier' },
    { from: 'qa_verifier', to: 'auto_merge' },
  ],
})

async function main() {
  const requirement = positionals.join(' ')
  if (!requirement) {
    console.error('Uso: pnpm harness [--profile <nome>] [--backend-model <id>] [--ui-runner strands] "Descrizione feature"')
    process.exit(1)
  }

  console.log(`🔧 Profilo attivo: "${profileName}"`, { runners: activeRunners, nodes: activeNodes })

  const result = await harnessGraph.invoke({
    requirement,
    archSpecPath: '',
    backendPassed: false,
    uiPassed: false,
    qaReport: '',
    qaPassed: false,
    mergedCommit: '',
  })

  console.log('\n🚀 Esecuzione completata:', result)
}

main()
```

### 3.8 `.harness/hooks/fence-worktree.mjs`

```javascript
#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

const allowedRoot = fs.realpathSync(process.env.ALLOWED_WORKTREE || process.cwd())

let rawInput = ''
try {
  rawInput = fs.readFileSync(0, 'utf8')
} catch {
  deny('Impossibile leggere il payload JSON da stdin')
}

let payload
try {
  payload = JSON.parse(rawInput || '{}')
} catch {
  deny('Payload JSON non valido nell’hook PreToolUse')
}

const toolName = payload.tool_name || ''
const toolInput = payload.tool_input || {}

function isInsideWorktree(targetPath) {
  if (!targetPath || typeof targetPath !== 'string') return true
  const resolved = path.resolve(allowedRoot, targetPath)
  let canonical = resolved
  try {
    canonical = fs.realpathSync(resolved)
  } catch {
    const parent = path.dirname(resolved)
    if (fs.existsSync(parent)) {
      canonical = path.join(fs.realpathSync(parent), path.basename(resolved))
    }
  }
  return canonical === allowedRoot || canonical.startsWith(allowedRoot + path.sep)
}

function deny(reason) {
  const response = {
    hookSpecificOutput: {
      hookEventName: 'PreToolUse',
      permissionDecision: 'deny',
      permissionDecisionReason: `[WORKTREE FENCE] ${reason}`,
    },
  }
  process.stdout.write(JSON.stringify(response) + '\n')
  process.stderr.write(`[WORKTREE FENCE] Bloccato: ${reason}\n`)
  process.exit(2)
}

const candidatePaths = [
  toolInput.file_path,
  toolInput.notebook_path,
  toolInput.path,
].filter(Boolean)

for (const p of candidatePaths) {
  if (!isInsideWorktree(p)) {
    deny(`Tentativo di scrittura su "${p}" fuori dal worktree autorizzato (${allowedRoot}).`)
  }
}

if (toolName === 'apply_patch' && typeof toolInput.patch === 'string') {
  const patchLines = toolInput.patch.split('\n')
  for (const line of patchLines) {
    const match = line.match(/^\*\*\* (?:Update|Add|Delete) File:\s*(.+)\$/)
    if (match && !isInsideWorktree(match[1].trim())) {
      deny(`Codex apply_patch ha tentato di modificare "${match[1].trim()}" fuori da ${allowedRoot}.`)
    }
  }
}

if (toolName === 'Bash' && typeof toolInput.command === 'string') {
  const cmd = toolInput.command
  if (cmd.includes('../wt-') || /(?:>|tee|mv|cp|rm|mkdir|touch)\s+(?:\.\.\/|\/(?!tmp\/))/.test(cmd)) {
    deny(`Comando shell sospetto fuori dal worktree (${allowedRoot}): ${cmd}`)
  }
}

process.exit(0)
```

### 3.9 `.harness/start-herdr.sh`

```bash
#!/usr/bin/env bash
set -e

SESSION="product-harness"
ROOT_DIR=\$(pwd)
FENCE_SCRIPT="\$ROOT_DIR/.harness/hooks/fence-worktree.mjs"

chmod +x "\$FENCE_SCRIPT"

herdr integration install claude || true
herdr integration install codex || true

[ ! -d "../wt-backend" ] && herdr worktree create --cwd "\$ROOT_DIR" --branch feat/backend --path ../wt-backend --label backend
[ ! -d "../wt-ui" ]      && herdr worktree create --cwd "\$ROOT_DIR" --branch feat/ui      --path ../wt-ui      --label ui
[ ! -d "../wt-qa" ]      && herdr worktree create --cwd "\$ROOT_DIR" --branch feat/qa      --path ../wt-qa      --label qa

mkdir -p "\$ROOT_DIR/../wt-backend/.claude"
cat > "\$ROOT_DIR/../wt-backend/.claude/settings.local.json" <<JSON
{
  "permissions": {
    "blockWritesOutsideWorkingDirectories": true
  },
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Write|Edit|MultiEdit|NotebookEdit|Bash",
        "hooks": [
          {
            "type": "command",
            "command": "node \"\$FENCE_SCRIPT\"",
            "timeout": 5
          }
        ]
      }
    ]
  }
}
JSON

mkdir -p "\$ROOT_DIR/../wt-ui/.codex"
cat > "\$ROOT_DIR/../wt-ui/.codex/config.toml" <<TOML
sandbox_mode = "workspace-write"
approval_policy = "on-request"

[features]
codex_hooks = true
TOML

cat > "\$ROOT_DIR/../wt-ui/.codex/hooks.json" <<JSON
{
  "hooks": {
    "PreToolUse": [
      {
        "matcher": "Bash|apply_patch",
        "hooks": [
          {
            "type": "command",
            "command": "node \"\$FENCE_SCRIPT\"",
            "timeout": 5
          }
        ]
      }
    ]
  }
}
JSON

herdr session create "SESSION" --cwd "ROOT_DIR"
herdr pane send "\(SESSION" "w1:p1" 'CLAUDE_CONFIG_DIR="\)HOME/.claude-work" claude --model opus --effort high --permission-mode plan'

herdr pane split "SESSION" "w1:p1" --right --cwd "ROOT_DIR/../wt-backend"
herdr pane send "\$SESSION" "w1:p2" 'export ALLOWED_WORKTREE="\(PWD" && CLAUDE_CONFIG_DIR="\)HOME/.claude-work" claude --model sonnet --effort medium'

herdr pane split "SESSION" "w1:p2" --down --cwd "ROOT_DIR/../wt-ui"
herdr pane send "\$SESSION" "w1:p3" 'export ALLOWED_WORKTREE="\$PWD" && codex --model gpt-5.4 --sandbox workspace-write --dangerously-bypass-hook-trust'

herdr pane split "SESSION" "w1:p1" --down --cwd "ROOT_DIR/../wt-qa"
herdr pane send "\$SESSION" "w1:p4" 'export ALLOWED_WORKTREE="\$PWD" && agy'

echo "✅ Workspace Herdr '\$SESSION' pronto con worktree isolati e hook PreToolUse attivi."
```

---

## 4. Installazione & Comandi d'Uso

```bash
# 1. Installa le dipendenze isolate dell'harness (una tantum)
pnpm --dir .harness install --ignore-workspace

# 2. Copia il file d'ambiente e inserisci le tue chiavi API
cp .harness/.env.example .harness/.env

# 3. Avvia il workspace Herdr con worktree isolati e hook di sicurezza
chmod +x .harness/start-herdr.sh
./.harness/start-herdr.sh

# 4. Esegui una feature con il profilo ibrido predefinito
pnpm harness "Aggiungi lo streaming dei log dei nodi nella console"

# 5. Esempi di override dinamico da terminale
pnpm harness --profile pure_strands "Aggiungi metriche di latenza"
pnpm harness --ui-cli strands --ui-model gpt-5.4 --custom-harness "./tools/pi" "Ridisegna la sidebar"
pnpm harness --backend-model opus --qa-runner headless "Refactoring engine pipeline"
```
