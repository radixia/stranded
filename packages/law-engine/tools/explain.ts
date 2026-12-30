// Show how one article was edited: node tools/explain.ts <act urn> <target number> <article>
import { asPrinted, parseAkn } from '../src/akn.ts';
import { Normattiva } from '../src/fetcher.ts';
import { planned } from '../src/score.ts';
import { applyAll } from '../src/apply.ts';
import { addDays } from '../src/dates.ts';
import { canon } from '../src/compare.ts';
import { asShown } from '../src/shown.ts';
const n = new Normattiva({ dir: process.env.DATA ?? '.data/build', offline: true });
const [act, num, art] = process.argv.slice(2);
const k = await n.resolve(act!), p = await planned(n, k);
for (const g of p.groups.filter(g => (!num || g.urn.endsWith(`;${num}`)) && (!art || g.id === art))) {
  console.log(`== ${g.urn} ${g.annex} art. ${g.id} ${g.first}..${g.last} ordered ${g.ordered}`);
  for (const [i, e] of g.edits.entries()) console.log(e.id, e.from.path, JSON.stringify(e.path), JSON.stringify(e.op)?.slice(0, 700), e.doubts, '\n   ', e.clause.slice(0, 500), '\n    dal', g.dates[i]!.date, g.dates[i]!.applies ? `(si applica dal ${g.dates[i]!.applies})` : '', g.dates[i]!.why.slice(0, 300));
  if (process.env.TEXT) {
    const t = await n.resolve(g.urn); const get = async (d: string) => parseAkn(await n.akn(t, d)).articles.find(a => a.id === g.id);
    const b = await get(addDays(g.first, -1));
    const r = applyAll(b, g.edits), o = await get(g.last);
    console.log('PRIMA', canon(b)); console.log('MIO', canon(r.article)); console.log('MIO, COME LO MOSTRA NORMATTIVA', canon(asShown(b, r.article, r.edits)));
    console.log('UFFICIALE, COME MOSTRATO', canon(o && (asPrinted.get(o)?.()?.article ?? o)));
  }
}
