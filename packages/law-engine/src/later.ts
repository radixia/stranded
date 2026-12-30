import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAkn } from './akn.ts';
import { applyAll } from './apply.ts';
import { editDate, readDate, timetable, type EditDate, type Refers, type Start, type Timetable, type Turned } from './dates.ts';
import { readEdits, type Edit } from './directives.ts';
import type { ActKey, Normattiva } from './fetcher.ts';
import type { Act, Article, Node } from './model.ts';

/** Last day anything about an edit can still change. */
const ends = (d: EditDate) => d.applies && d.applies > d.date ? d.applies : d.date;
/** Printed lines of an article after edits, so that it can be read again. */
function relined(a: Article): Article {
  const raw: string[] = [];
  const walk = (n: Node) => { raw.push(`${n.label} ${n.text}`.trim()); n.kids.forEach(walk); if (n.tail) raw.push(n.tail); };
  a.nodes.forEach(walk);
  return { ...a, raw };
}

/**
 * Dates of every edit of an act, given the acts published after it. A later act
 * may move a date, or rewrite an instruction, as long as the edit has not taken
 * effect. `later` holds acts in order of publication, all published by the day
 * the question is asked.
 */
export function datesOf(act: Act, edits: Edit[], later: Act[] = [], given?: Start, turned?: Turned): { table: Timetable; dates: EditDate[] } {
  const table = timetable(act, given, turned);
  let now = table, body = act;
  const dates = edits.map(e => editDate(table, e));
  // What waited for the conversion law was not in the text until that law: its words show from that day, even if they apply later.
  if (turned) {
    const blind = timetable(act, given);
    edits.forEach((e, i) => {
      const d = dates[i]!;
      if (d.pending || !/legge di conversione/i.test(editDate(blind, e).pending ?? '')) return;
      const date = d.date < turned.inForce ? turned.inForce : d.date;
      dates[i] = { ...d, date, applies: d.applies && d.applies > date ? d.applies : undefined };
    });
  }
  for (const l of later) {
    if (l.published < act.published || !dates.some(d => d.pending || ends(d) > l.published)) continue;
    const theirs = readEdits(l).filter(e => e.target?.urn === act.urn && e.article && e.op);
    if (!theirs.length) continue;
    const lt = timetable(l), byArticle = new Map<string, Edit[]>();
    for (const e of theirs) byArticle.set(e.article!, [...byArticle.get(e.article!) ?? [], e]);
    const doubts = new Map<string, string[]>();
    body = { ...body, articles: body.articles.map(a => {
      const es = a.annex ? undefined : byArticle.get(a.id);
      if (!es) return a;
      const r = applyAll(a, es);
      doubts.set(a.id, r.edits.flatMap(x => x.doubts));
      return r.article ? relined(r.article) : a;
    }) };
    for (const [id, es] of byArticle) if (!body.articles.some(a => !a.annex && a.id === id)) {
      const r = applyAll(undefined, es);
      doubts.set(id, r.edits.flatMap(x => x.doubts));
      if (r.article) body.articles.push({ ...relined(r.article), annex: '' });
    }
    const next = timetable(body, given, turned), from = lt.start.date, name = l.urn.split(':').slice(-2).join(' ');
    edits.forEach((e, i) => {
      const old = dates[i]!;
      if (!old.pending && ends(old) <= from) return;
      const was = editDate(now, e), d = editDate(next, e);
      if (d.date !== was.date || d.applies !== was.applies || d.pending !== was.pending || d.why !== was.why) {
        const art = /^art\. ([\w.-]+)/.exec(d.why)?.[1];
        dates[i] = { ...d, date: old.date <= from ? old.date : d.date < from ? from : d.date, why: `${d.why} (come modificato da ${name}, in vigore dal ${from})`, doubts: [...new Set([...d.doubts, ...(art && doubts.get(art) || [])])] };
      } else if (byArticle.has(e.from.article) && !/^art\. /.test(old.why)) {
        dates[i] = { ...old, doubts: [...old.doubts, `articolo ${e.from.article} modificato prima dell'effetto da ${name}`] };
      }
    });
    now = next;
  }
  return { table, dates };
}

/** An act in the cache, by the numbers of the acts it names ("2010;99"). */
interface Named { key: ActKey; names: Set<string> }
const index = new Map<string, Named[]>();
async function named(n: Normattiva, year: number): Promise<Named[]> {
  const k = `${n.dir}/${year}`, f = join(n.dir, `acts-${year}.tsv`), all: Named[] = [];
  if (index.has(k)) return index.get(k)!;
  if (existsSync(f)) for (const line of readFileSync(f, 'utf8').split('\n')) {
    const [, urn, gu, code] = line.split('\t');
    if (!code || gu! > n.cutoff) continue;
    const key = { urn: urn!, gu: gu!, code };
    try {
      const xml = await n.original(key), plain = xml.slice(xml.indexOf('<body')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), names = new Set<string>();
      for (const m of plain.matchAll(/(\d{4}),? ?n\. ?(\d+)\b/g)) names.add(`${m[1]};${m[2]}`);
      for (const m of plain.matchAll(/n\. ?(\d+) del (\d{4})\b/g)) names.add(`${m[2]};${m[1]}`);
      all.push({ key, names });
    } catch { /* not downloaded yet */ }
  }
  index.set(k, all);
  return all;
}
/** Acts in the cache that name an act by its number, published from one day to another, in order. */
export async function laterActs(n: Normattiva, act: { urn: string; published: string }, to = n.cutoff): Promise<Act[]> {
  const m = /:(\d{4})[^:]*;(\d+)$/.exec(act.urn), out: Act[] = [];
  if (!m) return [];
  for (let y = +act.published.slice(0, 4); y <= +to.slice(0, 4); y++) for (const { key, names } of await named(n, y)) {
    if (key.gu < act.published || key.gu > to || !names.has(`${m[1]};${m[2]}`)) continue;
    const a = parseAkn(await n.original(key)); a.published ||= key.gu;
    if (a.urn !== act.urn) out.push(a);
  }
  return out.sort((a, b) => a.published.localeCompare(b.published));
}
/** The day at a place of an act whose text cannot be had: the last date that a later act wrote there. */
export function lastDayWritten(r: Refers, later: Act[]): Start | undefined {
  const days = (t: string) => [...t.matchAll(/\d{1,2}[°º]? [a-z]+ \d{4}/gi)].map(m => readDate(m[0])).filter(x => x);
  for (const l of [...later].reverse()) {
    const es = readEdits(l).filter(e => e.target?.urn === r.urn && e.article === r.article && (!r.comma || (e.path.find(s => s.kind === 'comma')?.num ?? r.comma) === r.comma));
    if (!es.length) continue;
    // Only swaps of words tell the day: a comma written anew, or an edit not read, may say anything.
    const other = es.some(e => !e.op || (e.op.t !== 'replaceWords' && !(e.op.t === 'repealUnit' && e.op.units.every(u => u.kind === 'comma' && u.num !== r.comma))));
    const d = es.flatMap(e => e.op?.t === 'replaceWords' ? days(e.op.text) : []);
    if (!other && !d.length && !es.some(e => e.op?.t === 'replaceWords' && days(e.op.old).length)) continue;
    return !other && d.length === 1 ? { date: d[0]!, why: `data scritta da ${l.urn.split(':').slice(-2).join(' ')}, art. ${es[0]!.from.article}`,
      doubts: ['data letta nell\'ultima modifica dell\'articolo richiamato, senza il suo testo intero'] } : undefined;
  }
  return undefined;
}
