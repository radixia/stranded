// Write the page's data: node tools/export-page.ts <out dir> <score.json> <max acts>
import { mkdirSync, readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseAkn } from '../src/akn.ts';
import { applyAll } from '../src/apply.ts';
import { canon } from '../src/compare.ts';
import { addDays } from '../src/dates.ts';
import { Normattiva } from '../src/fetcher.ts';
import type { Act } from '../src/model.ts';
import { plan, scoreAct, totals, pickArt, type ActScore } from '../src/score.ts';
const [out, max = '60', ...years] = process.argv.slice(2) as [string, string, ...string[]];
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
  const k = `${urn}@${d}`; if (!cache.has(k)) cache.set(k, parseAkn(await n.akn(await n.resolve(urn), d))); return cache.get(k)!;
};
const index = []; const scores: ActScore[] = [];
for (const y of years) if (existsSync(`.data/build/acts-${y}.tsv`)) for (const l of readFileSync(`.data/build/acts-${y}.tsv`, 'utf8').split('\n')) {
  const [, urn, gu, code] = l.split('\t'); if (!code) continue;
  let s: ActScore, p: ReturnType<typeof plan>;
  try { const k = { urn: urn!, gu: gu!, code }; s = await scoreAct(n, k); p = plan(await n.original(k), k.gu); } catch { continue; }
  scores.push(s);
  const ready = s.units.filter(u => u.status !== 'unscorable');
  if (!ready.length || index.length >= +max) continue;
  const units = [];
  for (const u of ready) {
    const g = p.groups.find(g => g.urn === u.target && g.id === u.article)!;
    let before = '', mine = '', official = '', title = '';
    let edits = g.edits.map(e => ({ from: e.from, clause: e.clause, ok: false, doubts: e.doubts }));
    try { const a = await text(g.urn, g.last); title = a.title; official = canon(pickArt(a, g.annex, g.id)); } catch { /* act not in force */ }
    let b; try { b = pickArt(await text(g.urn, addDays(g.first, -1)), g.annex, g.id); } catch { /* new act */ }
    before = canon(b);
    if (g.edits.length) { const r = applyAll(b, g.edits); mine = canon(r.article); edits = r.edits.map(x => ({ from: x.edit.from, clause: x.edit.clause, ok: x.ok, doubts: x.doubts })); }
    units.push({ target: name(g.urn), urn: g.urn, annex: g.annex, title: title.replace(/^.*?\d{4}\s+\d+\s*/, '').replace(/\s*(?:\(\w+\)\s*)?Entrata in vigore.*$/, '').slice(0, 200), article: g.id, date: g.last, status: u.status,
      before, mine, ...(official !== mine ? { official } : {}), edits });
  }
  const id = `${code}`;
  writeFileSync(`${out}/acts/${id}.json`, JSON.stringify(units));
  const t = totals([s]);
  index.push({ id, name: name(p.act.urn), urn: p.act.urn, title: p.act.title.replace(/^.*?\d{4}\s+\d+\s*/, '').replace(/\s*(?:\(\w+\)\s*)?Entrata in vigore.*$/, '').slice(0, 260), published: gu, start: s.start.effect ?? s.start.date, articles: t.articles, exact: t.articlesExact, flagged: units.filter(u => u.status !== 'exact' && u.status !== 'wrong-silent').length, silent: units.filter(u => u.status === 'wrong-silent').length });
}
writeFileSync(`${out}/index.json`, JSON.stringify({ totals: totals(scores), acts: index }));
console.log(JSON.stringify(totals(scores)), index.length, 'acts on the page');
