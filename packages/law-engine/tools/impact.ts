/**
 * Which clauses of which client documents do real acts touch?
 *   node tools/impact.ts [--docs fixtures/clients] [--out .data/impact.json] [--all] <urn | year>...
 * Runs offline on what is cached. The output holds legal text: keep it out of Git.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseAkn } from '../src/akn.ts';
import { canon } from '../src/compare.ts';
import { addDays } from '../src/dates.ts';
import { MissingError, Normattiva, NotCachedError, type ActKey } from '../src/fetcher.ts';
import { NOTICE } from '../src/impact/alerts.ts';
import { statusOf } from '../src/impact/approval.ts';
import { changesOf, type ActChanges } from '../src/impact/changes.ts';
import { readDocument } from '../src/impact/clauses.ts';
import { actName } from '../src/impact/client-cite.ts';
import { runImpact } from '../src/impact/run.ts';
import { TOPICS, TOPICS_AS_OF } from '../src/impact/topics.ts';
import type { Act } from '../src/model.ts';
import { pickArt } from '../src/score.ts';

const args = process.argv.slice(2), opt = (k: string, d: string) => { const i = args.indexOf(k); return i < 0 ? d : args.splice(i, 2)[1]!; };
const docsDir = opt('--docs', 'fixtures/clients'), out = opt('--out', '.data/impact.json');
const all = args.includes('--all'), wanted = args.filter(a => !a.startsWith('--'));
if (!wanted.length) { console.error('indicare almeno un atto (urn) o un anno'); process.exit(1); }
if (wanted.includes('2020')) { console.error('il 2020 è l\'anno di validazione: non si legge'); process.exit(1); }

const n = new Normattiva({ dir: '.data/build', offline: true }), keys: ActKey[] = [], skipped: { act: string; why: string }[] = [];
const listed = ['2021', '2022', '2023'].flatMap(y => { try { return readFileSync(`.data/build/acts-${y}.tsv`, 'utf8').split('\n').map(l => l.split('\t')); } catch { return []; } }).filter(r => r[3]);
for (const w of wanted) {
  if (/^\d{4}$/.test(w)) { for (const r of listed) if (r[1]!.includes(`:${w};`)) keys.push({ urn: r[1]!, gu: r[2]!, code: r[3]! }); continue; }
  const short = /:(\d{4})[^;]*;(\w+)$/.exec(w), r = listed.find(r => short && r[1]!.endsWith(`:${short[1]};${short[2]}`));
  keys.push(r ? { urn: r[1]!, gu: r[2]!, code: r[3]! } : await n.resolve(w));
}
const cache = new Map<string, Act | undefined>();
const text = async (urn: string, date: string) => {
  const k = `${urn}@${date}`;
  if (!cache.has(k)) {
    try { cache.set(k, parseAkn(await n.akn(await n.resolve(urn), date))); }
    catch (e) { if (!(e instanceof NotCachedError || e instanceof MissingError)) throw e; cache.set(k, undefined); }
  }
  return cache.get(k);
};
const acts: ActChanges[] = [];
for (const k of keys) {
  try {
    const act = parseAkn(await n.original(k)); act.published ||= k.gu;
    acts.push(await changesOf(act, async (urn, annex, article, entry, start) => {
      const texts = [await text(urn, addDays(entry, -1)), await text(urn, addDays(start, -1))].filter(t => t !== undefined);
      if (!texts.length) return 'unknown';
      const found = texts.map(t => pickArt(t, annex, article)).filter(a => a !== undefined);
      // Some official files hold the word "null" in place of an article.
      const real = found.find(a => !/^(?:null)?$/.test(canon(a)));
      return real ?? (found.length ? 'unknown' : undefined);
    }));
  } catch (e) { if (!(e instanceof NotCachedError || e instanceof MissingError)) throw e; skipped.push({ act: k.urn, why: 'testo non ancora scaricato' }); }
}
const docs = readdirSync(docsDir).filter(f => f.endsWith('.txt')).sort().map(f => readDocument(readFileSync(join(docsDir, f), 'utf8')));
const run = runImpact(docs, acts, new Date().toISOString());

const impacts = run.events.flatMap(e => e.type === 'ClauseImpacted' ? [e.impact] : []), suppressed = run.events.flatMap(e => e.type === 'ImpactSuppressed' ? [e.suppressed] : []);
const used = new Set([...impacts, ...suppressed].map(i => i.changeId)), changes = acts.flatMap(a => a.changes);
const alerts = [...statusOf(run.events).values()].map(({ alert, ...s }) => ({ ...alert, ...s, items: alert.items.map(i => ({ changeId: i.change.id, impactIds: i.impacts.map(m => m.id) })) }));
const by = suppressed.reduce<Record<string, number>>((o, s) => ({ ...o, [s.rule]: (o[s.rule] ?? 0) + 1 }), {});
const named = <T extends { basis: { act: string; annex: string } }>(i: T) => ({ ...i, basis: { ...i.basis, actName: actName(i.basis.act, i.basis.annex) } });
const json = {
  notice: NOTICE, caution: 'Documenti inventati: questi numeri descrivono la dimostrazione, non la qualita\' del motore.', generated: new Date().toISOString(), lawKnownTo: n.cutoff,
  counts: { documents: docs.length, clauses: run.documents.reduce((s, d) => s + d.clauses.length, 0), acts: acts.length, changes: changes.length, impacts: impacts.length, alerts: alerts.length, suppressed: by },
  documents: run.documents.map(({ doc, clauses }) => ({ ...doc, text: undefined, clauses: clauses.map(c => ({ ...c.clause, bases: c.bases.map(b => ({ ...b, actName: actName(b.act, b.annex) })), unresolved: c.unresolved })) })),
  acts: acts.map(a => ({ ...a.act, changes: a.changes.length, unplaced: a.unplaced })),
  changes: changes.filter(c => all || used.has(c.id)).map(c => ({ ...c, act: c.act.urn })),
  impacts: impacts.map(named), alerts, suppressed: suppressed.map(named), skipped,
  topics: { asOf: TOPICS_AS_OF, reviewedByLawyer: false, list: TOPICS.map(t => ({ id: t.id, name: t.name, words: t.words.map(w => w.source), governs: t.governs.map(g => ({ ...g, when: g.when?.source, if: g.if?.source, broad: g.broad, actName: actName(g.act) })) })) },
};
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, JSON.stringify(json));
console.log(JSON.stringify(json.counts), skipped.length, 'atti non ancora scaricati ->', out);
if (process.env.TEXT) for (const a of alerts) console.log(`\n${'='.repeat(80)}\n${a.text}`);
