// Show how one article was edited: node tools/explain.ts <act urn> <target number> <article>
import { parseAkn } from '../src/akn.ts';
import { Normattiva } from '../src/fetcher.ts';
import { laterActs } from '../src/later.ts';
import { plan } from '../src/score.ts';
import { applyAll } from '../src/apply.ts';
import { addDays } from '../src/dates.ts';
import { canon } from '../src/compare.ts';
const n = new Normattiva({ dir: '.data/build', offline: true });
const [act, num, art] = process.argv.slice(2);
const k = await n.resolve(act!), x = await n.original(k); const p = plan(x, k.gu, await laterActs(n, plan(x, k.gu).act));
for (const g of p.groups.filter(g => (!num || g.urn.endsWith(`;${num}`)) && (!art || g.id === art))) {
  console.log(`== ${g.urn} ${g.annex} art. ${g.id} ${g.first}..${g.last} ordered ${g.ordered}`);
  for (const [i, e] of g.edits.entries()) console.log(e.id, e.from.path, JSON.stringify(e.path), JSON.stringify(e.op)?.slice(0, 700), e.doubts, '\n   ', e.clause.slice(0, 500), '\n    dal', g.dates[i]!.date, g.dates[i]!.applies ? `(si applica dal ${g.dates[i]!.applies})` : '', g.dates[i]!.why.slice(0, 300));
  if (process.env.TEXT) {
    const t = await n.resolve(g.urn); const get = async (d: string) => parseAkn(await n.akn(t, d)).articles.find(a => a.id === g.id);
    const b = await get(addDays(g.first, -1));
    console.log('PRIMA', canon(b)); console.log('MIO', canon(applyAll(b, g.edits).article)); console.log('UFFICIALE', canon(await get(g.last)));
  }
}
