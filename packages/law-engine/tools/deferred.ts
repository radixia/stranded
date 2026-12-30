// When does the official text show an edit that applies later than the act enters into force?
// node tools/deferred.ts [V=1 for each edit]: compares the texts around the later day, for every cached act but those of 2020.
import { readdirSync, readFileSync } from 'node:fs';
import { parseAkn } from '../src/akn.ts';
import { canon } from '../src/compare.ts';
import { addDays, type EditDate } from '../src/dates.ts';
import { readEdits, type Edit } from '../src/directives.ts';
import { Normattiva } from '../src/fetcher.ts';
import { datesOf, laterActs } from '../src/later.ts';
import type { Act } from '../src/model.ts';
import { pickArt } from '../src/score.ts';
const n = new Normattiva({ dir: '.data/build', offline: true });
const first = new Map<string, string>();
for (const h of readdirSync(n.dir)) if (/^[0-9a-f]{2}$/.test(h)) for (const f of readdirSync(`${n.dir}/${h}`).sort()) {
  const k = /^((?:19|20)\d\d-\d\d-\d\d_\w+)@.*\.xml$/.exec(f)?.[1];
  if (k && k > '2003' && !k.startsWith('2020') && (!first.has(k) || first.get(k)!.split('@')[1]! > f.split('@')[1]!) && readFileSync(`${n.dir}/${h}/${f}`, 'utf8').length > 100) first.set(k, `${n.dir}/${h}/${f}`);
}
const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const texts = new Map<string, Act | undefined>();
const text = async (urn: string, day: string) => {
  const k = `${urn}@${day}`;
  if (!texts.has(k)) { try { texts.set(k, parseAkn(await n.akn(await n.resolve(urn), day))); } catch { texts.set(k, undefined); } }
  return texts.get(k);
};
const what = (e: Edit) => e.op!.t === 'repealUnit' || e.op!.t === 'repealAct' ? 'abrogazione' : e.op!.t === 'replaceWords' && !e.op!.text ? 'parole soppresse' : 'modifica';
/** Is the edit in this text? Undefined when it cannot be told. */
function shows(e: Edit, a: string): boolean {
  const op = e.op!;
  if ('text' in op && op.text) return a.includes(words(op.text));
  return op.t === 'replaceWords' ? !a.includes(words(op.old)) : false;
}
const table = new Map<string, { already: number; onTheDay: number; unclear: number; acts: Set<string> }>();
for (const f of first.values()) {
  const act = parseAkn(readFileSync(f, 'utf8')); act.published = /(\d{4}-\d\d-\d\d)_/.exec(f)![1]!;
  const edits = readEdits(act), later = act.published > '2021' ? await laterActs(n, act) : [];
  const { table: t, dates } = datesOf(act, edits, later);
  texts.clear();
  for (const [i, e] of edits.entries()) {
    const d: EditDate = dates[i]!, day = d.applies ?? d.date;
    if (!e.op || !e.target || !e.article || d.pending || day <= t.start.date || day > n.cutoff || /period[oi] d.{0,3}imposta/.test(d.why)) continue;
    const b = await text(e.target.urn, addDays(day, -1)), a = await text(e.target.urn, day);
    if (!a || !b) continue;
    const B = words(canon(pickArt(b, e.target.annex, e.article))), A = words(canon(pickArt(a, e.target.annex, e.article)));
    const gone = (s: string) => s.match(/abrogat|soppress/g)?.length ?? 0;
    const w = what(e), was = w === 'abrogazione' ? A === B && gone(B) > 0 : shows(e, B), now = w === 'abrogazione' ? gone(A) > gone(B) : !shows(e, B) && shows(e, A);
    const k = `${d.kind} / ${w}`, r = table.get(k) ?? { already: 0, onTheDay: 0, unclear: 0, acts: new Set<string>() };
    table.set(k, r); r.acts.add(act.urn);
    if (was) r.already++; else if (now) r.onTheDay++; else r.unclear++;
    if (process.env.V) console.log(was ? 'gia\' nel testo' : now ? 'dal giorno' : 'non chiaro', k, act.urn, day, e.target.urn, e.article, e.clause.slice(0, 120));
  }
}
for (const [k, r] of [...table].sort()) console.log(k.padEnd(34), 'gia\' nel testo', r.already, '| dal giorno', r.onTheDay, '| non chiaro', r.unclear, '| atti', r.acts.size);
