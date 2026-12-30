import { findAnnex, findArticle, isAnnexKey, looseKey } from './annex.ts';
import { asPrinted, officialEdits, parseAkn } from './akn.ts';
import { applyAll } from './apply.ts';
import { canon, firstDiff, type Diff } from './compare.ts';
import { addDays, dayAt, type EditDate, type Start } from './dates.ts';
import { carried, readAll } from './coverage.ts';
import type { Edit } from './directives.ts';
import { datesOf, lastDayWritten, laterActs } from './later.ts';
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
  /** Exact also against the official text as the export prints it, before the repairs in the README. */
  printed?: boolean;
}
export interface ActScore { act: string; start: Start; units: Unit[] }

export const pickArt = (a: Act | undefined, annex: string, id: string): Article | undefined => {
  if (!a) return undefined;
  return isAnnexKey(id) ? findAnnex(a.articles, id).article : findArticle(a.articles, annex, id).article;
};
/** Edits named in one of the editors' notes: one for each "(con l'art. ...)". */
const count = (note: string) => Math.max(1, note.match(/\(con (?:l'|gli |il )/g)?.length ?? 1);

export interface Plan { act: Act; start: Start; groups: Group[]; /** First doubt the engine raised about each article, or about an act whose article it could not tell: `urn|article`, `urn|`. */ doubted: Map<string, string> }
export interface Group {
  urn: string; annex: string; id: string; ordered: number; edits: Edit[];
  /** First day any of these edits applies, and the first day all do. */
  first: string; last: string;
  /** The code or annex the instruction itself names, whatever the editors say. */
  book: string;
  /** Why each edit has its date, in the order of `edits`. */
  dates: EditDate[];
}
/**
 * An edit with its date and its doubts. While its event is awaited, the official text does not yet show
 * a repeal, an instruction that carries the condition itself, or what waits for a conversion law.
 */
function dated(e: Edit, d: EditDate): Edit {
  const wait = d.pending ? [`decorrenza da stabilire: «${d.pending}»`] : [], hold = d.pending && (/^repeal/.test(e.op?.t ?? '') || d.kind === 'istruzione' || /legge di conversione/i.test(d.pending));
  return { ...e, op: hold ? undefined : e.op, effective: d.date, doubts: [...wait, ...e.doubts, ...d.doubts] };
}
const note = (m: Map<string, string>, urn: string, article: string | undefined, why: string) => { const k = `${urn}|${article ?? ''}`; if (!m.has(k)) m.set(k, why); };
const doubtOn = (m: Map<string, string>, urn: string, article: string) => m.get(`${urn}|${article}`) ?? m.get(`${urn}|`);
/** What an act orders, by article: the editors' list joined with what the engine read. */
export function plan(xml: string, published: string, later: Act[] = [], given?: Start): Plan {
  const act = parseAkn(xml);
  act.published ||= published;
  const edits = readAll(act), { table, dates } = datesOf(act, edits, later, given), start = table.start, base = start.date;
  const when = new Map(edits.map((e, i) => [e.id, dates[i]!]));
  const groups = new Map<string, Group>();
  const at = (urn: string, annex: string, id: string) => {
    const k = `${urn}|${id}`;
    let g = groups.get(k); if (!g) groups.set(k, g = { urn, annex, id, ordered: 0, edits: [], first: base, last: base, book: '', dates: [] });
    g.annex ||= annex;
    return g;
  };
  const seen = new Set<string>();
  for (const o of officialEdits(xml)) {
    const k = `${o.toUrn}|${o.toArticle}|${o.note}`;
    if (seen.has(k)) continue; seen.add(k);
    at(o.toUrn, o.toAnnex, o.toArticle).ordered += count(o.note);
  }
  for (const e of edits) if (e.op?.t === 'repealAct' && !e.article || e.everywhere)
    for (const g of [...groups.values()]) if (g.urn === e.target?.urn) g.edits.push({ ...e, article: g.id });
  for (const e of edits) if (e.target && e.article) {
    // A mere doubt on an article nobody lists is no edit: counting it would add easy "exact" units.
    // An annex can be named more or less fully: "tabella A, parte III" for a document called "Tabella A".
    const id = e.place ? looseKey(e.article, e.place, [...groups.values()].filter(g => g.urn === e.target!.urn).map(g => g.id)) : e.article;
    if (!e.op && !groups.has(`${e.target.urn}|${id}`)) continue;
    const g = at(e.target.urn, e.target.annex, id);
    g.edits.push(e); g.book ||= e.target.annex || e.target.book || '';
  }
  for (const g of groups.values()) if (g.edits.length) {
    g.dates = g.edits.map(e => when.get(e.id)!);
    g.edits = g.edits.map((e, i) => dated(e, g.dates[i]!));
    const order = g.edits.map((_, i) => i).sort((a, b) => g.dates[a]!.date.localeCompare(g.dates[b]!.date) || a - b);
    g.edits = order.map(i => g.edits[i]!); g.dates = order.map(i => g.dates[i]!);
    const days = g.dates.map(d => d.date);
    g.first = days[0]!; g.last = days[days.length - 1]!;
  }
  const doubted = new Map<string, string>();
  for (const e of edits) if (e.target && !e.op && e.doubts.length) note(doubted, e.target.urn, e.article, e.doubts[0]!);
  return { act, start, groups: [...groups.values()], doubted };
}

/** `plan`, with what other acts say about the dates of this one. */
export async function planned(n: Normattiva, key: ActKey): Promise<Plan> {
  const xml = await n.original(key);
  let p = plan(xml, key.gu), given: Start | undefined;
  const r = p.start.refers;
  if (r) {
    try { given = dayAt(parseAkn(await n.akn(await n.resolve(r.urn), key.gu)), r); } catch (e) { if (!(e instanceof MissingError || e instanceof NotCachedError)) throw e; }
    given ??= lastDayWritten(r, await laterActs(n, { urn: r.urn, published: `${/:(\d{4})/.exec(r.urn)?.[1] ?? key.gu.slice(0, 4)}-01-01` }, key.gu));
    if (given) p = plan(xml, key.gu, [], given);
  }
  // Only an act with edits still to come can have its dates moved.
  if (p.groups.some(g => g.dates.some(d => d.pending || d.date > p.start.date))) p = plan(xml, key.gu, await laterActs(n, p.act), given);
  return p;
}
export async function scoreAct(n: Normattiva, key: ActKey): Promise<ActScore> {
  const { act, start, groups, doubted } = await planned(n, key);
  const units: Unit[] = [];
  const cache = new Map<string, Act | 'missing' | 'later'>();
  const ids = new Map<string, Set<string>>();
  for (const g of groups) (ids.get(g.urn) ?? ids.set(g.urn, new Set()).get(g.urn)!).add(g.id);
  const load = async (urn: string, date: string) => {
    const k = `${urn}@${date}`;
    if (!cache.has(k)) {
      let v: Act | 'missing' | 'later';
      try { v = parseAkn(await n.akn(await n.resolve(urn), date), ids.get(urn)); } catch (e) {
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
    for (const f of carried(g.edits, () => amended)) if (f.target) note(doubted, f.target.urn, f.article, f.why);
    if (before === 'later' || after === 'later') { u.status = 'unscorable'; u.reasons = ['non ancora scaricato']; continue; }
    if (after === 'missing') { u.status = 'unscorable'; u.reasons = ['testo ufficiale non disponibile']; continue; }
    if (!g.edits.length) {
      // On publication day there is no editors' list, so a miss is flagged only if the engine itself sent a person there.
      const own = doubtOn(doubted, g.urn, g.id);
      u.flagged = !!own; u.reasons = [own ?? 'modifica non letta']; continue;
    }
    // The text to change is chosen from the instruction alone; the editors' list only says what to compare it with.
    const from = before === 'missing' ? {} : isAnnexKey(g.id) ? findAnnex(before.articles, g.id) : findArticle(before.articles, g.book, g.id);
    const old = before === 'missing' ? undefined : pickArt(before, g.annex, g.id), r = applyAll(from.article, g.edits);
    u.reasons = [...new Set([...(from.doubt && !from.doubt.startsWith('allegato non trovato') ? [from.doubt] : []), ...r.edits.flatMap(x => x.doubts)])];
    u.flagged = u.reasons.length > 0;
    if (g.edits.every(e => !e.op)) u.onlyDoubt = true;
    const mine = canon(r.article), off = canon(pickArt(after, g.annex, g.id));
    // The official text of the day before already had the edit: matching it proves nothing, and our date is in doubt.
    if (mine && mine === off && canon(old) === off) u.status = 'unproven';
    else if (mine && mine === off) {
      u.status = 'exact';
      const o = pickArt(after, g.annex, g.id), bare = o && asPrinted.get(o)?.();
      u.printed = !bare || canon(bare) === mine;
    }
    else { u.status = u.flagged ? 'wrong-flagged' : 'wrong-silent'; u.diff = firstDiff(mine, off); }
  }
  // An edit may have to be carried into an act whose units were already looked at.
  for (const u of units) if (u.status === 'missed' && !u.flagged) { const d = doubtOn(doubted, u.target, u.article); if (d) { u.flagged = true; u.reasons = [d]; } }
  return { act: act.urn, start, units };
}

export function totals(scores: ActScore[]) {
  const us = scores.flatMap(s => s.units).filter(u => u.status !== 'unscorable');
  const sum = (f: (u: Unit) => boolean) => us.filter(f).reduce((s, u) => s + u.ordered, 0);
  const all = sum(() => true);
  return {
    acts: scores.length, articles: us.length, articlesExact: us.filter(u => u.status === 'exact').length,
    edits: all, exact: sum(u => u.status === 'exact'), exactAsPrinted: sum(u => u.status === 'exact' && !!u.printed), flagged: sum(u => u.flagged && u.status !== 'exact'),
    /** Never read, and nothing told a person to look: only the editors' list reveals them. */
    unseen: sum(u => u.status === 'missed' && !u.flagged),
    silent: sum(u => u.status === 'wrong-silent'), unproven: sum(u => u.status === 'unproven' && !u.flagged), exactButFlagged: sum(u => u.status === 'exact' && u.flagged),
  };
}
