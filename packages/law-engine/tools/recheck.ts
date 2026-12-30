// Download again the cached texts in doubt, into a folder of their own: node tools/recheck.ts <dir> <into> <shard>/<shards>
// In doubt: a later day answered with the act as first published, and "missing", which a failed page could also cause.
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { isOriginal, MissingError, Normattiva } from '../src/fetcher.ts';
const [dir, into, shard] = process.argv.slice(2) as [string, string, string], [me, of] = shard.split('/').map(Number) as [number, number];
const n = new Normattiva({ dir: into, worker: `recheck${me}`, gapMs: 250 }), urns = new Map<string, string>(), doubt: [string, string, string, string][] = [];
const sub = readdirSync(dir).filter(d => /^[0-9a-f]{2}$/.test(d)), files = sub.flatMap(d => readdirSync(join(dir, d)).map(f => [d, f] as const));
for (const [d, f] of files) if (f.endsWith('.key')) urns.set(readFileSync(join(dir, d, f), 'utf8').trim(), f.slice(0, -4).replaceAll('_', ':'));
for (const f of readdirSync(dir)) if (/^acts-\d+\.tsv$/.test(f)) for (const l of readFileSync(join(dir, f), 'utf8').split('\n')) { const [, u, gu, code] = l.split('\t'); if (code) urns.set(`${gu} ${code}`, u!); }
for (const [d, f] of files) {
  const m = /^(\d{4}-\d\d-\d\d)_(\w+)@(\d{4}-\d\d-\d\d)\.xml$/.exec(f); if (!m) continue;
  const old = readFileSync(join(dir, d, f), 'utf8');
  if (old === 'missing' || m[3]! > m[1]! && isOriginal(old)) doubt.push([d, m[1]!, m[2]!, m[3]!]);
}
let same = 0, changed = 0, found = 0, gone = 0, failed = 0, row = 0;
for (const [d, gu, code, date] of doubt.sort()) {
  if (row++ % of !== me) continue;
  const urn = urns.get(`${gu} ${code}`), name = `${gu}_${code}@${date}.xml`; if (!urn) { failed++; appendFileSync(join(into, 'failed.log'), `${name}\tno urn\n`); continue; }
  const old = readFileSync(join(dir, d, name), 'utf8');
  try { const now = await n.akn({ urn, gu, code }, date); if (now === old) same++; else if (old === 'missing') found++; else changed++; }
  catch (e) { if (e instanceof MissingError) old === 'missing' ? same++ : gone++; else { failed++; appendFileSync(join(into, 'failed.log'), `${name}\t${e}\n`); } }
  if (row % 60 < of) console.log({ of: doubt.length, row, same, changed, found, gone, failed });
}
console.log('done', { same, changed, found, gone, failed });
