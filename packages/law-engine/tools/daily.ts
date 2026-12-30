// What an issue of the Gazzetta changes: node tools/daily.ts <YYYY-MM-DD> [--high] [--offline] [--dir d] [--out f.json] [--live]
// Without --live, dates after the build cutoff are refused. Nobody building the engine may use --live.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { BUILD_CUTOFF, CutoffError } from '../src/fetcher.ts';
import { Gazzetta } from '../src/gazzetta.ts';
import { daily, type Daily } from '../src/intake.ts';

const args = process.argv.slice(2);
const flag = (n: string) => { const i = args.indexOf(n); if (i >= 0) args.splice(i, 1); return i >= 0; };
const opt = (n: string) => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const live = flag('--live'), offline = flag('--offline'), highOnly = flag('--high');
const dir = opt('--dir') ?? (live ? '.data/live' : '.data/gazzetta'), out = opt('--out'), date = args[0] ?? '';
if (args.length !== 1 || !/^\d{4}-\d\d-\d\d$/.test(date)) { console.error('usage: node tools/daily.ts <YYYY-MM-DD> [--high] [--out file]'); process.exit(2); }
const today = new Date().toISOString().slice(0, 10);
try {
  const g = new Gazzetta({ dir, offline, cutoff: live ? today : BUILD_CUTOFF });
  const file = out ?? join(dir, 'daily', `${date}.json`);
  const before = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as Daily : undefined;
  mkdirSync(dirname(file), { recursive: true });
  const save = (d: Daily) => writeFileSync(file, JSON.stringify(d, null, 1));
  const r = await daily(g, date, { highOnly, before, save, log: s => console.log(s) });
  save(r);
  for (const c of r.corrections) console.log(`rettifica\t${c}`);
  if (!r.issues.length) console.log(`nessuna Gazzetta il ${date}`);
  console.log(JSON.stringify(r.totals), file);
  if (r.totals.failed) process.exitCode = 1;
} catch (e) {
  console.error(e instanceof CutoffError ? `refused: ${e.message}` : e);
  process.exitCode = 1;
}
