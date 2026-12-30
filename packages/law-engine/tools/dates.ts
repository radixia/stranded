// Check entry into force against the date Normattiva prints: node tools/dates.ts 2023 2022 2021
// The printed date is only an answer to score against. The engine never reads it.
import { readFileSync } from 'node:fs';
import { parseAkn } from '../src/akn.ts';
import { entryIntoForce } from '../src/dates.ts';
import { MissingError, Normattiva, NotCachedError } from '../src/fetcher.ts';
const n = new Normattiva({ dir: process.env.DIR ?? '.data/build', offline: true });
let same = 0, flagged = 0, silent = 0, none = 0;
for (const y of process.argv.slice(2)) for (const l of readFileSync(`${n.dir}/acts-${y}.tsv`, 'utf8').split('\n')) {
  const [, urn, gu, code] = l.split('\t');
  if (!code) continue;
  let xml: string;
  try { xml = await n.original({ urn: urn!, gu: gu!, code }); }
  catch (e) { if (e instanceof NotCachedError || e instanceof MissingError) continue; throw e; }
  const act = parseAkn(xml); act.published ||= gu!;
  const m = /Entrata in vigore del provvedimento: ?(\d+)\/(\d+)\/(\d{4})/.exec(act.title);
  if (!m) { none++; continue; }
  const official = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`, s = entryIntoForce(act);
  if (s.date === official) { same++; continue; }
  if (s.doubts.length) flagged++; else silent++;
  console.log(`${urn} pubblicato ${act.published}: motore ${s.date}, Normattiva ${official}\n    ${s.why.slice(0, 300)}${s.doubts.length ? `\n    dubbi: ${s.doubts.join(' / ')}` : ''}`);
}
console.log(JSON.stringify({ acts: same + flagged + silent, same, flagged, silent, noPrintedDate: none }));
