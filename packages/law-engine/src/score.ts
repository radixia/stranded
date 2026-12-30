import { findAnnex, findArticle, isAnnexKey, looseKey } from './annex.ts';
import { officialEdits, parseAkn } from './akn.ts';
import { applyAll } from './apply.ts';
import { canon, firstDiff, type Diff } from './compare.ts';
import { addDays, entryIntoForce, type Start } from './dates.ts';
import { readEdits, type Edit } from './directives.ts';
import { MissingError, NotCachedError, type ActKey, type Normattiva } from './fetcher.ts';
import type { Act, Article } from './model.ts';

export interface Unit {
  act: string; target: string; annex: string; article: string; date: string;
  /** Edits the editors list for this article; at least one. */
  ordered: number;
  status: 'exact' | 'wrong-flagged' | 'wrong-silent' | 'missed' | 'unscorable';
  flagged: boolean; reasons: string[]; diff?: Diff;
}
export interface ActScore { act: string; start: Start; units: Unit[] }

export const pickArt = (a: Act | undefined, annex: string, id: string): Article | undefined => {
  if (!a) return undefined;
  return isAnnexKey(id) ? findAnnex(a.articles, id).article : findArticle(a.articles, annex, id).article;
};
/** Edits named in one of the editors' notes: one for each "(con l'art. ...)". */
const count = (note: string) => Math.max(1, note.match(/\(con (?:l'|gli |il )/g)?.length ?? 1);

export interface Group {
  urn: string; annex: string; id: string; ordered: number; edits: Edit[];
  /** First day any of these edits applies, and the first day all do. */
  first: string; last: string;
  /** The code or annex the instruction itself names, whatever the editors say. */
  book: string;
}
/** What an act orders, by article: the editors' list joined with what the engine read. */
export function plan(xml: string, published: string): { act: Act; start: Start; groups: Group[] } {
  const act = parseAkn(xml);
  act.published ||= published;
  const start = entryIntoForce(act), base = start.effect ?? start.date;
  const groups = new Map<string, Group>();
  const at = (urn: string, annex: string, id: string) => {
    const k = `${urn}|${id}`;
    let g = groups.get(k); if (!g) groups.set(k, g = { urn, annex, id, ordered: 0, edits: [], first: base, last: base, book: '' });
    g.annex ||= annex;
    return g;
  };
  const seen = new Set<string>();
  for (const o of officialEdits(xml)) {
    const k = `${o.toUrn}|${o.toArticle}|${o.note}`;
    if (seen.has(k)) continue; seen.add(k);
    at(o.toUrn, o.toAnnex, o.toArticle).ordered += count(o.note);
  }
  const edits = readEdits(act);
  for (const e of edits) if (e.op?.t === 'repealAct' && !e.article)
    for (const g of [...groups.values()]) if (g.urn === e.target?.urn) g.edits.push({ ...e, article: g.id });
  for (const e of edits) if (e.target && e.article) {
    // An annex can be named more or less fully: "tabella A, parte III" for a document called "Tabella A".
    const id = e.place ? looseKey(e.article, e.place, [...groups.values()].filter(g => g.urn === e.target!.urn).map(g => g.id)) : e.article;
    const g = at(e.target.urn, e.target.annex, id);
    g.edits.push(e); g.book ||= e.target.annex;
  }
  for (const g of groups.values()) if (g.edits.length) {
    const days = g.edits.map(e => e.effective && e.effective > start.date ? e.effective : base).sort();
    g.first = days[0]!; g.last = days[days.length - 1]!;
  }
  return { act, start, groups: [...groups.values()] };
}

export async function scoreAct(n: Normattiva, key: ActKey): Promise<ActScore> {
  const { act, start, groups } = plan(await n.original(key), key.gu);
  const units: Unit[] = [];
  const cache = new Map<string, Act | 'missing' | 'later'>();
  const load = async (urn: string, date: string) => {
    const k = `${urn}@${date}`;
    if (!cache.has(k)) {
      let v: Act | 'missing' | 'later';
      try { v = parseAkn(await n.akn(await n.resolve(urn), date)); } catch (e) {
        if (e instanceof MissingError) v = 'missing'; else if (e instanceof NotCachedError) v = 'later'; else throw e;
      }
      cache.set(k, v);
    }
    return cache.get(k)!;
  };
  for (const g of groups) {
    const u: Unit = { act: act.urn, target: g.urn, annex: g.annex, article: g.id, date: g.last,
      ordered: Math.max(1, g.ordered), status: 'missed', flagged: true, reasons: [] };
    units.push(u);
    if (g.last > n.cutoff) { u.status = 'unscorable'; u.reasons = ['in vigore dopo la data limite']; continue; }
    const before = await load(g.urn, addDays(g.first, -1)), after = await load(g.urn, g.last);
    if (before === 'later' || after === 'later') { u.status = 'unscorable'; u.reasons = ['non ancora scaricato']; continue; }
    if (after === 'missing') { u.status = 'unscorable'; u.reasons = ['testo ufficiale non disponibile']; continue; }
    if (!g.edits.length) { u.reasons = ['modifica non letta']; continue; }
    // The text to change is chosen from the instruction alone; the editors' list only says what to compare it with.
    const from = before === 'missing' ? {} : isAnnexKey(g.id) ? findAnnex(before.articles, g.id) : findArticle(before.articles, g.book, g.id);
    const r = applyAll(from.article, g.edits);
    u.reasons = [...new Set([...(from.doubt?.startsWith('allegato non trovato') ? [] : [from.doubt ?? ''].filter(Boolean)), ...r.edits.flatMap(x => x.doubts)])];
    u.flagged = u.reasons.length > 0;
    const mine = canon(r.article), off = canon(pickArt(after, g.annex, g.id));
    if (mine && mine === off) u.status = 'exact';
    else { u.status = u.flagged ? 'wrong-flagged' : 'wrong-silent'; u.diff = firstDiff(mine, off); }
  }
  return { act: act.urn, start, units };
}

export function totals(scores: ActScore[]) {
  const us = scores.flatMap(s => s.units).filter(u => u.status !== 'unscorable');
  const sum = (f: (u: Unit) => boolean) => us.filter(f).reduce((s, u) => s + u.ordered, 0);
  const all = sum(() => true);
  return {
    acts: scores.length, articles: us.length, articlesExact: us.filter(u => u.status === 'exact').length,
    edits: all, exact: sum(u => u.status === 'exact'), flagged: sum(u => u.status === 'wrong-flagged' || u.status === 'missed'),
    silent: sum(u => u.status === 'wrong-silent'), exactButFlagged: sum(u => u.status === 'exact' && u.flagged),
  };
}
