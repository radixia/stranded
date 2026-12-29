// Check one or more reports: npm run check -- <file...> [--json]
import { readFileSync } from 'node:fs'; import { basename } from 'node:path';
import { check } from '../src/engine.ts'; import { nodeBases } from './node-bases.ts';
const json = process.argv.includes('--json');
for (const f of process.argv.slice(2).filter(a => !a.startsWith('--'))) { const t = Date.now(); const r = check(basename(f), readFileSync(f), nodeBases);
  if (json) { console.log(JSON.stringify({ file: basename(f), findings: r.findings.map(({ el, ...x }) => x), events: r.log.events })); continue; }
  const by = new Map<string, { n: number; ex: string; s: string }>(); for (const x of r.findings) { const g = by.get(x.code); if (g) g.n++; else by.set(x.code, { n: 1, ex: `${x.message}  [${x.evidence[0]?.file?.split('/').pop() ?? ''}:${x.evidence[0]?.line ?? ''}]`, s: x.severity }); }
  console.log(`\n${basename(f)}  ${Date.now() - t} ms  facts ${r.results.map(x => x.ctx.inst.facts.length)}  version ${r.results[0]?.ctx.version}  mem ${(process.memoryUsage().rss / 1e6) | 0}MB`); for (const [k, v] of [...by].sort((a, b) => b[1].n - a[1].n)) console.log(`  ${v.s.padEnd(7)} ${String(v.n).padStart(4)} ${k}: ${v.ex.slice(0, 220)}`);
  for (const e of r.log.events) if (e.type === 'RuleFailed') console.log('  RULE CRASH', e.ruleSet, e.error); }
