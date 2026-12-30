import { clauseDoubts, resultDoubts } from './checks.ts';
import { applyAnnex, isAnnexKey } from './annex.ts';
import type { Edit, Op, Step } from './directives.ts';
import { clone, elide, flat, node, type Article, type Kind, type Node } from './model.ts';
import { ART_HEAD, ART_SPLIT, artId } from './novella.ts';
import { closed } from './quotes.ts';
import { ABBR, buildTree, unitLines } from './structure.ts';

export interface Applied { ok: boolean; doubts: string[] }
const fail = (why: string): Applied => ({ ok: false, doubts: [why] });
const squash = (s: string) => elide(s.replace(/\s+/g, ' ').trim());
/**
 * Instructions count sentences and paragraphs as they stood before the act.
 * JOIN hides the sentence breaks of new text, so "il sesto periodo" still means the old sixth.
 */
const JOIN = '\u2060';
const hideBreaks = (s: string) => s.replace(/([.]["»)]*) (?=["«(]*[A-ZÈÀ\[])/g, `$1${JOIN} `);
const tidy = (s: string) => squash(s).replace(/ ([,;.:)»])/g, '$1').replace(/([(«]) /g, '$1');

/** Placeholder left where a unit was repealed. The official wording names the act; the marker is compared by unit. */
export const GONE = (k: string) => `[${k} ABROGATO]`;
const GONE_NAME: Record<string, string> = { comma: 'COMMA', letter: 'LETTERA', number: 'NUMERO', sub: 'NUMERO', period: 'PERIODO', article: 'ARTICOLO', rubric: 'RUBRICA' };

/** "dell'allegato I. Se ...": the capital names a unit and the full stop closes the sentence. */
const NAMED = /\b(?:allegat[oi]|titol[oi]|cap[oi]|part[ei]|sezion[ei]|tabell[ae]|livello|fascia|categori[ae]|class[ei]|grupp[oi]|punto|lettera|colonna|quadro) [A-Z]{1,4}\.$/i;
/** Split into sentences, keeping offsets. `unsure` lists stops that may belong to an abbreviation. */
export function sentences(t: string): { spans: [number, number][]; unsure: number[] } {
  const spans: [number, number][] = [], unsure: number[] = [];
  let from = 0;
  for (const m of t.matchAll(/[.](?=["»)]*\s+["«(]*[A-ZÈÀ\[])/g)) {
    const end = m.index + 1, before = t.slice(0, end);
    if (ABBR.test(before) && !/\)\.$/.test(before) && !NAMED.test(before)) {
      // "S.p.A. Fermo quanto ...": it may close the sentence too. "n. A" or "G. Rossi" cannot.
      if (/(?:\b[A-Za-z]\.){2,}$|\becc\.$/.test(before) && /^\s+(?:[A-ZÈÀ][a-zà-ù']+|E' )/.test(t.slice(end))) unsure.push(end);
      continue;
    }
    let e = end; while (/["»)]/.test(t[e] ?? '')) e++;
    spans.push([from, e]); from = e; while (t[from] === ' ') from++;
  }
  if (from < t.length) spans.push([from, t.length]);
  return { spans, unsure };
}
export const periods = (t: string) => sentences(t).spans;
/** The sentence count could be off by one before the place named. */
const UNSURE = 'un\'abbreviazione potrebbe chiudere un periodo: conteggio dei periodi incerto';
function unsureAt(t: string, num: string): boolean {
  const { spans, unsure } = sentences(t), r = pick(spans, num);
  return !!r && unsure.some(u => num[1] === '-' ? u > r[0] : u < r[1]);
}

const pick = <T>(xs: T[], num: string): T | undefined => {
  const n = +num.slice(1);
  return n < 0 ? xs[xs.length + n] : xs[n - 1];
};

/** Unnumbered paragraphs count as commas; the heading does not. */
const commas = (a: Article) => a.nodes.filter(n => n.kind === 'comma');

function child(list: Node[], s: Step): Node | undefined {
  if (s.num.startsWith('#')) return pick(list.filter(n => n.kind === s.kind && !n.fresh), s.num);
  return list.find(n => n.num === s.num && (n.kind === s.kind || s.kind === 'number' && n.kind === 'sub'));
}

/** Drafters do not always count a repealed comma. */
const gone = (n: Node) => /^[\s([]*COMMA (?:ABROG|SOPPR)/.test(n.text);
interface Spot { nodes: Node[]; list: Node[]; period?: string; alinea?: boolean; unsure?: string }
/** Walk a location down the tree. */
export function resolve(a: Article, path: Step[]): Spot | string {
  let list = a.nodes, at: Node | undefined;
  const spot: Spot = { nodes: a.nodes.filter(n => n.kind !== 'rubric'), list };
  for (const s of path) {
    if (s.kind === 'comma' && /^#[1-9]/.test(s.num) && commas(a).filter(c => !c.fresh).slice(0, +s.num.slice(1)).some(gone)) spot.unsure = 'conteggio dei commi incerto: uno e\' abrogato';
    if (s.kind === 'period') { spot.period = s.num; continue; }
    if (s.kind === 'alinea') { spot.alinea = true; continue; }
    if (s.kind === 'rubric') {
      const r = a.nodes.find(n => n.kind === 'rubric');
      if (!r) return 'rubrica non trovata';
      return { nodes: [r], list: a.nodes };
    }
    let n: Node | undefined;
    if (s.kind === 'comma') {
      n = child(a.nodes, s);
      // "primo comma" of an article whose first comma is repealed: the first one left. `unsure` says so.
      if (n && gone(n) && /^#[1-9]/.test(s.num)) n = commas(a).filter(c => !c.fresh && !gone(c))[+s.num.slice(1) - 1] ?? n;
      if (!n && /^\d+$/.test(s.num) && commas(a).every(c => !c.num)) n = commas(a)[+s.num - 1];
      list = a.nodes;
    } else {
      // "lettera a)" with no comma named: only safe when one comma has it.
      const pools = at ? [at.kids] : commas(a).map(c => c.kids);
      const hits = pools.map(p => child(p, s)).filter(x => x !== undefined);
      if (hits.length > 1) return `${s.kind} ${s.num} presente in piu' commi`;
      n = hits[0];
      if (!n && at) { // one level skipped, e.g. a number named without its letter
        const deep = at.kids.map(k => child(k.kids, s)).filter(x => x !== undefined);
        if (deep.length === 1) n = deep[0];
      }
      list = (at ? [at, ...at.kids] : commas(a)).map(p => p.kids).find(p => n && p.includes(n)) ?? list;
    }
    if (!n) return `${s.kind === 'comma' ? 'comma' : s.kind === 'letter' ? 'lettera' : 'numero'} ${s.num} non trovato`;
    at = n; spot.nodes = [n]; spot.list = list;
  }
  return spot;
}

/** Every piece of text under a set of nodes, readable and writable. */
type Piece = { get: () => string; set: (s: string) => void };
function pieces(ns: Node[], alinea = false): Piece[] {
  const out: Piece[] = [];
  const walk = (n: Node) => {
    out.push({ get: () => n.text, set: s => { n.text = s; } });
    if (alinea) return;
    n.kids.forEach(walk);
    if (n.tail) out.push({ get: () => n.tail, set: s => { n.tail = s; } });
  };
  ns.forEach(walk);
  return out;
}

/**
 * The text that holds a sentence named by its number. After a list the count goes on in the closing words,
 * and "l'ultimo periodo" is there; a sentence that would fall inside the list is not looked for.
 */
function holder(ns: Node[], num: string, alinea = false): { p: Piece; num: string } | undefined {
  const ps = pieces(ns, alinea), p = ps[0], n = ns[0];
  if (!p || !n || ns.length > 1 || alinea || !n.kids.length || !n.tail) return p && { p, num };
  const end = ps[ps.length - 1]!, k = +num.slice(1), first = periods(n.text).length;
  return k < 0 ? { p: end, num } : k > first ? { p: end, num: `#${k - first}` } : { p, num };
}

/** Marks that one typist writes one way and another otherwise. Same length, so positions hold. */
const marks = (s: string) => s.replace(/[’`´]/g, "'").replace(/[«»“”]/g, '"');
const loose = (s: string) => marks(s).toLowerCase();
const ORDER = 'abcdefghilmnopqrstuvz';
/** How far one label is from another: 1 from "4" to "5", from "i" to "l"; 0 from "4" to "4-bis". */
const steps = (a: string, b: string): number => {
  const [x, y] = [a, b].map(s => /^\d+/.test(s) ? parseInt(s) : ORDER.indexOf(s.split('-')[0]!) + 1000) as [number, number];
  return y < x ? Infinity : y - x;
};
const wordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
/** The one place where the same words stand with other punctuation: "n. 81" for "n. 81,". */
function near(ts: string[], what: string): { at: number; from: number; to: number } | undefined {
  const bare = (s: string) => { const at: number[] = []; let k = ''; [...s.matchAll(/[\p{L}\p{N}]/gu)].forEach(m => { at.push(m.index); k += m[0].toLowerCase(); }); return { k, at }; };
  const w = bare(what).k, found: { at: number; from: number; to: number }[] = [];
  if (w.length < 12) return undefined;
  ts.forEach((t, at) => {
    const b = bare(t);
    for (let i = b.k.indexOf(w); i >= 0; i = b.k.indexOf(w, i + 1)) {
      let from = b.at[i]!, to = b.at[i + w.length - 1]! + 1;
      if (wordy(t[from - 1]) || wordy(t[to])) continue;
      const lead = /^[,;:.]\s*/.exec(what)?.[0].trim(), end = /[,;:.')»"]+$/.exec(what)?.[0];
      if (lead && t.slice(0, from).trimEnd().endsWith(lead)) from = t.slice(0, from).trimEnd().length - 1;
      if (end && t.startsWith(end, to)) to += end.length;
      found.push({ at, from, to });
    }
  });
  return found.length === 1 ? found[0] : undefined;
}
/** Edits needed to turn one word into another, up to 3. */
function distance(a: string, b: string): number {
  if (a === b) return 0;
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))); row = next; }
  return Math.min(3, row[b.length]!);
}
const SMALL = /^(?:di|d|a|ad|da|in|e|ed|o|od|il|lo|la|i|gli|le|l|un|uno|una|del|dello|della|dell|dei|degli|delle|al|allo|alla|all|ai|agli|alle|dal|dalla|dall|dai|dagli|dalle|nel|nello|nella|nell|nei|negli|nelle|sul|sulla|sull|per|con|\p{P}+)$/u;
const SAME_WORD: Record<string, string> = { '€': 'euro', art: 'articolo', artt: 'articoli', ed: 'e', ad: 'a', od: 'o', d: 'di' };
/**
 * Words quoted almost as they stand: a letter mistyped, an article or a preposition more or less, "€" for "euro".
 * The one passage that costs little, when no other comes near it. Figures must agree.
 */
function similar(ts: string[], what: string): { at: number; from: number; to: number } | undefined {
  const cut = (s: string) => [...s.matchAll(/[\p{L}\p{N}€]+/gu)].map(m => { const w = m[0].toLowerCase(); return { w: SAME_WORD[w] ?? w, from: m.index, to: m.index + m[0].length }; });
  const w = cut(what), weight = w.filter(x => !SMALL.test(x.w)).length; if (weight < 2 || w.length > 200 || what.length < 10) return undefined;
  const swap = (a: string, b: string) => {
    if (a === b) return 0;
    if (/\d/.test(a + b)) return /^\d+$/.test(a + b) && a.length !== b.length && Math.min(a.length, b.length) === 2 && Math.max(a.length, b.length) === 4 && (a.endsWith(b) || b.endsWith(a)) ? 0.3 : 9;
    if (SMALL.test(a) && SMALL.test(b)) return 0.4;
    const d = distance(a, b), n = Math.min(a.length, b.length);
    return d === 1 && n >= 3 || d === 2 && n >= 6 ? 0.5 : 9;
  };
  const gap = (a: string) => SMALL.test(a) ? 0.4 : 9;
  const limit = weight >= 4 ? 1.3 : weight >= 3 ? 0.5 : 0;
  const found: { at: number; from: number; to: number; cost: number }[] = [];
  ts.forEach((t, at) => {
    const x = cut(t); if (x.length < 2) return;
    // Best alignment of all of `w` with a run of `x`, wherever it starts.
    let row = x.map((_, j) => ({ cost: 0, from: j })); row.push({ cost: 0, from: x.length });
    for (const a of w) {
      const next = [{ cost: row[0]!.cost + gap(a.w), from: 0 }];
      for (let j = 1; j <= x.length; j++) {
        const diag = { cost: row[j - 1]!.cost + swap(a.w, x[j - 1]!.w), from: row[j - 1]!.from }, up = { cost: row[j]!.cost + gap(a.w), from: row[j]!.from }, side = { cost: next[j - 1]!.cost + (a === w[0] && next[j - 1]!.from === j - 1 ? 9 : gap(x[j - 1]!.w)), from: next[j - 1]!.from };
        next.push([diag, up, side].reduce((p, q) => q.cost < p.cost - 1e-9 ? q : p));
      }
      row = next;
    }
    row.forEach((r, j) => { if (j > r.from && r.cost <= limit + 0.5) found.push({ at, from: x[r.from]!.from, to: x[j - 1]!.to, cost: r.cost }); });
  });
  found.sort((a, b) => a.cost - b.cost || (b.to - b.from) - (a.to - a.from));
  const best = found[0];
  if (!best || best.cost > limit || found.some(f => f !== best && f.cost < best.cost + 0.5 && (f.at !== best.at || f.from >= best.to || f.to <= best.from))) return undefined;
  const t = ts[best.at]!, lead = /^[,;:.(]\s*/.exec(what)?.[0].trim(), end = /[,;:.')»"\]]+$/.exec(what)?.[0];
  if (lead && t.slice(0, best.from).trimEnd().endsWith(lead)) best.from = t.slice(0, best.from).trimEnd().length - 1;
  if (end && t.startsWith(end, best.to)) best.to += end.length;
  return best;
}
/** A unit as lines, so that words running over several items can be replaced and the unit read again. */
const rows = (n: Node): string[] => [`${n.label} ${n.text}`.trim(), ...n.kids.flatMap(rows), ...(n.tail ? [n.tail] : [])];
/** Replace a run of words that starts in one item and ends in another. */
function across(spot: Spot, old: string, to: string | undefined, toEnd: boolean, text: string): boolean {
  const n = spot.nodes[0]!;
  if (spot.nodes.length !== 1 || !n.kids.length || spot.period || spot.alinea) return false;
  const src = rows(n).join('\n'), re = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])${s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`, 'gu');
  const from = [...src.matchAll(re(old))];
  if (from.length !== 1) return false;
  const start = from[0]!.index;
  let end = start + from[0]![0].length;
  if (toEnd) end = src.length;
  else if (to !== undefined) { const m = [...src.matchAll(re(to))].find(x => x.index >= end); if (!m) return false; end = m.index + m[0].length; }
  if (!src.slice(start, end).includes('\n')) return false;
  const stop = toEnd && !/[.;]$/.test(text) ? /[.;]$/.exec(src)?.[0] ?? '' : '';
  const next = buildTree(unitLines(`${src.slice(0, start)}${text}${stop}${src.slice(end)}`.replace(/ +([,;.:])/g, '$1')));
  if (next.length !== 1 || next[0]!.num !== n.num) return false;
  spot.list.splice(spot.list.indexOf(n), 1, next[0]!);
  return true;
}
/** A ";" that an edit brings to the end takes the place of the full stop. */
const ends = (old: string, now: string) => /;\s*\.$/.test(old) ? now : now.replace(/;\s*\.$/, ';');
/** Positions where `what` stands as whole words. */
function hits(t: string, what: string): number[] {
  const out: number[] = [];
  if (!what) return out;
  for (let i = t.indexOf(what); i >= 0; i = t.indexOf(what, i + 1)) {
    if (wordy(what[0]) && wordy(t[i - 1])) continue;
    if (wordy(what[what.length - 1]) && wordy(t[i + what.length])) continue;
    out.push(i);
  }
  return out;
}

/** Put words in a gap, minding what the drafter leaves to the editor: a space where a comma goes. */
function put(left: string, add: string, right: string, old = ''): string {
  let l = left;
  if (/^[,;:.]/.test(old) && wordy(add[0]) && !/\s$/.test(l)) l += ' ';
  return l + add + right;
}

/** Add words "in fine": before the closing punctuation. */
function addAtEnd(t: string, add: string): string {
  // "gestione dell'albo; ricerca" + "tenuta del registro; controllo": one more entry of a run closed by ";".
  if (/;\s*$/.test(t) && /^\p{Ll}[^;]*;/u.test(add) && !/^(?:e|ed|o|nonche'|ovvero|oppure|anche|salvo|fatt[oaie]|ferm[oaie])\b/.test(add)) return tidy(`${t} ${add}${/[.;]$/.test(add) ? '' : ';'}`);
  // Called "words", but a whole sentence: the one before keeps its full stop.
  if (/[.]\s*$/.test(t) && /^\p{Lu}\p{Ll}+[ ,].*\.$/u.test(add)) return tidy(`${t}${JOIN} ${add}`);
  // "(Titolo)" + "e altro": inside the bracket.
  if (/^\([^()]*\)$/.test(t) && !/^\(/.test(add)) return tidy(`${t.slice(0, -1)} ${add})`);
  const m = /[.;:,]\s*$/.exec(t);
  if (!m) return tidy(`${t} ${add}`);
  const end = m[0].trim();
  return tidy(`${t.slice(0, m.index)} ${add}`.replace(/[.;:,]\s*$/, '') + end);
}

const units = (text: string): Node[] => buildTree(unitLines(text));
const lastText = (n: Node): string => n.tail || (n.kids.length ? lastText(n.kids[n.kids.length - 1]!) : n.text);
/**
 * New units whose closing mark the act leaves outside the quotes. A comma ends
 * with a full stop; an item of a list keeps the mark of the item it replaces,
 * or takes ";" when others follow; "...; e" needs none.
 */
function closeUnits(text: string, old: Node | undefined, follows: boolean): Node[] {
  const ns = units(closed(text)), last = ns[ns.length - 1];
  if (!last || last.kind === 'comma' || closed(text) === text) return ns;
  let mark = follows ? ';' : '.';
  const was = old && /[.;,]$/.exec(lastText(old))?.[0];
  if (was) mark = was;
  if (/[;,] (?:e|ed|o|ovvero|oppure|nonche')\.$/.test(lastText(last))) mark = '';
  let n = last;
  while (!n.tail && n.kids.length) n = n.kids[n.kids.length - 1]!;
  if (n.tail) n.tail = n.tail.replace(/\.$/, mark); else n.text = n.text.replace(/\.$/, mark);
  return ns;
}

/** "il primo periodo e' sostituito dal seguente: 1. Testo": the number is that of the comma itself. */
const unlabel = (s: string, n: Node | undefined) => n?.label && s.trim().startsWith(n.label) ? s.trim().slice(n.label.length).trim() : s;

export function applyOp(a: Article, path: Step[], op: Op): Applied {
  const spot = resolve(a, path);
  if (typeof spot === 'string') return fail(spot);
  const doubts: string[] = spot.unsure ? [spot.unsure] : [];

  const edit = (find: string, change: (t: string, i: number) => string, every: boolean, replace?: (l: string, was: string, r: string) => string, done = (_t: string, _i: number) => false): Applied => {
    const want = squash(find);
    // "ovunque ricorrano" in an article reaches its heading.
    const ps = pieces(every && !path.length ? a.nodes : spot.nodes, spot.alinea);
    for (const fold of [(s: string) => s, marks, loose]) {
      const found: { p: Piece; at: number[] }[] = [];
      for (const p of ps) {
        const t = p.get();
        let at = hits(fold(t), fold(want));
        if (spot.period) {
          const r = pick(periods(t), spot.period);
          if (at.length && unsureAt(t, spot.period)) doubts.push(UNSURE);
          at = r ? at.filter(i => i >= r[0] && i < r[1]) : [];
        }
        if (at.length) found.push({ p, at });
      }
      // "dopo le parole: «legge X,» e' inserito «n. 5,»": not where the law already says it.
      if (!every && found.reduce((s, f) => s + f.at.length, 0) > 1) {
        const open = found.map(f => ({ p: f.p, at: f.at.filter(i => !done(f.p.get(), i)) })).filter(f => f.at.length);
        if (open.length) found.splice(0, found.length, ...open);
      }
      const n = found.reduce((s, f) => s + f.at.length, 0);
      if (!n) continue;
      if (fold === loose) doubts.push('parole trovate solo ignorando maiuscole o accenti');
      if (n > 1 && !every) doubts.push(`le parole ricorrono ${n} volte: modificata la prima`);
      for (const f of found) {
        for (const i of [...f.at].reverse()) {
          if (!every && (f !== found[0] || i !== f.at[0])) continue;
          const old = f.p.get(), stop = /[.;:]$/.exec(old)?.[0];
          let now = tidy(change(old, i));
          // The law writes "rifiuto", the act quotes it as «rifiuto»: the text keeps its own marks.
          if (fold === marks && !old.includes('«')) now = now.replace(/[«»]/g, '"');
          // Words put after "... delle AA.SS.LL." at the very end leave the unit without its stop.
          if (stop && now && now !== old.slice(0, -1).trimEnd() && !/[.;:,]["»)]*$/.test(now)) now += stop;
          f.p.set(ends(old, now));
        }
        if (!every) break;
      }
      return { ok: true, doubts };
    }
    // Second try, always with a doubt: one place only, in another sentence or with other punctuation.
    const ts = ps.map(p => p.get());
    if (spot.period) {
      const at = ts.flatMap((t, p) => hits(t, want).map(i => ({ p, i })));
      if (at.length === 1) { const { p, i } = at[0]!; ps[p]!.set(tidy(change(ts[p]!, i))); return { ok: true, doubts: [...doubts, 'parole trovate in un altro periodo'] }; }
    }
    const like = near(ts, want);
    if (like && replace) {
      const t = ts[like.at]!;
      ps[like.at]!.set(ends(t, tidy(replace(t.slice(0, like.from), t.slice(like.from, like.to), t.slice(like.to)))));
      return { ok: true, doubts: [...doubts, 'parole trovate con punteggiatura diversa'] };
    }
    const kin = replace && !every && similar(ts, want);
    if (kin) {
      const t = ts[kin.at]!;
      ps[kin.at]!.set(tidy(replace(t.slice(0, kin.from), t.slice(kin.from, kin.to), t.slice(kin.to))));
      return { ok: true, doubts: [...doubts, `parole trovate con qualche differenza: «${t.slice(kin.from, kin.to).slice(0, 80)}»`] };
    }
    return fail(`parole non trovate: «${want.slice(0, 80)}»`);
  };

  switch (op.t) {
    case 'repealAct': case 'setAnnex': return fail('riguarda l\'intero atto');
    case 'replaceWords': {
      const old = squash(op.old), text = hideBreaks(squash(op.text));
      const spans = (r: Applied): Applied => r.ok || !across(spot, old, op.to === undefined ? undefined : squash(op.to), !!op.toEnd, text) ? r : { ok: true, doubts: ['parole a cavallo di piu\' unita\''] };
      if (op.toEnd === 'unit' && across(spot, old, undefined, true, text)) return { ok: true, doubts: ['parole a cavallo di piu\' unita\''] };
      if (op.to === undefined && !op.toEnd) return spans( edit(old, (t, i) => put(t.slice(0, i), text, t.slice(i + old.length), old), op.every, (l, was, r) => put(l, text, r, was)));
      let missing = false;
      const r = edit(old, (t, i) => {
        let end: number;
        if (op.to !== undefined) {
          const to = squash(op.to), j = hits(t, to).find(x => x >= i + old.length);
          if (j === undefined) { missing = true; return t; }
          end = j + to.length;
        } else if (op.toEnd === 'period') end = periods(t).find(([f, e]) => i >= f && i < e)![1];
        else end = t.length;
        let tail = t.slice(end);
        const cut = t.slice(i, end);
        if (op.toEnd && /[.;]$/.test(cut) && !/[.;]$/.test(text) && (text || !/[.;]\s*$/.test(t.slice(0, i)))) tail = cut.slice(-1) + tail;
        return t.slice(0, i) + text + tail;
      }, false);
      return spans(missing ? fail(`parole non trovate: «${op.to!.slice(0, 80)}»`) : r);
    }
    case 'insertWords': {
      const anchor = squash(op.anchor), text = hideBreaks(squash(op.text));
      return edit(anchor, (t, i) => op.where === 'after'
        ? `${t.slice(0, i + anchor.length)} ${text}${/^[\s,;.:)]/.test(t.slice(i + anchor.length)) || !t.slice(i + anchor.length) ? '' : ' '}${t.slice(i + anchor.length)}`
        : `${t.slice(0, i)}${text} ${t.slice(i)}`, op.every, (l, was, r) => op.where === 'after' ? `${l}${was} ${text}${/^[\s,;.:)]/.test(r) || !r ? '' : ' '}${r}` : `${l}${text} ${was}${r}`,
      (t, i) => op.where === 'after' ? t.slice(i + anchor.length).trimStart().startsWith(text) : t.slice(0, i).trimEnd().endsWith(text));
    }
    case 'append': case 'prepend': {
      const ns = spot.nodes;
      const n = op.t === 'append' ? ns[ns.length - 1] : ns[0];
      if (!n) return fail('testo da integrare non trovato');
      if (ns.length > 1 && !path.length) doubts.push('posizione nell\'articolo non indicata');
      let last = n, field: 'text' | 'tail' = 'text';
      if (op.t === 'append' && !spot.alinea && !spot.period) {
        if (n.tail) field = 'tail';
        else while (last.kids.length) { last = last.kids[last.kids.length - 1]!; if (last.tail) { field = 'tail'; break; } }
      }
      const text = hideBreaks(squash(op.what === 'period' ? closed(op.text) : op.text));
      const join = (t: string) => op.t === 'prepend' ? tidy(op.what === 'period' ? `${text}${JOIN} ${t}` : `${text} ${t}`)
        : op.what === 'period' ? tidy(`${t}${JOIN} ${text}`) : addAtEnd(t, text);
      if (spot.period) {
        const r = pick(periods(last.text), spot.period);
        if (!r) return fail('periodo non trovato');
        if (unsureAt(last.text, spot.period)) doubts.push(UNSURE);
        last.text = tidy(`${last.text.slice(0, r[0])}${join(last.text.slice(r[0], r[1]))} ${last.text.slice(r[1])}`);
      } else last[field] = join(last[field]);
      return { ok: true, doubts };
    }
    case 'repealUnit': case 'replaceUnit': {
      const kind = op.units[0]!.kind;
      if (kind === 'period') {
        for (const u of [...op.units].reverse()) {
          const h = holder(spot.nodes, u.num, spot.alinea);
          if (spot.nodes.some(n => n.kids.length) && !spot.alinea) doubts.push('periodo in un comma con elenco');
          const t = h?.p.get() ?? '', r = h && pick(periods(t), h.num);
          if (!r) return fail('periodo non trovato');
          if (unsureAt(t, h.num)) doubts.push(UNSURE);
          const mid = op.t === 'replaceUnit' ? (u === op.units[0] ? hideBreaks(squash(closed(unlabel(op.text, spot.nodes[0]))))  : '') : GONE('PERIODO');
          h.p.set(tidy(`${t.slice(0, r[0])}${mid} ${t.slice(r[1])}`));
        }
        return { ok: true, doubts };
      }
      if (kind === 'alinea') {
        if (op.t !== 'replaceUnit') return fail('soppressione di alinea');
        spot.nodes[0]!.text = squash(unlabel(op.text, spot.nodes[0]!));
        return { ok: true, doubts };
      }
      if (kind === 'rubric') {
        const r = a.nodes.find(n => n.kind === 'rubric');
        if (!r || op.t !== 'replaceUnit') return fail('rubrica non trovata');
        // Consolidated acts print the source of a rule after its heading; a new heading leaves it.
        const source = /\S\s*(\((?:legge|decreto|regio|testo unico|r\.|d\.)[^]*\))$/i.exec(r.text)?.[1] ?? '';
        const t = squash(`${op.text}${source && !/\(/.test(op.text) ? ` ${source}` : ''}`);
        r.text = /^\(.*\)\.?$/.test(r.text) && !/^\(/.test(t) ? `(${t})${r.text.endsWith('.') && !t.endsWith('.') ? '.' : ''}` : t;
        // Same layout as the reader's: no full stop after the closing bracket.
        r.text = r.text.replace(/^(\(.*\))\.$/, '$1');
        return { ok: true, doubts };
      }
      const found: { n: Node; list: Node[] }[] = [];
      for (const [i, u] of op.units.entries()) {
        const s = resolve(a, [...path, u]), prev = op.units[i - 1], after = op.units[i + 1];
        // "i commi da 1 a 9": one in the middle may have gone long ago.
        if (typeof s === 'string' && op.run && found.length && prev && after && steps(prev.num, u.num) === 1 && steps(u.num, after.num) === 1) continue;
        if (typeof s === 'string') return fail(s);
        if (s.unsure && !doubts.includes(s.unsure)) doubts.push(s.unsure);
        found.push({ n: s.nodes[0]!, list: s.list });
      }
      // ... and "4-bis" stands between 4 and 5 though nobody names it.
      if (op.run) for (let k = found.length - 1; k > 0; k--) {
        // "le lettere a) e b), nonche' da o) a v)": what stands between b) and o) is not in the range.
        const x = found[k - 1]!, y = found[k]!, at = op.units.findIndex(u => u.num === x.n.num), end = op.units.findIndex(u => u.num === y.n.num);
        const near = op.units.slice(at, end + 1).every((u, i, all) => !i || steps(all[i - 1]!.num, u.num) <= 1);
        if (x.list === y.list && at >= 0 && end > at && near) found.splice(k, 0, ...x.list.slice(x.list.indexOf(x.n) + 1, y.list.indexOf(y.n)).map(n => ({ n, list: x.list })));
      }
      if (op.t === 'repealUnit') {
        for (const { n } of found) { n.text = GONE(GONE_NAME[n.kind]!); n.kids = []; n.tail = ''; }
        return { ok: true, doubts };
      }
      const first = found[0]!, end = found[found.length - 1]!;
      const fresh = closeUnits(op.text, end.n, end.list.indexOf(end.n) < end.list.length - 1);
      if (fresh.length === 0) return fail('testo sostitutivo vuoto');
      if (first.n.label && !fresh[0]!.label) {
        fresh[0]!.label = first.n.label; fresh[0]!.num = first.n.num; fresh[0]!.kind = first.n.kind;
      }
      const list = first.list, at = list.indexOf(first.n);
      for (const f of found) f.list.splice(f.list.indexOf(f.n), 1);
      for (const n of fresh.slice(1)) n.fresh = true;
      list.splice(at, 0, ...fresh);
      return { ok: true, doubts };
    }
    case 'insertUnit': {
      if (op.kind === 'period') {
        const h = op.anchor && holder(spot.nodes, op.anchor.num, spot.alinea), p = h?.p; if (!p) return fail('comma non trovato');
        const t = p.get(), r = pick(periods(t), h.num);
        if (!r) return fail('periodo non trovato');
        if (unsureAt(t, h.num)) doubts.push(UNSURE);
        const cut = op.where === 'after' ? r[1] : r[0];
        const add = hideBreaks(squash(closed(op.text)));
        p.set(tidy(op.where === 'after' ? `${t.slice(0, cut)}${JOIN} ${add} ${t.slice(cut)}` : `${t.slice(0, cut)}${add}${JOIN} ${t.slice(cut)}`));
        return { ok: true, doubts };
      }
      let list: Node[], at: number;
      if (op.anchor) {
        const s = resolve(a, [...path, op.anchor]);
        if (typeof s === 'string') return fail(s);
        list = s.list; at = list.indexOf(s.nodes[0]!) + (op.where === 'after' ? 1 : 0);
      } else {
        const host = op.kind === 'comma' ? undefined : spot.nodes[spot.nodes.length - 1];
        list = host ? host.kids : a.nodes;
        at = op.where === 'start' ? (host ? 0 : a.nodes.findIndex(n => n.kind !== 'rubric')) : list.length;
      }
      const fresh = closeUnits(op.text, undefined, at < list.length);
      if (!fresh.length) return fail('testo da inserire vuoto');
      // A text dated before the edit may already show it; adding it again would print it twice.
      const added = squash(flat(fresh));
      if (added.length > 40 && squash(flat(a.nodes)).includes(added)) doubts.push('il testo da aggiungere e\' gia\' presente: possibile doppia applicazione');
      for (const n of fresh) n.fresh = true;
      list.splice(at, 0, ...fresh);
      return { ok: true, doubts };
    }
  }
}

const HEAD = new RegExp(`^\\s*"?${ART_HEAD}\\s*`, 'i');
/** Heading of an article, "(Titolo). - " or "- (Titolo)" or "Titolo. - ", and what follows it. */
function heading(body: string): { h: string; rest: string } {
  const lead = /^[\s.–−-]*/.exec(body)![0].length, t = body.slice(lead);
  const after = (i: number) => t.slice(i).replace(/^[\s.–−-]+/, '');
  if (t[0] === '(') {
    let depth = 0;
    for (let i = 0; i < t.length && i < 1500; i++) {
      if (t[i] === '(') depth++;
      // "lettera a)" inside a heading closes nothing.
      else if (t[i] === ')' && !(/[\s(](?:[a-z]{1,2}(?:-\w+)?|\d+)$/.test(t.slice(0, i)) && depth === 1 && /^\)[^\n]*?\)\.?\s*(?:[-–−]|1\.|\n)/.test(t.slice(i))) && !--depth)
        return { h: t.slice(0, i + 1), rest: after(i + 1) };
    }
    const m = /[.]?\s*[-–−]\s*(?=1\.\s)|\s*\n/.exec(t);
    if (m) return { h: t.slice(0, m.index), rest: after(m.index) };
  }
  const m = /^([^\n]{3,250}?)\.?\s*[-–−]\s*(?=1\.\s)/.exec(t);
  return m && !/^\d/.test(t) ? { h: m[1]!, rest: after(m[0].length) } : { h: '', rest: t };
}
/** Read whole articles out of quoted text ("Art. 5-bis. (Titolo). - 1. ..."). */
export function readArticles(text: string, annex: string): Article[] {
  const parts = text.split(ART_SPLIT).filter(p => HEAD.test(p));
  return parts.map(p => {
    const m = HEAD.exec(p)!, { h, rest } = heading(p.slice(m[0].length));
    const ls = unitLines(rest), nodes = buildTree(ls);
    if (h) nodes.unshift(node('rubric', '', '', squash(h)));
    return { annex, id: artId(m[1]!), label: `Art. ${m[1]}.`, nodes, raw: ls, notes: [] };
  });
}

/** Drop the working marks once all the edits of an act are made. */
export function settle(ns: Node[]) {
  for (const n of ns) { n.text = n.text.replaceAll(JOIN, ''); n.tail = n.tail.replaceAll(JOIN, ''); delete n.fresh; settle(n.kids); }
}

/** An act repealed "ad eccezione dell'articolo 5, commi 1 e 2": of that article only those commas stay. */
function spare(a: Article, paths: Step[][]): Applied {
  if (paths.some(p => !p.length)) return { ok: true, doubts: [] };
  const kept = new Set<Node>();
  for (const p of paths) {
    const s = p.length === 1 && p[0]!.kind === 'comma' ? resolve(a, p) : 'eccezione all\'abrogazione non trovata nel testo';
    if (typeof s === 'string') return fail(s);
    kept.add(s.nodes[0]!);
  }
  for (const n of commas(a)) if (!kept.has(n)) { n.text = GONE('COMMA'); n.kids = []; n.tail = ''; }
  return { ok: true, doubts: [] };
}

export interface ArticleResult { article?: Article; repealed?: boolean; edits: { edit: Edit; ok: boolean; doubts: string[] }[] }

/** Words changed throughout by one act are changed at once: "direzione del lavoro - servizio ispettivo" before the "direzione del lavoro" inside it. */
function longestFirst(edits: Edit[]): Edit[] {
  const out = [...edits], words = (e: Edit) => e.op?.t === 'replaceWords' && e.op.every ? e.op.old : undefined;
  for (let i = 0; i < out.length; i++) for (let j = out.length - 1; j > i; j--) {
    const a = words(out[i]!), b = words(out[j]!);
    if (a && b && b.length > a.length && b.includes(a) && JSON.stringify(out[i]!.path) === JSON.stringify(out[j]!.path)) { out.splice(i, 0, ...out.splice(j, 1)); break; }
  }
  return out;
}

/** Apply, in order, every edit that one act makes to one article. */
export function applyAll(before: Article | undefined, edits: Edit[]): ArticleResult {
  let cur = before ? clone(before) : undefined, repealed = false;
  const log: ArticleResult['edits'] = [];
  const absent: number[] = [];
  const lost = before?.lost?.map(l => `testo di partenza incompleto su Normattiva: manca «${l}»`) ?? [];
  for (const e of longestFirst(edits)) {
    let r: Applied;
    const op = e.op;
    if (!op) r = fail(e.doubts[0] ?? 'istruzione non compresa');
    else if (e.place || op.t === 'repealAct' && cur && isAnnexKey(cur.id)) {
      if (!cur && op.t === 'setAnnex' && op.raw.length) cur = { annex: e.article!, id: e.article!, label: '', nodes: [], raw: op.raw, notes: [] };
      r = cur ? applyAnnex(cur, e.place ?? [], op, e.article, !e.place) : fail(`allegato da modificare non trovato: ${e.article}`);
    }
    else if (op.t === 'insertUnit' && op.kind === 'article' || op.t === 'replaceUnit' && op.units[0]!.kind === 'article') {
      const arts = readArticles(closed(op.text), e.target?.annex ?? '');
      const mine = arts.find(x => x.id === e.article);
      if (mine) {
        const there = cur && !/^\W*ARTICOLO (?:ABROG|SOPPR)/.test(cur.raw.join(' '));
        r = { ok: true, doubts: [...(op.t === 'insertUnit' && there ? ['l\'articolo da inserire esiste gia\''] : [])] };
        const head = op.t === 'replaceUnit' && op.untitled && cur?.nodes.find(n => n.kind === 'rubric');
        if (head) mine.nodes.unshift(head);
        cur = mine;
      } else r = fail('articolo non leggibile nel testo nuovo');
    } else if (op.t === 'repealUnit' && op.units[0]!.kind === 'article') {
      if (cur) { cur.nodes = [node('comma', '', '', GONE('ARTICOLO'))]; repealed = true; r = { ok: true, doubts: [] }; }
      else r = fail('articolo da abrogare non trovato');
    } else if (op.t === 'repealAct') {
      const keep = op.keep?.filter(k => k.article === e.article);
      if (keep?.length) r = cur ? spare(cur, keep.map(k => k.path)) : { ok: true, doubts: [] };
      else if (cur) { cur.nodes = [node('comma', '', '', GONE('ARTICOLO'))]; repealed = true; r = { ok: true, doubts: [] }; }
      else r = fail('articolo da abrogare non trovato');
    } else if (!cur) r = fail('articolo da modificare non trovato');
    else r = applyOp(cur, e.path, op);
    // Words changed throughout an act need not stand in this article.
    if (e.everywhere && !r.ok) r = { ok: true, doubts: [] };
    // "al primo e al secondo periodo, le parole: «... Fine. Inizio ...»": one quotation across both, changed already.
    if (!r.ok && op?.t === 'replaceWords' && /[.;] \p{Lu}/u.test(op.old) && e.path[e.path.length - 1]?.kind === 'period' && log.some(l => l.ok && l.edit.clause === e.clause && l.edit.op?.t === 'replaceWords' && l.edit.op.old === op.old && l.edit.path.length === e.path.length)) r = { ok: true, doubts: [] };
    if (e.among && !r.ok && /^parole non trovate/.test(r.doubts[0] ?? '')) absent.push(log.length);
    log.push({ edit: e, ok: r.ok, doubts: [...new Set([...e.doubts, ...r.doubts, ...lost])] });
  }
  // Words to be changed "ovunque" in several places need not stand in each of them, only somewhere in the article.
  for (const i of absent) {
    const a = log[i]!, mates = log.filter(l => l.ok && l.edit.clause === a.edit.clause && l.edit.op?.t === 'replaceWords');
    if (mates.length || !a.edit.path.length) { a.ok = true; a.doubts = [...a.edit.doubts, ...lost]; }
  }
  if (cur) settle(cur.nodes);
  for (const l of log) l.doubts.push(...clauseDoubts(l.edit).filter(d => !l.doubts.includes(d)));
  if (!repealed && log.every(l => l.ok)) for (const d of resultDoubts(before, cur)) for (const l of log) l.doubts.push(d);
  return { article: cur, repealed, edits: log };
}
