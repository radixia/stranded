// Offline scoring on what is cached: node tools/score.ts [--out f.json] <urn | year>...
import { readFileSync, writeFileSync } from 'node:fs';
import { MissingError, Normattiva, NotCachedError, type ActKey } from '../src/fetcher.ts';
import { scoreAct, totals } from '../src/score.ts';
const args = process.argv.slice(2); let out = '';
if (args[0] === '--out') { args.shift(); out = args.shift()!; }
const n = new Normattiva({ dir: process.env.DATA ?? '.data/build', offline: true });
const keys: ActKey[] = [];
for (const a of args) if (/^\d{4}$/.test(a)) {
  for (const l of readFileSync(`${process.env.DATA ?? '.data/build'}/acts-${a}.tsv`, 'utf8').split('\n')) { const [, urn, gu, code] = l.split('\t'); if (code) keys.push({ urn: urn!, gu: gu!, code }); }
} else keys.push(await n.resolve(a));
const all = [];
for (const k of keys) {
  try { all.push(await scoreAct(n, k)); }
  catch (e) { if (!(e instanceof NotCachedError || e instanceof MissingError)) console.error(k.urn, e); }
}
let left = +(process.env.SHOW ?? 20);
for (const s of all) for (const u of s.units) {
  if (u.status === 'exact' || u.status === 'unscorable' || left-- <= 0) continue;
  console.log(u.status, s.act.split(':').slice(-2).join(':'), '->', u.target.split(':').slice(-2).join(':'), 'art.', u.article, u.date, u.reasons.join(' / '),
    u.diff ? `\n     mio: ${u.diff.mine}\n     uff: ${u.diff.official}` : '');
}
console.log(JSON.stringify(totals(all)));
if (out) writeFileSync(out, JSON.stringify(all));
