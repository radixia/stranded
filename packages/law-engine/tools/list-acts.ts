// List the numbered acts of a year: node tools/list-acts.ts 2023
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { MissingError, Normattiva } from '../src/fetcher.ts';
const year = process.argv[2]!, dir = process.argv[3] ?? '.data/build', f = `${dir}/acts-${year}.tsv`;
const n = new Normattiva({ dir, worker: `list${year}`, gapMs: 250 });
const done = new Set((existsSync(f) ? readFileSync(f, 'utf8') : '').split('\n').map(l => l.split('\t')[0]));
let gap = 0;
for (let i = 1; i < 260 && gap < 12; i++) {
  if (done.has(String(i))) { gap = 0; continue; }
  let hit = false;
  for (const t of ['legge', 'decreto.legislativo', 'decreto.legge', 'decreto.del.presidente.della.repubblica']) {
    try { const k = await n.resolve(`urn:nir:stato:${t}:${year};${i}`); appendFileSync(f, `${i}\t${k.urn}\t${k.gu}\t${k.code}\n`); hit = true; break; } // Normattiva ignores a wrong type: the act's own URN is read from its text
    catch (e) { if (!(e instanceof MissingError)) throw e; }
  }
  gap = hit ? 0 : gap + 1;
}
