// Build the owner's page from real judge runs on the invented scenarios.
// Usage from .harness: npx tsx tests/judge/page.ts OUTPUT.html
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import ts from 'typescript'
import { git, Worktrees } from '../../src/git.js'
import { judge } from '../../src/judge.js'
import { discard, temp } from '../../src/process.js'
import { commit, gates, initRepository, scenarios } from './scenarios.js'

const output = process.argv[2]
if (!output) throw Error('Expected an output file')
const read = (path: string) => readFileSync(join(import.meta.dirname, path), 'utf8')
const repo = temp('vat-')
try {
  const base = await initRepository(repo)
  const samples: object[] = []
  for (const { id, kind, expected, ...scenario } of scenarios) {
    const candidate = await commit(repo, { id, kind, expected, ...scenario }, base)
    const trees = new Worktrees(repo)
    try {
      const report = await judge({ repo, base, candidate, ...gates }, trees)
      if (report.decision !== expected) throw Error(id + ': unexpected ' + report.decision)
      const checks = report.checks.map(({ log, ...check }) => {
        const reason = /(\S+ !== \S+)/.exec(log)?.[1] ?? ''
        return { ...check, log: reason }
      })
      const diff = await git(repo, 'diff', '--no-renames', '-U1000000', base, candidate)
      samples.push({ id, kind, diff, report: { ...report, checks } })
    } finally {
      await trees.close()
    }
  }
  const { outputText } = ts.transpileModule(read('../../src/rules.ts'), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ES2022 },
  })
  const embed = (text: string) => text.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--')
  const page = read('page.html')
    .replace('/*RULES*/', () => embed(outputText.replace(/^export (?=function|const)/gm, '').replace(/^export \{\};?$/m, '')))
    .replace('/*SAMPLES*/[]', () => embed(JSON.stringify(samples, null, 1)))
  writeFileSync(output, page)
} finally {
  discard(repo)
}
