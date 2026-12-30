import type { ActRef, Citations } from './cite.ts';
import type { Step, UnitKind } from './directives.ts';
import { LATIN, NUM } from './model.ts';
import { normNum } from './structure.ts';

/**
 * Where an instruction acts. A text is read as a row of units ("comma 2", "lettera a)")
 * and acts, each with the word that ties it to its neighbours: "del comma 2" stands above
 * what precedes it, "dopo il comma 2" is an anchor, "di cui al comma 2" is only a reference.
 */
export type Tie = 'at' | 'of' | 'the' | 'after' | 'before' | 'ref' | 'from' | '';
export interface Atom {
  kind: UnitKind | 'act' | 'other'; nums: string[]; at: number; end: number; tie: Tie;
  /** Text between the previous atom and this one, without the tie. */
  gap: string;
  act?: ActRef; back?: boolean;
  /** A run ("da 37 a 45"): units with a suffix inside it are not named. */
  run?: boolean;
  /** The printed words, for units the engine cannot place ("allegato II"). */
  name?: string;
}
export interface Place {
  act?: ActRef; back?: boolean; article?: string; path: Step[];
  /** The unit the sentence is about, if any: always the last of `path`, or the article. */
  the?: Step; anchor?: { step: Step; where: 'after' | 'before' };
  /** The act itself is what the sentence is about. */
  whole?: boolean;
  run?: boolean; other?: string;
}

const ORD: Record<string, string> = {};
['prim', 'second', 'terz', 'quart', 'quint', 'sest', 'settim', 'ottav', 'non', 'decim', 'undicesim', 'dodicesim', 'tredicesim', 'quattordicesim', 'quindicesim', 'sedicesim', 'diciassettesim', 'diciottesim', 'diciannovesim', 'ventesim']
  .forEach((w, i) => { ORD[`${w}o`] = ORD[`${w}a`] = `#${i + 1}`; });
Object.assign(ORD, { ultimo: '#-1', ultima: '#-1', penultimo: '#-2', penultima: '#-2', terzultimo: '#-3' });
const CARD: Record<string, number> = { due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6 };
const O = Object.keys(ORD).join('|');
const L = `[a-z]{1,2}(?:[ -](?:${LATIN}))?(?:\\.\\d+)*`;
const N1 = `\\d+(?:[ -](?:${LATIN}))?(?:\\.\\d+)*`;
const DET = `(?:il |lo |la |i |gli |le |l'|al |allo |alla |ai |agli |alle |all'|del |dello |della |dei |degli |delle |dell'|nel |nella |nell')`;
const SEP = `(?:,? (?:nonche'|e|ed|o|ovvero) |, )${DET}?`;
/** "1, 3 e da 5 a 7" */
const LIST = (x: string) => { const y = `(?:da(?:l|lla|ll')? ?${x} (?:a|al|alla|all') ?${x}|${x})`; return `${y}(?:${SEP}${y})*`; };
const OL = `(?:${O})(?:${SEP}(?:${O}))*`;
const RANK: Record<UnitKind, number> = { article: 0, rubric: 1, comma: 1, alinea: 1.5, letter: 2, number: 3, sub: 4, period: 5 };
export const rank = (k: UnitKind) => RANK[k];

const UNIT = new RegExp(`(?<![\\p{L}])(?:${[
  `(?:articol[oi]|artt?\\.) ?(?<art>${LIST(NUM)}|unico(?![\\p{L}]))`,
  `(?:comm[ai]|co\\.) (?<com>${LIST(N1)}(?!\\)))`,
  `(?:comm[ai]) (?<como2>${OL})(?![\\p{L}])`,
  `(?<como>${OL}) comm[ai](?![\\p{L}])`,
  `(?<cap>${OL}) capovers[oi]`,
  `(?:letter[ae]|lett\\.) (?<let>${LIST(`${L}\\)`)}|[a-z]{1,2}(?:-(?:${LATIN}))?(?=[,;.]? ))`,
  `(?:numer[oi]|n\\.|punt[oi]) (?<num>${LIST(`${N1}\\)`)})`,
  `(?:numer[oi]) (?<num2>${LIST(N1)})(?! del \\d)(?=[,;. ]|$)`,
  `(?<per>${OL}) period[oi](?![\\p{L}])`,
  `period[oi] (?<per2>${OL})(?![\\p{L}])`,
  `(?<pn>prim|ultim)i (?<pc>${Object.keys(CARD).join('|')}) (?<pk>commi|periodi)`,
  `(?<ali>alinea)(?![\\p{L}])`,
  `(?<rub>rubrica)(?![\\p{L}])`,
  `(?<oth>(?:allegat[oi]|tabell[ae]|sezion[ei]|cap[oi]|titol[oi]|part[ei]|libr[oi]) (?:n\\. ?)?(?:[IVXL]+(?:[ -](?:${LATIN}))?(?:\\.\\d+)?|[A-Z]|\\d+)(?![\\p{L}\\d])|(?:allegat[oi]|tabell[ae]|titolo|preambolo)(?![\\p{L}])|punt[oi] ${N1}|(?:${O}) (?:trattin|allegat|line)[oa])`,
].join('|')})`, 'giu');

const split = (s: string) => s.split(new RegExp(SEP)).map(x => x.trim()).filter(Boolean);
const ALPHA = 'abcdefghilmnopqrstuvz';
function items(s: string): { nums: string[]; run: boolean } {
  const nums: string[] = []; let run = false;
  for (const x of split(s)) {
    const r = new RegExp(`^da(?:l|lla|ll')? ?(\\S+(?: (?:${LATIN}))?) (?:a|al|alla|all') ?(.+)$`).exec(x);
    const clean = (y: string) => normNum(y.trim().replace(/\)$/, ''));
    if (!r) { nums.push(clean(x)); continue; }
    run = true;
    const a = clean(r[1]!), b = clean(r[2]!), n = /^\d+/;
    const from = ALPHA.indexOf(a), to = ALPHA.indexOf(b);
    if (n.test(a) && n.test(b)) {
      nums.push(a);
      const top = +n.exec(b)![0];
      for (let i = +n.exec(a)![0] + 1; i <= top && nums.length < 500; i++) nums.push(String(i));
      if (!nums.includes(b)) nums.push(b);
    } else if (from >= 0 && to > from) nums.push(...ALPHA.slice(from, to + 1));
    else nums.push(a, b);
  }
  return { nums, run };
}
const ords = (s: string) => split(s).map(x => ORD[x.toLowerCase()]!);

/** Words that make what follows a reference, not the place to edit. */
const REFERS = /(?:(?:di|da|su) cui|ai sensi|per gli effetti|in attuazione|in applicazione|in deroga|nel rispetto|salvo quanto|come|richiamat[aeio]|previst[aeio]|indicat[aeio]|disciplinat[aeio]|stabilit[aeio]|introdott[aeio]|modificat[aeio]|sostituit[aeio]|inserit[aeio]|aggiunt[aeio]|dispost[aeio]|contenut[aeio]|recat[aeio]|individuat[aeio]|definit[aeio]|determinat[aeio]|rispetto|riferimento|fermo restando) (?:quanto )?$/i;
const ACTIVE = /(?:che|e) (?:ha |hanno )?(?:modific|sostitu|introdu|inseri|aggiun|abrog)\p{L}+ $/iu;
/** "Le disposizioni di cui all'articolo 14 sono abrogate": here the reference is the place. */
const SUBJECT = /(?:^|[.;:,] |sono abrogat[aei] )(?:tutte )?(?:le|gli|i|la|il|l')? ?(?:disposizion[ei]|norm[ae]|previsioni|parole|periodi|commi|articoli)(?: (?:di|da) cui| previst[aeio]| contenut[aeio]| recat[aeio])? $/i;
const ADJ = `(?:(?:medesim|stess|predett|suddett|citat|richiamat|detto|suindicat)[aeio]? )`;

function tieOf(before: string): { tie: Tie; cut: number } {
  const p = new RegExp(`(?<![\\p{L}])(dal|dallo|dalla|dall'|dai|dagli|dalle|del|dello|della|dell'|dei|degli|delle|di|al|allo|alla|all'|ai|agli|alle|nel|nello|nella|nell'|nei|negli|nelle|il|lo|la|l'|i|gli|le)? ?${ADJ}?$`, 'iu').exec(before);
  if (!p) return { tie: '', cut: before.length };
  const w = (p[1] ?? '').toLowerCase(), left = before.slice(0, p.index);
  const pos = /(?<![\p{L}])(?:(dopo|successivamente)|(prima|avanti|innanzi)) ?$/iu.exec(left);
  if (pos && w && !/^dal/.test(w)) return { tie: pos[1] ? 'after' : 'before', cut: pos.index };
  if (w && ACTIVE.test(left)) return { tie: 'ref', cut: p.index };
  if (w && REFERS.test(left)) return { tie: SUBJECT.test(left) ? 'the' : 'ref', cut: p.index };
  if (/^dal|^dagli|^dai/.test(w)) return { tie: 'from', cut: p.index };
  if (/^(?:d|di)/.test(w)) return { tie: /(?:^|[\s,])(?:alla|in|all'inizio|al termine) ?(?:fine )?$/i.test(left) && /fine $|inizio $|termine $/i.test(left) ? 'at' : 'of', cut: p.index };
  if (/^(?:a|n)/.test(w)) return { tie: 'at', cut: p.index };
  return { tie: w ? 'the' : '', cut: p.index };
}

/** Every unit and act named in a text, in order. */
export function atoms(t: string, cites: Citations): Atom[] {
  const raw: Omit<Atom, 'tie' | 'gap'>[] = [];
  const acts = cites.all(t);
  for (const a of acts) raw.push({ kind: 'act', nums: [], at: a.at, end: a.end, act: { urn: a.urn, annex: a.annex }, back: a.back });
  for (const m of t.matchAll(UNIT)) {
    const g = m.groups!, at = m.index, end = at + m[0].length;
    if (acts.some(a => at < a.end && end > a.at)) continue;
    const add = (kind: Atom['kind'], x: { nums: string[]; run?: boolean }) => raw.push({ kind, ...x, at, end });
    if (g.art) add('article', items(g.art));
    else if (g.com) add('comma', items(g.com));
    else if (g.como ?? g.como2) add('comma', { nums: ords((g.como ?? g.como2)!) });
    else if (g.let) add('letter', items(g.let));
    else if (g.num ?? g.num2) add('number', items((g.num ?? g.num2)!));
    else if (g.per ?? g.per2) add('period', { nums: ords((g.per ?? g.per2)!) });
    else if (g.pn) {
      const n = CARD[g.pc!.toLowerCase()]!, first = /^p/i.test(g.pn);
      add(/^c/i.test(g.pk!) ? 'comma' : 'period', { nums: Array.from({ length: n }, (_, i) => `#${first ? i + 1 : i - n}`) });
    } else if (g.ali) add('alinea', { nums: [''] });
    else if (g.rub) add('rubric', { nums: [''] });
    else raw.push({ kind: 'other', nums: [''], at, end, name: m[0] });
  }
  // "articoli 5, comma 1, 7, comma 2, e 9": the plural noun holds for the bare numbers too.
  let plural: 'article' | 'comma' | undefined, last = -1;
  raw.sort((a, b) => a.at - b.at);
  for (let i = 0; i < raw.length; i++) {
    const a = raw[i]!, noun = t.slice(a.at, a.end);
    if (a.kind === 'article') plural = /^articoli|^artt/i.test(noun) ? 'article' : undefined;
    else if (a.kind === 'comma' && plural !== 'article') plural = /^commi/i.test(noun) ? 'comma' : undefined;
    else if (a.kind === 'act') { plural = undefined; }
    last = a.end;
    if (!plural || a.kind === plural) continue;
    const m = new RegExp(`^(?:, | e |, e )(${NUM})(?=,|;| del| sono| e |$)`).exec(t.slice(last, raw[i + 1]?.at ?? t.length));
    if (m) raw.splice(i + 1, 0, { kind: plural, nums: [normNum(m[1]!)], at: last + m[0].length - m[1]!.length, end: last + m[0].length });
  }
  const out: Atom[] = [];
  let from = 0;
  for (const a of raw) {
    const before = t.slice(from, a.at), { tie, cut } = tieOf(from ? ` ${before}` : before);
    out.push({ ...a, tie, gap: before.slice(0, Math.max(0, from ? cut - 1 : cut)) });
    from = a.end;
  }
  return out;
}

/** Text that may stand between two places of one list. */
const JOINED = /^[\s,;:]*(?:\([^()]*\))?[\s,]*(?:e successive modificazioni[\s,]*)?(?:(?:e|ed|nonche'|ovvero|o)?(?: altresi'| anche)?)[\s,]*$/i;

const HOLDS = /(?:codice|testo unico|statuto|ordinamento|regolamento|disposizioni|norme|legge|leggi)(?![\p{L}])[^.;:]*di cui ?$/iu;
/** Join the atoms of a text into places. */
export function places(t: string, cites: Citations): Place[] {
  interface Chain { units: Atom[]; act?: Atom; own: boolean; stays?: boolean; other?: string }
  const done: Chain[] = [];
  let open: Chain = { units: [], own: false }, dirty = false, skipping = false;
  const flush = () => { if (dirty) done.push({ ...open, units: [...open.units] }); dirty = false; };
  let gap = '';
  const as = atoms(t, cites);
  const named = as.some(a => a.kind === 'article' && a.tie !== 'ref' && a.tie !== 'of');
  for (const a of as) {
    gap += a.gap;
    const bare = /^[\s,]*(?:e|ed|o)?[\s,]*$/.test(a.gap);
    if ((a.tie === 'ref' || a.tie === 'from') && a.kind !== 'act' || skipping && bare && a.kind !== 'act' && (a.tie === 'of' || a.tie === '' && a.kind !== 'article')) { skipping = true; continue; }
    if (a.kind === 'act') {
      const wasRef = skipping; skipping = false;
      if (wasRef && bare || a.tie === 'from') { if (a.tie === 'from') gap = ''; continue; }
      // "del testo unico ..., di cui al decreto ...": the act that holds the text just named.
      const holds = HOLDS.test(gap);
      if (a.tie === 'ref' && (open.own && dirty || !holds)) continue;
      if (open.own && dirty) { if (a.tie === 'of' && !JOINED.test(gap)) continue; flush(); open = { units: [], own: false }; }
      open.act = a; open.own = true; open.stays = holds || a.tie === 'at' || a.tie === 'the' || a.tie === ''; dirty = true; gap = '';
      // "gli articoli 1 e 2, e l'articolo 5 della legge B"
      for (const c of done) c.act ??= a;
      continue;
    }
    skipping = false;
    if (a.kind === 'other') { open.other = a.name; dirty = true; gap = ''; continue; }
    const kind = a.kind, us = open.units;
    const same = us.find(u => u.kind === kind), last = us[us.length - 1];
    // "le finalita' dell'articolo 3": nobody's parent, so only a reference, unless it is all there is.
    if (kind === 'article' && a.tie === 'of' && !us.some(u => u.kind !== 'article') && !open.other && (named || a.gap.trim() && !/(?:testo|fine|inizio)\s*$/i.test(a.gap))) { skipping = true; continue; }
    if (kind === 'article' && a.tie !== 'of' && dirty && !JOINED.test(gap)) {
      // What stood before was preamble. An act named there still holds.
      done.length = 0; open = { units: [], act: open.stays && !us.length ? open.act : undefined, own: false }; dirty = false;
    } else if (a.tie === 'of' && us.length) {
      const i = same && same !== last ? us.indexOf(same) : -1;
      if (i >= 0 && !dirty) us.splice(i, 1);
      open.units = us.filter(u => u.kind !== kind);
      if (kind === 'article') for (const c of done) if (!c.units.some(u => u.kind === 'article')) c.units.unshift({ ...a, tie: 'of' });
    } else if (last && (RANK[kind] <= RANK[last.kind as UnitKind] || same || a.tie === 'the' && last.tie === 'the' && /\b(?:e|ed|nonche')\b|,/.test(a.gap))) {
      flush();
      open = { units: us.filter(u => RANK[u.kind as UnitKind] < RANK[kind] && !(a.tie === 'the' && last.tie === 'the' && u.tie === 'the')), act: open.act, own: false, other: undefined };
    }
    open.units.push(a); dirty = true; gap = '';
  }
  flush();
  return done.flatMap(build);

  function build(c: Chain): Place[] {
    const us = [...c.units].sort((x, y) => RANK[x.kind as UnitKind] - RANK[y.kind as UnitKind]);
    let ps: Place[] = [{ path: [], act: c.act?.act, back: c.act?.back, other: c.other,
      whole: !c.units.length && !c.other && (c.act?.tie === 'the' || c.act?.tie === '') || undefined }];
    for (const u of us) {
      const kind = u.kind as UnitKind, anchored = u.tie === 'after' || u.tie === 'before';
      const nums = anchored ? u.nums.slice(-1) : u.nums;
      ps = ps.flatMap(p => nums.map(num => {
        const step: Step = { kind, num }, q: Place = { ...p, run: p.run || u.run };
        if (anchored) q.anchor = { step, where: u.tie as 'after' };
        else if (kind === 'article') q.article = num; else q.path = [...p.path, step];
        if (u.tie === 'the') q.the = step;
        return q;
      }));
    }
    return ps;
  }
}
