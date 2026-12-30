import { officialEdits, parseAkn } from './akn.ts';
import { applyAll } from './apply.ts';
import { canon, firstDiff, type Diff } from './compare.ts';
import { addDays, entryIntoForce, type Start } from './dates.ts';
import { carried, readAll } from './coverage.ts';
import type { Edit } from './directives.ts';
import { MissingError, NotCachedError, type ActKey, type Normattiva } from './fetcher.ts';
import type { Act, Article } from './model.ts';

export interface Unit {
  act: string; target: string; annex: string; article: string; date: string;
  /** Edits the editors list for this article; at least one. */
  ordered: number;
  status: 'exact' | 'wrong-flagged' | 'wrong-silent' | 'missed' | 'unproven' | 'unscorable';
  flagged: boolean; reasons: string[]; diff?: Diff;
  /** The engine changed nothing and only asks a person to look. Such a unit is "exact" when the official text did not change either. */
  onlyDoubt?: boolean;
}
export interface ActScore { act: string; start: Start; units: Unit[] }

export const pickArt = (a: Act | undefined, annex: string, id: string): Article | undefined => {
  if (!a) return undefined;
  const c = a.articles.filter(x => x.id === id);
  return c.find(x => annex ? x.annex.toUpperCase().startsWith(annex.toUpperCase()) : !x.annex) ?? (c.length === 1 ? c[0] : undefined);
};
/** Edits named in one of the editors' notes: one for each "(con l'art. ...)". */
const count = (note: string) => Math.max(1, note.match(/\(con (?:l'|gli |il )/g)?.length ?? 1);

export interface Plan { act: Act; start: Start; groups: Group[]; /** First doubt the engine raised about each act it could name. */ doubted: Map<string, string> }
export interface Group {
  urn: string; annex: string; id: string; ordered: number; edits: Edit[];
  /** First day any of these edits applies, and the first day all do. */
  first: string; last: string;
}
/** What an act orders, by article: the editors' list joined with what the engine read. */
export function plan(xml: string, published: string): Plan {
  const act = parseAkn(xml);
  act.published ||= published;
  const start = entryIntoForce(act), base = start.effect ?? start.date;
  const groups = new Map<string, Group>();
  const at = (urn: string, annex: string, id: string) => {
    const k = `${urn}|${id}`;
    let g = groups.get(k); if (!g) groups.set(k, g = { urn, annex, id, ordered: 0, edits: [], first: base, last: base });
    g.annex ||= annex;
    return g;
  };
  const seen = new Set<string>();
  for (const o of officialEdits(xml)) {
    const k = `${o.toUrn}|${o.toArticle}|${o.note}`;
    if (seen.has(k)) continue; seen.add(k);
    at(o.toUrn, o.toAnnex, o.toArticle).ordered += count(o.note);
  }
  const edits = readAll(act);
  for (const e of edits) if (e.op?.t === 'repealAct' || e.everywhere)
    for (const g of [...groups.values()]) if (g.urn === e.target?.urn) g.edits.push({ ...e, article: g.id });
  for (const e of edits) if (e.target && e.article) {
    // A mere doubt on an article nobody lists is no edit: counting it would add easy "exact" units.
    if (!e.op && !groups.has(`${e.target.urn}|${e.article}`)) continue;
    at(e.target.urn, e.target.annex, e.article).edits.push(e);
  }
  for (const g of groups.values()) if (g.edits.length) {
    const days = g.edits.map(e => e.effective && e.effective > start.date ? e.effective : base).sort();
    g.first = days[0]!; g.last = days[days.length - 1]!;
  }
  const doubted = new Map<string, string>();
  for (const e of edits) if (e.target && !e.op && e.doubts.length && !doubted.has(e.target.urn)) doubted.set(e.target.urn, e.doubts[0]!);
  return { act, start, groups: [...groups.values()], doubted };
}

export async function scoreAct(n: Normattiva, key: ActKey): Promise<ActScore> {
  const { act, start, groups, doubted } = plan(await n.original(key), key.gu);
  const units: Unit[] = [];
  const cache = new Map<string, Act | 'missing' | 'later'>();
  const load = async (urn: string, date: string) => {
    const k = `${urn}@${date}`;
    if (!cache.has(k)) {
      let v: Act | 'missing' | 'later';
      try { v = parseAkn(await n.akn(await n.resolve(urn), date)); } catch (e) {
        if (e instanceof MissingError) v = 'missing'; else if (e instanceof NotCachedError) v = 'later'; else throw e;
      }
      // Budget laws are large: keep only the few texts in use.
      if (cache.size >= 6) cache.delete(cache.keys().next().value!);
      cache.set(k, v);
    }
    return cache.get(k)!;
  };
  const published = new Map<string, Act | undefined>();
  const first = async (urn: string) => {
    if (!published.has(urn)) {
      let v: Act | undefined;
      try { v = parseAkn(await n.original(await n.resolve(urn))); } catch (e) { if (!(e instanceof MissingError || e instanceof NotCachedError)) throw e; }
      published.set(urn, v);
    }
    return published.get(urn);
  };
  groups.sort((a, b) => a.urn < b.urn ? -1 : a.urn > b.urn ? 1 : 0);
  for (const g of groups) {
    const u: Unit = { act: act.urn, target: g.urn, annex: g.annex, article: g.id, date: g.last,
      ordered: Math.max(1, g.ordered), status: 'missed', flagged: true, reasons: [] };
    units.push(u);
    if (g.last > n.cutoff) { u.status = 'unscorable'; u.reasons = ['in vigore dopo la data limite']; continue; }
    const before = await load(g.urn, addDays(g.first, -1)), after = await load(g.urn, g.last);
    // An amending act not yet in force has no text for the day before: what it orders is read as published.
    const amended = typeof before === 'object' ? before : g.edits.length && before === 'missing' ? await first(g.urn) : undefined;
    for (const f of carried(g.edits, () => amended)) if (f.target && !doubted.has(f.target.urn)) doubted.set(f.target.urn, f.why);
    if (before === 'later' || after === 'later') { u.status = 'unscorable'; u.reasons = ['non ancora scaricato']; continue; }
    if (after === 'missing') { u.status = 'unscorable'; u.reasons = ['testo ufficiale non disponibile']; continue; }
    if (!g.edits.length) {
      // On publication day there is no editors' list, so a miss is flagged only if the engine itself doubted something about that act.
      const own = doubted.get(g.urn);
      u.flagged = !!own; u.reasons = [own ?? 'modifica non letta']; continue;
    }
    const old = before === 'missing' ? undefined : pickArt(before, g.annex, g.id), r = applyAll(old, g.edits);
    u.reasons = [...new Set(r.edits.flatMap(x => x.doubts))];
    u.flagged = u.reasons.length > 0;
    if (g.edits.every(e => !e.op)) u.onlyDoubt = true;
    const mine = canon(r.article), off = canon(pickArt(after, g.annex, g.id));
    // The official text of the day before already had the edit: matching it proves nothing, and our date is in doubt.
    if (mine && mine === off && canon(old) === off) u.status = 'unproven';
    else if (mine && mine === off) u.status = 'exact';
    else { u.status = u.flagged ? 'wrong-flagged' : 'wrong-silent'; u.diff = firstDiff(mine, off); }
  }
  // An edit may have to be carried into an act whose units were already looked at.
  for (const u of units) if (u.status === 'missed' && !u.flagged && doubted.has(u.target)) { u.flagged = true; u.reasons = [doubted.get(u.target)!]; }
  return { act: act.urn, start, units };
}

export function totals(scores: ActScore[]) {
  const us = scores.flatMap(s => s.units).filter(u => u.status !== 'unscorable');
  const sum = (f: (u: Unit) => boolean) => us.filter(f).reduce((s, u) => s + u.ordered, 0);
  const all = sum(() => true);
  return {
    acts: scores.length, articles: us.length, articlesExact: us.filter(u => u.status === 'exact').length,
    edits: all, exact: sum(u => u.status === 'exact'), flagged: sum(u => u.flagged && (u.status === 'wrong-flagged' || u.status === 'missed')),
    /** Never read, and nothing told a person to look: only the editors' list reveals them. */
    unseen: sum(u => u.status === 'missed' && !u.flagged),
    silent: sum(u => u.status === 'wrong-silent'), unproven: sum(u => u.status === 'unproven'), exactButFlagged: sum(u => u.status === 'exact' && u.flagged),
  };
}
