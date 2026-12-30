import { findAnnex, findArticle, isAnnexKey, looseKey } from './annex.ts';
import { asPrinted, officialEdits, parseAkn, type OfficialEdit } from './akn.ts';
import { applyAll } from './apply.ts';
import { canon, firstDiff, type Diff } from './compare.ts';
import { carry, conversionOf, convert, eve, readConversion, replay, sameAct, turns, type Conversion, type Turn } from './conversion.ts';
import { carried, readAll } from './coverage.ts';
import { addDays, dayAt, lapseDay, type EditDate, type Start, type Turned } from './dates.ts';
import type { Edit } from './directives.ts';
import { datesOf, lastDayWritten, laterActs } from './later.ts';
import { editorOnly } from './editor.ts';
import { asShown, type Quoted } from './shown.ts';
import { MissingError, NotCachedError, type ActKey, type Normattiva } from './fetcher.ts';
import type { Act, Article } from './model.ts';
import { share, type Days } from './same-day.ts';

export interface Unit {
  act: string; target: string; annex: string; article: string; date: string;
  /** What this unit checks. `lapse` units are reported but are in no editors' list, so they carry no weight. */
  kind: 'edit' | 'decree' | 'conversion' | 'lapse';
  /** Edits the editors list for this article; at least one, unless `whole`. */
  ordered: number;
  /** How many of `ordered` come from an editors' list. The rest are edits that only the engine reads. */
  listed: number;
  /** Part of the repeal of a whole act, which counts as one edit however many articles it has. */
  whole?: boolean;
  /** `unproven`: right, but the official text was already the same the day before, so it proves nothing. */
  status: 'exact' | 'unproven' | 'wrong-flagged' | 'wrong-silent' | 'missed' | 'unscorable';
  flagged: boolean; reasons: string[]; diff?: Diff;
  /** For an edit the engine did not read: did the official text change that day? Often only an editors' note was added. */
  moved?: boolean;
  /** Wrong only in punctuation or spacing that no edit of the act touches. */
  editorOnly?: boolean;
  /** The engine changed nothing and only asks a person to look. */
  onlyDoubt?: boolean;
  /** Right once the marks that Normattiva drops or adds around new text are levelled on both sides. Alone, it does not make a unit exact. */
  level?: boolean;
  /** The texts compared, only when asked for: they are long. */
  trace?: Trace;
}
export interface Trace { title: string; before: string; /** Clean text, for people to read. */ mine: string; /** The same as Normattiva would show it. */ shown: string; official: string; edits: { edit: Edit; ok: boolean; doubts: string[] }[] }
export interface ActScore {
  act: string; start: Start; units: Unit[];
  /** Entries of the editors' lists for this act that are not counted here, by reason. */
  left: Record<string, number>;
}

export const pickArt = (a: Act | undefined, annex: string, id: string): Article | undefined => {
  if (!a) return undefined;
  return isAnnexKey(id) ? findAnnex(a.articles, id).article : findArticle(a.articles, annex, id).article;
};

/** The text an edit starts from, chosen from the instruction alone: the editors' list only says what to compare it with. */
export function source(a: Act | string, book: string, id: string): { article?: Article; doubts: string[] } {
  if (typeof a === 'string') return { doubts: [] };
  const f = isAnnexKey(id) ? findAnnex(a.articles, id) : findArticle(a.articles, book, id);
  return { ...(f.article ? { article: f.article } : {}), doubts: f.doubt && !f.doubt.startsWith('allegato non trovato') ? [f.doubt] : [] };
}

/** The edits in one editors' note: one for each "(con l'art. ...)", sorted by what it says. */
export interface Note { edits: number; whole: boolean; pointer: number; provision: number; sameRepeal: number; converted: boolean; onDecree: boolean;
  /** Among `edits`, those whose source is not in the decree-law as published: the conversion added it. */
  added: number }
const CHANGE = /\b(?:modific\w*|modica|introdu?zion\w*|abrogazion\w*|sostituzion\w*|soppression\w*|inseriment\w*|aggiunt\w*|proroga)\b/i;
export function readNote(note: string, from?: Act): Note {
  const cut = note.split(/(?=\(con (?:l'|gli |il |le |la )?)/), segs = cut.length > 1 ? cut.slice(1) : cut, lead = cut.length > 1 ? cut[0]! : '';
  const out: Note = { edits: 0, whole: false, pointer: 0, provision: 0, sameRepeal: 0, added: 0,
    // "convertito ... dalla L. X" before "nel modificare" speaks of this decree-law; after it, of the act it amends.
    converted: /^[\s,]*convertit[oa]\b/i.test(lead), onDecree: /\bdi conversione\b/i.test(lead) };
  const source = (s: string) => /^\(con (?:l'|gli |il |le |la )?(?:artt?\.?|articol[oi]) ?(\S+?)[,)]/i.exec(s)?.[1];
  const repeal = segs.find(s => /intero provvedimento/i.test(s));
  for (const s of segs) {
    const body = s.replace(/^\(con [^)]*\)+(?:\s*\))*\s*/, '');
    if (/^la conversione\b/i.test(body)) out.pointer++;
    else if (/intero provvedimento/i.test(s)) out.whole = true;
    else if (repeal && source(s) === source(repeal)) out.sameRepeal++;
    // "che «...»": a provision recorded for the reader, unless it rewrites a heading or the text itself.
    else if (/^che\b/i.test(body) && !CHANGE.test(body.split(/["«]/)[0]!) && !/\b(?:sostituit|soppress|inserit|aggiunt)[aeio]\b|sono apportate/i.test(body)) out.provision++;
    else { out.edits++; if (from && absent(from, s)) out.added++; }
  }
  return out;
}
/** "(con l'art. 5, comma 2-bis)" when the act has no such comma. In doubt, it has it. */
function absent(act: Act, seg: string): boolean {
  const m = /^\(con (?:l'|gli |il |le |la )?(?:artt?\.?|articol[oi]) ?(\d+(?:-\w+)?)(?:, comma (\d+(?:-\w+)?(?:\.\d+)?))?/i.exec(seg);
  if (!m) return false;
  const a = act.articles.find(x => !x.annex && x.id === m[1]);
  if (!a) return m[1]!.includes('-');
  const nums = a.nodes.filter(n => n.kind === 'comma' && n.num).map(n => n.num), c = m[2];
  // A plain number inside the range may only be a comma badly read; a suffix, or a number past the last, is new.
  return !!c && nums.length > 0 && !nums.includes(c) && (/[-.]/.test(c) || +c > Math.max(...nums.map(x => parseInt(x))));
}
export const LEFT = {
  pointer: 'richiamo della conversione, contato con la nota del decreto-legge',
  provision: 'nota che riporta una disposizione, senza modifica del testo',
  repeal: 'ripetizione dell\'abrogazione dell\'intero atto, contata una volta',
  converted: 'modifica introdotta dalla conversione, contata con la legge di conversione',
  neverInForce: 'modifica con effetto dopo la conversione, contata con la legge di conversione',
  late: 'convertito dopo la data limite',
};
type Left = Record<string, number>;
const leave = (l: Left, why: string, n: number) => { if (n) l[why] = (l[why] ?? 0) + n; };

/** Day from which a decree-law's conversion applies, from Normattiva's front matter or the editors' notes. Used only to score. */
export function convertedOn(act: Act, notes: { note: string }[] = []): string | undefined {
  const said = [act.fate ?? '', ...notes.filter(o => readNote(o.note).converted).map(o => o.note)];
  for (const t of said) { const d = conversionDay(t); if (d) return d; }
  return undefined;
}
function conversionDay(t: string): string | undefined {
  const m = /convertit[oa],?(?: con modificazioni,?| senza modificazioni,?)? dalla (?:L\.|legge)[^(]*\((?:in|nella)[^)]*?(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(t);
  return m ? addDays(`${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`, 1) : undefined;
}
/** The editors' list without repetitions. */
function listOf(xml: string, from?: Act): (OfficialEdit & { n: Note })[] {
  const seen = new Set<string>();
  return officialEdits(xml).filter(o => { const k = `${o.toUrn}|${o.toArticle}|${o.note}`; return seen.has(k) ? false : (seen.add(k), true); })
    .map(o => ({ ...o, n: readNote(o.note, from) }));
}

export interface Group {
  urn: string; annex: string; id: string; ordered: number; edits: Edit[];
  /** The editors list the repeal of the whole act. */
  whole?: boolean;
  /** First day any of these edits applies, and the first day all do. */
  first: string; last: string;
  /** The code or annex the instruction itself names, whatever the editors say. */
  book: string;
  /** Why each edit has its date, in the order of `edits`. */
  dates: EditDate[];
}
export interface Plan { act: Act; start: Start; groups: Group[]; left: Left; /** First doubt the engine raised about each article, or about an act whose article it could not tell: `urn|article`, `urn|`. */ doubted: Map<string, string> }
const note = (m: Map<string, string>, urn: string, article: string | undefined, why: string) => { const k = `${sameAct(urn)}|${article ?? ''}`; if (!m.has(k)) m.set(k, why); };
/** On publication day there is no editors' list, so a miss is flagged only if the engine itself sent a person to that article, or to that act. */
const doubtOn = (m: Map<string, string>, urn: string, article: string) => m.get(`${sameAct(urn)}|${article}`) ?? m.get(`${sameAct(urn)}|`);
function doubtsBy(edits: Edit[]): Map<string, string> {
  const m = new Map<string, string>();
  for (const e of edits) if (e.target && !e.op && e.doubts.length) note(m, e.target.urn, e.article, e.doubts[0]!);
  return m;
}
const forConversion = (d: EditDate) => /legge di conversione/i.test(d.pending ?? '');
/**
 * An edit with its date and its doubts. While its event is awaited, the official text does not yet show
 * a repeal, an instruction that carries the condition itself, or what waits for a conversion law.
 */
function dated(e: Edit, d: EditDate): Edit {
  const wait = d.pending ? [`decorrenza da stabilire: «${d.pending}»`] : [], hold = d.pending && (/^repeal/.test(e.op?.t ?? '') || d.kind === 'istruzione' || forConversion(d));
  return { ...e, op: hold ? undefined : e.op, effective: d.date, doubts: [...wait, ...e.doubts, ...d.doubts] };
}
const unread = (u: Unit, own: string | undefined) => { u.flagged = !!own; u.reasons = [own ?? 'modifica non letta']; };
/** What an act orders, by article: the editors' list joined with what the engine read. */
export function plan(xml: string, published: string, later: Act[] = [], given?: Start): Plan {
  const act = parseAkn(xml);
  act.published ||= published;
  const edits = readAll(act), { table, dates } = datesOf(act, edits, later, given), start = table.start, base = start.date, left: Left = {};
  const when = new Map(edits.map((e, i) => [e.id, dates[i]!]));
  const groups = new Map<string, Group>();
  const at = (urn: string, annex: string, id: string) => {
    const k = `${sameAct(urn)}|${id}`;
    let g = groups.get(k); if (!g) groups.set(k, g = { urn, annex, id, ordered: 0, edits: [], first: base, last: base, book: '', dates: [] });
    g.annex ||= annex;
    return g;
  };
  const law = conversionOf(act);
  const turned = /decreto\.legge/.test(act.type || act.urn) && !!convertedOn(act, officialEdits(xml));
  for (const o of listOf(xml, turned ? act : undefined)) {
    leave(left, LEFT.provision, o.n.provision); leave(left, LEFT.repeal, o.n.sameRepeal); leave(left, LEFT.pointer, o.n.pointer);
    // The conversion law's own changes to its decree-law are scored by scoreConversion.
    if (law && sameAct(o.toUrn) === sameAct(law.urn)) continue;
    if (o.n.converted) { leave(left, LEFT.converted, o.n.edits); continue; }
    if (!o.n.edits && !o.n.whole) continue;
    leave(left, LEFT.converted, o.n.added);
    if (o.n.added && o.n.added === o.n.edits && !o.n.whole) continue;
    const g = at(o.toUrn, o.toAnnex, o.toArticle);
    g.ordered += o.n.edits - o.n.added; g.whole ||= o.n.whole;
  }
  for (const e of edits) if (e.op?.t === 'repealAct' && !e.article || e.everywhere) {
    const hit = [...groups.values()].filter(g => e.target && sameAct(g.urn) === sameAct(e.target.urn));
    for (const g of hit) g.edits.push({ ...e, article: g.id });
  }
  for (const e of edits) if (e.target && e.article && !(law && sameAct(e.target.urn) === sameAct(law.urn))) {
    // A mere doubt on an article nobody lists is no edit: counting it would add easy "exact" units.
    // An annex can be named more or less fully: "tabella A, parte III" for a document called "Tabella A".
    const id = e.place ? looseKey(e.article, e.place, [...groups.values()].filter(g => sameAct(g.urn) === sameAct(e.target!.urn)).map(g => g.id)) : e.article;
    if (!e.op && !groups.has(`${sameAct(e.target.urn)}|${id}`)) continue;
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
  return { act, start, groups: [...groups.values()], left, doubted: doubtsBy(edits) };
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

type Text = Act | 'missing' | 'later';
type Load = (urn: string, date: string) => Promise<Text>;
/** `only` names the articles needed of an act, when nothing else of it will be read. */
export function loader(n: Normattiva, only?: Map<string, Set<string>>): Load {
  const cache = new Map<string, Text>();
  return async (urn, date) => {
    const k = `${urn}@${date}`;
    const have = cache.get(k);
    if (have) { cache.delete(k); cache.set(k, have); return have; }
    let v: Text;
    try { v = parseAkn(await n.akn(await n.resolve(urn), date), only?.get(urn)); } catch (e) {
      if (e instanceof MissingError) v = 'missing'; else if (e instanceof NotCachedError) v = 'later'; else throw e;
    }
    // Budget laws are large: keep only the few texts in use.
    if (cache.size >= 8) cache.delete(cache.keys().next().value!);
    cache.set(k, v);
    return v;
  };
}
const LATER = 'non ancora scaricato', NONE = 'testo ufficiale non disponibile', PAST = 'in vigore dopo la data limite', HOLE = 'testo ufficiale incompleto nell\'esportazione XML';
const off = (u: Unit, why: string) => { u.status = 'unscorable'; u.reasons = [why]; return u; };
/** The official article as Normattiva shows it, with nothing levelled. */
const printed = (a: Article | undefined): Article | undefined => a && (asPrinted.get(a)?.()?.article ?? a);
/** The engine's article as Normattiva would show it. An article that comes out unchanged has no new version, and keeps its marks. */
const render = (before: Article | undefined, mine: Article | undefined, edits: Quoted[]) => canon(before && canon(mine) === canon(before) ? printed(before) : asShown(before, mine, edits));
/** Compare the engine's article with the official one, both as Normattiva shows them. `start` is the text the edits begin from. */
export function judge(u: Unit, before: Article | undefined, mine: Article | undefined, official: Article | undefined, doubts: string[], edits: Quoted[] = [], start = before) {
  // Decided before looking at the result, so that it cannot favour either side.
  if (official?.incomplete) return off(u, HOLE);
  u.reasons = [...new Set(doubts)]; u.flagged = u.reasons.length > 0;
  const m = canon(mine), o = canon(official), was = canon(before), shown = render(start, mine, edits), seen = canon(printed(official));
  if (m && m === o && was !== o) u.level = true;
  if (m && shown === seen) u.status = was === o ? 'unproven' : 'exact';
  else {
    u.status = u.flagged ? 'wrong-flagged' : 'wrong-silent'; u.diff = firstDiff(shown, seen);
    if (editorOnly(was, m, o)) u.editorOnly = true;
  }
  return u;
}

/** Keep the texts behind a unit, in place of a second reading elsewhere. */
type Keep = (u: Unit, after: Text, before: Article | undefined, mine: Article | undefined, edits: Trace['edits'], quoted?: Quoted[]) => void;
export async function scoreAct(n: Normattiva, key: ActKey, texts = false, days?: Days): Promise<ActScore> {
  const keep: Keep = (u, after, before, mine, edits, quoted = edits) => {
    if (texts && typeof after !== 'string') u.trace = { title: after.title, before: canon(before), mine: canon(mine), shown: render(before, mine, quoted), official: canon(printed(pickArt(after, u.annex, u.article))), edits };
  };
  const { act, start, groups, left, doubted } = await planned(n, key);
  const law = conversionOf(act), units: Unit[] = [], ids = new Map<string, Set<string>>();
  for (const g of groups) (ids.get(g.urn) ?? ids.set(g.urn, new Set()).get(g.urn)!).add(g.id);
  const decree = /decreto\.legge/.test(act.type || act.urn);
  // A conversion, or a decree-law that lapses, needs other articles too.
  const load = loader(n, law || decree ? undefined : ids);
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
  const turned = decree ? convertedOn(act, officialEdits(await n.original(key))) : undefined;
  if (turned && turned > n.cutoff && left[LEFT.converted]) { left[LEFT.late] = left[LEFT.converted]!; delete left[LEFT.converted]; }
  for (const g of groups) {
    // Deferred past the conversion, or waiting for it: the text first published never took effect.
    if (turned && turned <= n.cutoff && (g.last >= turned || g.dates.some(forConversion))) { leave(left, LEFT.neverInForce, g.ordered); continue; }
    const whole = g.whole || g.edits.some(e => e.op?.t === 'repealAct');
    const u: Unit = { act: act.urn, kind: 'edit', target: g.urn, annex: g.annex, article: g.id, date: g.last,
      ordered: whole ? g.ordered : Math.max(1, g.ordered), listed: g.ordered, status: 'missed', flagged: true, reasons: [], ...(whole ? { whole } : {}) };
    units.push(u);
    if (g.last > n.cutoff) { off(u, PAST); continue; }
    const before = await load(g.urn, addDays(g.first, -1)), after = await load(g.urn, g.last);
    // An amending act not yet in force has no text for the day before: what it orders is read as published.
    const amended = typeof before === 'object' ? before : g.edits.length && before === 'missing' ? await first(g.urn) : undefined;
    for (const f of carried(g.edits, () => amended)) if (f.target) note(doubted, f.target.urn, f.article, f.why);
    if (before === 'later' || after === 'later') { off(u, LATER); continue; }
    if (after === 'missing') { off(u, NONE); continue; }
    const b = before === 'missing' ? undefined : pickArt(before, g.annex, g.id);
    if (!g.edits.length) { keep(u, after, b, b, []); unread(u, doubtOn(doubted, g.urn, g.id)); u.moved = before === 'missing' || canon(pickArt(before, g.annex, g.id)) !== canon(pickArt(after, g.annex, g.id)); continue; }
    if (g.edits.every(e => !e.op)) u.onlyDoubt = true;
    const from = source(before, g.book, g.id), r = applyAll(from.article, g.edits); keep(u, after, from.article, r.article, r.edits);
    const official = pickArt(after, g.annex, g.id);
    judge(u, b, r.article, official, [...from.doubts, ...r.edits.flatMap(x => x.doubts)], r.edits, from.article);
    if (days && !whole && g.first === g.last) share(days, { unit: u, order: `${key.gu} ${key.code}`, from: from.article, before: b, official, edits: g.edits });
  }
  // An edit may have to be carried into an act whose units were already looked at.
  recheck(units, doubted);
  if (law) await scoreConversion(n, act, law, start, await n.original(key), load, units, left, keep);
  else if (decree && !turned) await scoreLapse(n, act, load, units);
  return { act: act.urn, start, units, left };
}

const recheck = (units: Unit[], doubted: Map<string, string>) => { for (const u of units) if (u.status === 'missed' && !u.flagged) { const d = doubtOn(doubted, u.target, u.article); if (d) unread(u, d); } };
/** What an act orders, each edit with its day. */
function dayed(act: Act, later: Act[] = [], turned?: Turned): { edits: Edit[]; raw: Edit[]; base: string; open: boolean } {
  const raw = readAll(act), { table, dates } = datesOf(act, raw, later, undefined, turned), base = table.start.date;
  return { raw, base, edits: raw.map((e, i) => dated(e, dates[i]!)), open: dates.some(d => d.pending || d.date > (turned?.inForce ?? base)) };
}
const bare = (a: Article | undefined) => canon(a).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const effect = (e: Edit, base: string) => e.effective && e.effective > base ? e.effective : base;
/** Texts that scoring a conversion needs, and the acts whose edits it undoes. */
async function conversionPlan(n: Normattiva, act: Act, law: Conversion, start: Start, load: Load) {
  const day = start.date, dlKey = await n.resolve(law.urn), dlXml = await n.original(dlKey), dl = parseAkn(dlXml);
  dl.published ||= dlKey.gu;
  const served = await load(law.urn, addDays(day, -1)), prev = served === 'later' ? served : eve(served === 'missing' ? undefined : served, dl), next = await load(law.urn, day);
  // The conversion law is now published: what waited for it has a day.
  const turned: Turned = { published: act.published, inForce: day }, was = dayed(dl, [], turned), base = was.base;
  const done = prev === 'later' ? undefined : convert(prev, law.amended ? readConversion(act, law.urn) : []);
  const map = new Map<string, Turn & { undo: { e: Edit; day: string }[] }>();
  let now: ReturnType<typeof dayed> | undefined;
  if (done) {
    now = dayed(done.act, [], turned);
    if (now.open) now = dayed(done.act, (await laterActs(n, dl)).filter(l => l.published > act.published && sameAct(l.urn) !== sameAct(act.urn)), turned);
  }
  // An edit that starts on the day of the conversion, or after, is made then even if its words did not change.
  if (done) for (const t of turns(dl, done, { was: was.edits, now: now!.edits })) map.set(`${sameAct(t.urn)}|${t.id}`, { ...t, altered: t.altered || t.now.some(e => e.op && effect(e, base) >= day), undo: t.was.map(e => ({ e, day: effect(e, base) })).filter(x => x.day < day) });
  // Decree-laws dropped by the same law lose their edits from the start.
  for (const d of law.dropped) {
    let xml: string; const k = await n.resolve(d.urn);
    xml = await n.original(k);
    const a = parseAkn(xml); a.published ||= k.gu; const ds = dayed(a), db = ds.base;
    for (const e of ds.edits) if (e.target && e.article && (!d.articles || d.articles.includes(e.from.article))) {
      const key = `${sameAct(e.target.urn)}|${e.article}`, on = effect(e, db); if (on >= day) continue;
      let t = map.get(key); if (!t) map.set(key, t = { urn: e.target.urn, annex: e.target.annex, id: e.article, was: [], now: [], altered: true, doubts: [], undo: [] });
      t.altered = true; t.undo.push({ e, day: on });
    }
  }
  return { day, dl, dlXml, base, prev, next, done, map, doubted: doubtsBy(now?.raw ?? []) };
}

/** What a conversion writes into another law: edits the decree-law had not made in the same words, and units the conversion law adds to its quotations. */
function quotedBy(log: Trace['edits'], t: Turn, decree: Quoted[]): Quoted[] {
  const key = (e: Edit) => JSON.stringify([e.path, e.op]), was = new Set(t.was.map(key)), from = new Set(t.now.map(e => e.from.article));
  return [...log.filter(l => !was.has(key(l.edit))).map(l => ({ ...l, again: t.was.length > 0 })),
    ...decree.filter(l => from.has((l.edit as Edit).article ?? '') && (l.edit.op?.t === 'insertUnit' && l.edit.op.kind !== 'article' || l.edit.op?.t === 'replaceUnit' && l.edit.op.units[0]!.kind !== 'article'))];
}
type Tried = Trace['edits'];
/** The article after the conversion, from the text in force the day before, with what is not certain. */
function onEve(t: Turn & { undo: { e: Edit; day: string }[] }, undone: Tried, made: Tried, alone: Article | undefined, now: Article | undefined, mine: Article | undefined, seen: Article | undefined): { article?: Article; doubts: string[] } {
  const all = made.flatMap(x => x.doubts);
  if (canon(alone) === canon(now)) return { doubts: all };
  if (!alone || !now || !mine) return { doubts: [...all, 'articolo modificato da un altro atto prima della conversione'] };
  const r = carry(alone, now, mine), doubts: string[] = [];
  // An edit that the conversion left as it was is already in the text in force: how the engine made it does not matter.
  const sig = (e: Edit) => JSON.stringify([e.path, e.op]), was = new Set(t.was.map(sig)), kept = new Set(t.now.map(sig));
  for (const x of made) if (!was.has(sig(x.edit)) || !undone.some(u => sig(u.edit) === sig(x.edit))) doubts.push(...x.doubts);
  for (const x of undone) if (!x.ok && !kept.has(sig(x.edit))) doubts.push(`modifica da annullare non trovata: ${x.doubts[0] ?? ''}`);
  if (r.clash.length) doubts.push(`articolo modificato da un altro atto prima della conversione (${r.clash[0]})`);
  // Where the conversion changes a paragraph, the engine's reading of the decree-law must be the official one.
  const text = (a: Article | undefined, k: string) => bare(a && { ...a, nodes: a.nodes.filter(n => (n.kind === 'rubric' ? 'rubric' : n.num || 'plain') === k) });
  if (seen) for (const k of r.changed) if (text(alone, k) !== text(seen, k)) { doubts.push('il testo del decreto-legge applicato dal motore non era quello ufficiale'); break; }
  return { article: r.article, doubts };
}

async function scoreConversion(n: Normattiva, act: Act, law: Conversion, start: Start, xml: string, load: Load, units: Unit[], left: Left, trace: Keep) {
  let p: Awaited<ReturnType<typeof conversionPlan>>;
  const own = listOf(xml).filter(o => sameAct(o.toUrn) === sameAct(law.urn) && o.n.edits);
  const unit = (kind: Unit['kind'], target: string, annex: string, article: string, date: string, listed: number): Unit => {
    const u: Unit = { act: act.urn, kind, target, annex, article, date, ordered: Math.max(1, listed), listed, status: 'missed', flagged: true, reasons: [] };
    units.push(u); return u;
  };
  const day0 = start.date;
  try { p = await conversionPlan(n, act, law, start, load); } catch (e) {
    if (!(e instanceof NotCachedError || e instanceof MissingError)) throw e;
    for (const o of own) off(unit('decree', law.urn, '', o.toArticle, day0, o.n.edits), LATER);
    return;
  }
  const { day, done, prev, next, map, base, doubted } = p;
  const doubt = done?.log.find(l => !l.edit.op && !l.edit.article)?.doubts[0];
  // 1. The decree-law itself.
  const listed = new Map<string, number>();
  for (const o of own) listed.set(o.toArticle, (listed.get(o.toArticle) ?? 0) + o.n.edits);
  const log = done?.log ?? [], ids = new Set([...listed.keys(), ...log.map(l => l.edit.article ?? '')]);
  for (const id of ids) {
    const mine = log.filter(l => (l.edit.article ?? '') === id), count = listed.get(id) ?? 0;
    if (!count && !id) continue; // what the engine could not place and the editors do not list
    const u = unit('decree', law.urn, '', id, day, count);
    if (day > n.cutoff) { off(u, PAST); continue; }
    if (!done || prev === 'later' || next === 'later') { off(u, LATER); continue; }
    if (next === 'missing') { off(u, NONE); continue; }
    if (!id) { unread(u, doubt); if (!doubt) u.reasons = ['modifica al titolo o alle partizioni dell\'atto']; continue; }
    const was = pickArt(prev as Act, '', id);
    trace(u, next, was, mine.length ? pickArt(done.act, '', id) : was, mine);
    if (!mine.length) { unread(u, doubt); u.moved = canon(pickArt(prev as Act, '', id)) !== canon(pickArt(next, '', id)); continue; }
    judge(u, pickArt(prev as Act, '', id), pickArt(done.act, '', id), pickArt(next, '', id), mine.flatMap(l => l.doubts), mine);
  }
  // 2. Other laws. The decree-law's own list says what came with the conversion.
  const third = new Map<string, { urn: string; annex: string; id: string; count: number }>();
  const add = (o: OfficialEdit, count: number) => {
    const k = `${sameAct(o.toUrn)}|${o.toArticle}`, t = third.get(k) ?? { urn: o.toUrn, annex: o.toAnnex, id: o.toArticle, count: 0 };
    t.annex ||= o.toAnnex; t.count += count; third.set(k, t);
  };
  const known = new Set<string>();
  for (const o of listOf(p.dlXml, p.dl)) {
    const k = `${sameAct(o.toUrn)}|${o.toArticle}`; known.add(k);
    const t = map.get(k), last = t?.was.map(e => effect(e, base)).sort().pop();
    if (o.n.converted || last && last >= day) add(o, o.n.edits); else if (o.n.added) add(o, o.n.added);
  }
  // A reference to the conversion with no note in the decree-law's list is counted here, not lost.
  for (const o of listOf(xml)) if (o.n.pointer && !known.has(`${sameAct(o.toUrn)}|${o.toArticle}`)) {
    add(o, o.n.pointer); left[LEFT.pointer]! -= o.n.pointer; if (!left[LEFT.pointer]) delete left[LEFT.pointer];
  }
  for (const [k, t] of map) if (t.altered && t.id !== '*' && !third.has(k) && [...t.was, ...t.now].some(e => e.op)) third.set(k, { urn: t.urn, annex: t.annex, id: t.id, count: 0 });
  for (const [k, g] of [...third].sort((a, b) => a[0] < b[0] ? -1 : 1)) {
    const all = map.get(`${sameAct(g.urn)}|*`), here = (es: Edit[]) => es.map(e => ({ ...e, article: g.id }));
    const t = map.get(k) ?? (all && { ...all, was: here(all.was), now: here(all.now), undo: all.undo.map(x => ({ ...x, e: { ...x.e, article: g.id } })) });
    const last = (t?.now ?? []).reduce((d, e) => effect(e, day) > d ? effect(e, day) : d, day);
    const u: Unit = { act: act.urn, kind: 'conversion', target: g.urn, annex: g.annex, article: g.id, date: last,
      ordered: Math.max(1, g.count), listed: g.count, status: 'missed', flagged: true, reasons: [] };
    const keep = () => units.push(u);
    if (last > n.cutoff) { off(u, PAST); keep(); continue; }
    const yesterday = await load(g.urn, addDays(day, -1)), after = await load(g.urn, last);
    if (t && typeof yesterday === 'object') for (const f of carried(t.now, () => yesterday)) if (f.target) note(doubted, f.target.urn, f.article, f.why);
    if (yesterday === 'later' || after === 'later') { off(u, LATER); keep(); continue; }
    if (after === 'missing') { off(u, NONE); keep(); continue; }
    if (!t || !t.now.length && !t.undo.length) { if (!g.count) continue; const w = yesterday === 'missing' ? undefined : pickArt(yesterday, g.annex, g.id); trace(u, after, w, w, []); unread(u, doubtOn(doubted, g.urn, g.id)); u.moved = yesterday === 'missing' || canon(pickArt(yesterday, g.annex, g.id)) !== canon(pickArt(after, g.annex, g.id)); keep(); continue; }
    const named = [...t.now, ...t.undo.map(x => x.e)].map(e => e.target?.annex || e.target?.book || '').find(Boolean) ?? '';
    const begin = source(yesterday, named, g.id), now = begin.article, doubts = [...t.doubts, ...begin.doubts];
    const was = yesterday === 'missing' ? undefined : pickArt(yesterday, g.annex, g.id);
    let mine = now, log: Trace['edits'] = [];
    if (t.now.length && t.now.every(e => !e.op)) u.onlyDoubt = true;
    if (t.altered) {
      let from = now;
      const days = t.undo.map(x => x.day).sort();
      if (days.length) {
        const b = await load(g.urn, addDays(days[0]!, -1)), o = await load(g.urn, days[days.length - 1]!);
        if (b === 'later' || o === 'later') { off(u, LATER); keep(); continue; }
        from = source(b, named, g.id).article;
        const r = applyAll(from, t.now); log = r.edits; mine = r.article;
        // Did another act change the article in between?
        // Compare with what the undone edits alone would have left, then with the official text of their day.
        const as = o === 'missing' ? undefined : pickArt(o, g.annex, g.id), undone = applyAll(from, t.undo.map(x => x.e)), alone = undone.article;
        const at = onEve(t, undone.edits, r.edits, alone, now, r.article, as);
        doubts.push(...at.doubts); if (at.article) mine = at.article;
      } else { const r = applyAll(from, t.now); log = r.edits; doubts.push(...r.edits.flatMap(x => x.doubts)); mine = r.article; }
    }
    const o = pickArt(after, g.annex, g.id);
    // Nothing listed, nothing changed, nothing expected: not an edit.
    if (!g.count && canon(mine) === canon(o) && canon(o) === canon(was)) continue;
    const quoted = quotedBy(log, t, done?.log ?? []);
    trace(u, after, now, mine, log, quoted);
    judge(u, was, mine, o, doubts, quoted, now); keep();
  }
  recheck(units.filter(u => u.kind === 'conversion'), doubted);
}

/** A decree-law never converted: on the day it lapses the laws it amended go back to their earlier text. */
async function scoreLapse(n: Normattiva, act: Act, load: Load, units: Unit[]) {
  const day = lapseDay(act.published), read = dayed(act), base = read.base;
  if (day > n.cutoff) return;
  const by = new Map<string, Edit[]>();
  for (const e of read.edits) if (e.op && e.target && e.article && effect(e, base) < day) { const k = `${e.target.urn}|${e.article}`; by.set(k, [...(by.get(k) ?? []), e]); }
  if (!by.size) return;
  // Repealed before lapsing: a conversion law took over its content, and the scoring of that law checks it.
  const own = await load(act.urn, addDays(day, -1));
  if (own === 'missing') return;
  const gone = (id: string) => own !== 'later' && /\[(?:ARTICOLO|PROVVEDIMENTO)[^\]]*ABROGATO/i.test(canon(pickArt(own, '', id)));
  // The metadata do not always say that a decree-law was converted. New words in it say so.
  if (own !== 'later' && own.articles.some(a => !a.annex && !gone(a.id) && canon(a) !== canon(pickArt(act, '', a.id)))) return;
  for (const es of by.values()) {
    if (es.every(e => gone(e.from.article))) continue;
    const { target, article } = es[0]!, days = es.map(e => effect(e, base)).sort();
    const u: Unit = { act: act.urn, kind: 'lapse', target: target!.urn, annex: target!.annex, article: article!, date: day, ordered: 0, listed: 0, status: 'missed', flagged: true, reasons: [] };
    units.push(u);
    if (own === 'later') { off(u, LATER); continue; }
    const b = await load(u.target, addDays(days[0]!, -1)), o = await load(u.target, days[days.length - 1]!), y = await load(u.target, addDays(day, -1)), a = await load(u.target, day);
    if (b === 'later' || o === 'later' || y === 'later' || a === 'later') { off(u, LATER); continue; }
    if (a === 'missing') { off(u, NONE); continue; }
    const get = (x: Text) => typeof x === 'string' ? undefined : pickArt(x, u.annex, u.article);
    let mine = get(b); const doubts: string[] = [], as = get(o), now = get(y);
    if (canon(as) !== canon(now)) { const r = as && now && mine && replay(as, now, mine); if (r) mine = r; else doubts.push('articolo modificato da un altro atto prima della decadenza'); }
    if (!mine && !get(a)) { u.status = 'exact'; u.flagged = false; continue; }
    judge(u, now, mine, get(a), doubts);
  }
}

/** Every text that scoring an act reads: used to download them. */
export async function needs(n: Normattiva, key: ActKey): Promise<{ urn: string; date: string }[]> {
  const { act, start, groups } = await planned(n, key), out = new Map<string, { urn: string; date: string }>();
  const want = (urn: string, date: string) => { if (date <= n.cutoff) out.set(`${urn}@${date}`, { urn, date }); };
  for (const g of groups) if (g.last <= n.cutoff) { want(g.urn, addDays(g.first, -1)); want(g.urn, g.last); }
  const law = conversionOf(act), day = start.date;
  if (law && day <= n.cutoff) {
    const p = await conversionPlan(n, act, law, start, loader(n));
    for (const t of p.map.values()) if (t.altered) {
      const days = t.undo.map(x => x.day).sort();
      want(t.urn, addDays(day, -1)); for (const e of [undefined, ...t.now]) want(t.urn, e ? effect(e, day) : day);
      if (days.length) { want(t.urn, addDays(days[0]!, -1)); want(t.urn, days[days.length - 1]!); }
    }
    for (const o of listOf(p.dlXml, p.dl)) if (o.n.converted || o.n.added) { want(o.toUrn, addDays(day, -1)); want(o.toUrn, day); }
  } else if (/decreto\.legge/.test(act.type || act.urn) && !convertedOn(act, officialEdits(await n.original(key)))) {
    const lapse = lapseDay(act.published);
    want(act.urn, addDays(lapse, -1));
    for (const e of dayed(act).edits) if (e.op && e.target && e.article) { want(e.target.urn, addDays(lapse, -1)); want(e.target.urn, lapse); }
  }
  return [...out.values()];
}

/** One line for each thing that counts: an article's edits, or the repeal of a whole act. */
function weigh(scores: ActScore[]): { w: number; listed: number; status: Unit['status']; flagged: boolean; editorOnly: boolean; level: boolean; kind: Unit['kind'] }[] {
  const out: ReturnType<typeof weigh> = [], acts = new Map<string, Unit[]>();
  for (const s of scores) for (const u of s.units) {
    if (u.kind === 'lapse') continue;
    if (u.whole) { const k = `${u.act}|${u.target}`; acts.set(k, [...(acts.get(k) ?? []), u]); if (!u.ordered) continue; }
    out.push({ w: u.ordered, listed: u.listed, status: u.status, flagged: u.flagged, editorOnly: !!u.editorOnly, level: !!u.level, kind: u.kind });
  }
  for (const us of acts.values()) {
    const seen = us.filter(u => u.status !== 'unscorable'), has = (s: Unit['status']) => seen.some(u => u.status === s);
    // Exact only if every article is; one silent error makes the whole repeal a silent error.
    const status = !seen.length ? 'unscorable' : has('wrong-silent') ? 'wrong-silent' : has('missed') ? 'missed' : has('wrong-flagged') ? 'wrong-flagged' : has('unproven') ? 'unproven' : 'exact';
    out.push({ w: 1, listed: us.some(u => u.listed || u.whole) ? 1 : 0, status, flagged: seen.length > 0 && !seen.some(u => (u.status === 'missed' || u.status === 'wrong-silent') && !u.flagged) && seen.some(u => u.flagged), editorOnly: false, level: seen.some(u => u.level) && seen.every(u => u.level || u.status === 'unproven'), kind: 'edit' });
  }
  return out;
}

export function totals(scores: ActScore[]) {
  const all = weigh(scores), in_ = all.filter(x => x.status !== 'unscorable');
  const sum = (xs: typeof all, f: (u: typeof all[0]) => boolean) => xs.filter(f).reduce((s, u) => s + u.w, 0);
  const us = scores.flatMap(s => s.units), arts = us.filter(u => u.status !== 'unscorable' && u.kind !== 'lapse'), lapsed = us.filter(u => u.kind === 'lapse' && u.status !== 'unscorable');
  const left: Left = {};
  for (const s of scores) for (const [k, v] of Object.entries(s.left)) leave(left, k, v);
  for (const u of us) if (u.status === 'unscorable' && !u.whole && u.kind !== 'lapse') leave(left, u.reasons[0]!, u.ordered);
  leave(left, 'abrogazione di un intero atto non verificabile', sum(all.filter(x => x.status === 'unscorable'), () => true)
    - us.filter(u => u.status === 'unscorable' && u.kind !== 'lapse' && (!u.whole || u.ordered)).reduce((s, u) => s + u.ordered, 0));
  const part = (k: Unit['kind']) => ({ edits: sum(in_, u => u.kind === k), exact: sum(in_, u => u.kind === k && u.status === 'exact'), silent: sum(in_, u => u.kind === k && u.status === 'wrong-silent') });
  return {
    acts: scores.length, articles: arts.length, articlesExact: arts.filter(u => u.status === 'exact').length,
    edits: sum(in_, () => true), exact: sum(in_, u => u.status === 'exact'), flagged: sum(in_, u => u.flagged && u.status !== 'exact'),
    /** Right once Normattiva's marks around new text are levelled on both sides. A secondary figure. */
    level: sum(in_, u => u.level),
    /** Wrong, silent, and only in such marks. Inside `silent`. */
    silentMarks: sum(in_, u => u.level && u.status === 'wrong-silent'),
    /** Never read, and nothing told a person to look: only the editors' list reveals them. */
    unseen: sum(in_, u => u.status === 'missed' && !u.flagged),
    silent: sum(in_, u => u.status === 'wrong-silent'), exactButFlagged: sum(in_, u => u.status === 'exact' && u.flagged),
    unproven: sum(in_, u => u.status === 'unproven' && !u.flagged),
    /** Listed but not read, inside flagged and unseen. `moved` are those where the official text did change that day. */
    missed: { edits: sum(in_, u => u.status === 'missed'), moved: arts.filter(u => u.status === 'missed' && u.moved).reduce((s, u) => s + u.ordered, 0) },
    /** Inside flagged and silent, not on top of them. */
    editorOnly: sum(in_, u => u.editorOnly),
    /** Counted edits that no editors' list has: the engine alone reads them. */
    unlisted: in_.reduce((s, u) => s + u.w - Math.min(u.w, u.listed), 0),
    byKind: { edit: part('edit'), decree: part('decree'), conversion: part('conversion') },
    lapse: { articles: lapsed.length, exact: lapsed.filter(u => u.status === 'exact').length },
    left,
  };
}
