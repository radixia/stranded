// Write the page's data, one shard at a time: node tools/export-page.ts <out dir> <shard>/<shards> <year>...
// tools/build-page.ts joins the shards.
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseAkn } from '../src/akn.ts';
import { applyAll } from '../src/apply.ts';
import { canon } from '../src/compare.ts';
import { addDays } from '../src/dates.ts';
import { Normattiva } from '../src/fetcher.ts';
import type { Act } from '../src/model.ts';
import { planned, scoreAct, totals, pickArt, type ActScore } from '../src/score.ts';
const [out, shard = '0/1', ...years] = process.argv.slice(2) as [string, string, ...string[]];
const [me, of] = shard.split('/').map(Number) as [number, number]; let row = 0;
const n = new Normattiva({ dir: '.data/build', offline: true });
mkdirSync(`${out}/acts`, { recursive: true });
const M = ['', 'gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const T: Record<string, string> = { legge: 'Legge', 'decreto.legge': 'Decreto-legge', 'decreto.legislativo': 'Decreto legislativo', 'decreto.del.presidente.della.repubblica': 'D.P.R.', 'regio.decreto': 'Regio decreto', 'legge.costituzionale': 'Legge costituzionale' };
const name = (urn: string) => {
  const m = /stato:([^:]+):(\d{4})-(\d\d)-(\d\d);(\w+)/.exec(urn);
  return m ? `${T[m[1]!] ?? m[1]!.replaceAll('.', ' ')} ${+m[4]!} ${M[+m[3]!]} ${m[2]}, n. ${m[5]}` : urn;
};
const cache = new Map<string, Act>();
const text = async (urn: string, d: string) => {
  const k = `${urn}@${d}`; if (!cache.has(k) && cache.size >= 6) cache.delete(cache.keys().next().value!); if (!cache.has(k)) cache.set(k, parseAkn(await n.akn(await n.resolve(urn), d))); return cache.get(k)!;
};
/** Drop the long stretches all the texts share at the start and at the end; the page shows only what is near a change. */
const clip = (ts: string[]): string[] => {
  const have = ts.filter(Boolean), min = Math.min(...have.map(t => t.length)); if (have.length < 2) return ts.map(t => t.length > 6000 ? `${t.slice(0, 6000)} […]` : t);
  let a = 0; while (a < min && have.every(t => t[a] === have[0]![a])) a++;
  let z = 0; while (z < min - a && have.every(t => t[t.length - 1 - z] === have[0]![have[0]!.length - 1 - z])) z++;
  a = a > 600 ? have[0]!.lastIndexOf(' ', a - 500) + 1 : 0;
  z = z > 600 ? z - 500 : 0;
  if (z) { const h = have[0]!, k = h.indexOf(' ', h.length - z); z = k < 0 ? 0 : h.length - k; }
  return ts.map(t => t && `${a ? '[…] ' : ''}${t.slice(a, t.length - z)}${z ? ' […]' : ''}`);
};
const index = []; const scores: ActScore[] = [];
for (const y of years) if (existsSync(`.data/build/acts-${y}.tsv`)) for (const l of readFileSync(`.data/build/acts-${y}.tsv`, 'utf8').split('\n')) {
  const [, urn, gu, code] = l.split('\t'); if (!code || row++ % of !== me) continue;
  let s: ActScore, p: Awaited<ReturnType<typeof planned>>;
  try { const k = { urn: urn!, gu: gu!, code }; s = await scoreAct(n, k); p = await planned(n, k); } catch { continue; }
  scores.push(s);
  const ready = s.units.filter(u => u.status !== 'unscorable');
  if (!ready.length) continue;
  const units = [];
  for (const u of ready) {
    const g = p.groups.find(g => g.urn === u.target && g.id === u.article)!;
    let before = '', mine = '', official = '', title = '';
    let edits = g.edits.map(e => ({ from: e.from, clause: e.clause, ok: false, doubts: e.doubts }));
    try { const a = await text(g.urn, g.last); title = a.title; official = canon(pickArt(a, g.annex, g.id)); } catch { /* act not in force */ }
    let b; try { b = pickArt(await text(g.urn, addDays(g.first, -1)), g.annex, g.id); } catch { /* new act */ }
    before = canon(b);
    if (g.edits.length) { const r = applyAll(b, g.edits); mine = canon(r.article); edits = r.edits.map(x => ({ from: x.edit.from, clause: x.edit.clause, ok: x.ok, doubts: x.doubts })); }
    const same = official === mine; [before, mine, official] = clip([before, mine, official]) as [string, string, string];
    units.push({ target: name(g.urn), urn: g.urn, annex: g.annex, title: title.replace(/^.*?\d{4}\s+\d+\s*/, '').replace(/\s*(?:\(\w+\)\s*)?Entrata in vigore.*$/, '').slice(0, 200), article: g.id, date: g.last, status: u.status === 'missed' && !u.flagged ? 'unseen' : u.status,
      before, mine, ...(same ? {} : { official }), edits });
  }
  const id = `${code}`;
  writeFileSync(`${out}/acts/${id}.json`, JSON.stringify(units));
  const t = totals([s]);
  index.push({ id, name: name(p.act.urn), urn: p.act.urn, title: p.act.title.replace(/^.*?\d{4}\s+\d+\s*/, '').replace(/\s*(?:\(\w+\)\s*)?Entrata in vigore.*$/, '').slice(0, 260), published: gu, start: s.start.effect ?? s.start.date, articles: t.articles, exact: t.articlesExact, flagged: units.filter(u => ready.find(r => r.target === u.urn && r.article === u.article)?.flagged && (u.status === 'wrong-flagged' || u.status === 'missed')).length, silent: ready.filter(u => u.status === 'wrong-silent' || u.status === 'missed' && !u.flagged).length });
}
const why: Record<string, number> = {};
for (const u of scores.flatMap(s => s.units)) if (u.flagged && (u.status === 'wrong-flagged' || u.status === 'missed'))
  for (const r of u.reasons.slice(0, 1)) { const k = r.replace(/[:«"(].*$/s, '').replace(/^(lettera|comma|numero|periodo|articolo) .*non trovat.*/, '$1 non trovato nel testo').trim(); why[k] = (why[k] ?? 0) + u.ordered; }
writeFileSync(`${out}/part-${me}.json`, JSON.stringify({ totals: totals(scores), acts: index, why }));
console.log(JSON.stringify(totals(scores)), index.length, 'acts on the page');
