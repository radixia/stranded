import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseAkn } from './akn.ts';
import { applyAll } from './apply.ts';
import { editDate, timetable, type EditDate, type Timetable } from './dates.ts';
import { readEdits, type Edit } from './directives.ts';
import type { Normattiva } from './fetcher.ts';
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
export function datesOf(act: Act, edits: Edit[], later: Act[] = []): { table: Timetable; dates: EditDate[] } {
  const table = timetable(act);
  let now = table, body = act;
  const dates = edits.map(e => editDate(table, e));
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
    const next = timetable(body), from = lt.start.date, name = l.urn.split(':').slice(-2).join(' ');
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

interface Text { published: string; xml: string; plain: string; act?: Act }
const texts = new Map<string, Text[]>();
/** Acts in the cache published after `act` that name its number. */
export async function laterActs(n: Normattiva, act: Act): Promise<Act[]> {
  const m = /:(\d{4})[^:]*;(\d+)$/.exec(act.urn);
  if (!m) return [];
  const out: Act[] = [], names = new RegExp(`${m[1]},? ?n\\. ?${m[2]}\\b|n\\. ?${m[2]} del ${m[1]}\\b`);
  for (let y = +act.published.slice(0, 4); y <= +n.cutoff.slice(0, 4); y++) {
    const f = join(n.dir, `acts-${y}.tsv`), k = `${n.dir}/${y}`;
    if (!texts.has(k)) {
      const all: Text[] = [];
      if (existsSync(f)) for (const line of readFileSync(f, 'utf8').split('\n')) {
        const [, urn, gu, code] = line.split('\t');
        if (!code || gu! > n.cutoff) continue;
        try { const xml = await n.original({ urn: urn!, gu: gu!, code }); all.push({ published: gu!, xml, plain: xml.slice(xml.indexOf('<body')).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }); } catch { /* not downloaded yet */ }
      }
      texts.set(k, all);
    }
    for (const t of texts.get(k)!) if (t.published >= act.published && names.test(t.plain)) {
      const a = t.act ??= parseAkn(t.xml); a.published ||= t.published;
      if (a.urn !== act.urn) out.push(a);
    }
  }
  return out.sort((a, b) => a.published.localeCompare(b.published));
}
