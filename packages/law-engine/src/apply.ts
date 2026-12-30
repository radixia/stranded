import { applyAnnex, isAnnexKey } from './annex.ts';
import type { Edit, Op, Step } from './directives.ts';
import { clone, flat, node, type Article, type Kind, type Node } from './model.ts';
import { ART_HEAD, ART_SPLIT } from './novella.ts';
import { closed } from './quotes.ts';
import { buildTree, normNum } from './structure.ts';

export interface Applied { ok: boolean; doubts: string[] }
const fail = (why: string): Applied => ({ ok: false, doubts: [why] });
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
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

const ABBR = /(?:\b(?:n|nn|art|artt|lett|co|c|p|pag|cfr|ss|s|d|l|lgs|r|cod|proc|civ|pen|num|cpv|S\.p|a|Sig|dott|prof|ecc|es|all|cit|sez|reg|G|U)|\b[A-Z])\.$/;
/** Split into sentences, keeping offsets. */
export function periods(t: string): [number, number][] {
  const out: [number, number][] = [];
  let from = 0;
  for (const m of t.matchAll(/[.](?=["»)]*\s+["«(]*[A-ZÈÀ\[])/g)) {
    const end = m.index + 1;
    if (ABBR.test(t.slice(0, end)) && !/\)\.$/.test(t.slice(0, end))) continue;
    let e = end; while (/["»)]/.test(t[e] ?? '')) e++;
    out.push([from, e]); from = e; while (t[from] === ' ') from++;
  }
  if (from < t.length) out.push([from, t.length]);
  return out;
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

interface Spot { nodes: Node[]; list: Node[]; period?: string; alinea?: boolean }
/** Walk a location down the tree. */
function resolve(a: Article, path: Step[]): Spot | string {
  let list = a.nodes, at: Node | undefined;
  const spot: Spot = { nodes: a.nodes.filter(n => n.kind !== 'rubric'), list };
  for (const s of path) {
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

const loose = (s: string) => s.toLowerCase().replace(/[’`´]/g, "'").replace(/[«»“”]/g, '"');
const wordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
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

/** Add words "in fine": before the closing punctuation. */
function addAtEnd(t: string, add: string): string {
  const m = /[.;:,]\s*$/.exec(t);
  if (!m) return tidy(`${t} ${add}`);
  const end = m[0].trim();
  return tidy(`${t.slice(0, m.index)} ${add}`.replace(/[.;:,]\s*$/, '') + end);
}

function units(text: string, kind: Kind): Node[] {
  const ls = text.split('\n').flatMap(l => l.split(/(?<=[;:.])\s+(?=(?:\d+(?:-\w+)?(?:\.\d+)*[.)]|[a-z]{1,2}(?:-\w+)?(?:\.\d+)?\))\s)/));
  const ns = buildTree(ls);
  const flatKind = (n: Node): Node[] => n.kind === kind ? [n] : [n];
  return ns.flatMap(flatKind);
}

export function applyOp(a: Article, path: Step[], op: Op): Applied {
  const spot = resolve(a, path);
  if (typeof spot === 'string') return fail(spot);
  const doubts: string[] = [];

  const edit = (find: string, change: (t: string, i: number) => string, every: boolean): Applied => {
    const want = squash(find);
    let ps = pieces(spot.nodes, spot.alinea);
    for (const fold of [(s: string) => s, loose]) {
      const found: { p: Piece; at: number[] }[] = [];
      for (const p of ps) {
        const t = p.get();
        let at = hits(fold(t), fold(want));
        if (spot.period) {
          const r = pick(periods(t), spot.period);
          at = r ? at.filter(i => i >= r[0] && i < r[1]) : [];
        }
        if (at.length) found.push({ p, at });
      }
      const n = found.reduce((s, f) => s + f.at.length, 0);
      if (!n) continue;
      if (fold !== loose || false) { /* exact match */ } else doubts.push('parole trovate solo ignorando maiuscole o accenti');
      if (n > 1 && !every) doubts.push(`le parole ricorrono ${n} volte: modificata la prima`);
      for (const f of found) {
        for (const i of [...f.at].reverse()) {
          if (!every && (f !== found[0] || i !== f.at[0])) continue;
          f.p.set(tidy(change(f.p.get(), i)));
        }
        if (!every) break;
      }
      return { ok: true, doubts };
    }
    return fail(`parole non trovate: «${want.slice(0, 80)}»`);
  };

  switch (op.t) {
    case 'repealAct': case 'setAnnex': return fail('riguarda l\'intero atto');
    case 'replaceWords': {
      const old = squash(op.old), text = squash(op.text);
      if (op.to === undefined && !op.toEnd) return edit(old, (t, i) => t.slice(0, i) + text + t.slice(i + old.length), op.every);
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
        if (op.toEnd && /[.;]$/.test(cut) && !/[.;]$/.test(text)) tail = cut.slice(-1) + tail;
        return t.slice(0, i) + text + tail;
      }, false);
      return missing ? fail(`parole non trovate: «${op.to!.slice(0, 80)}»`) : r;
    }
    case 'insertWords': {
      const anchor = squash(op.anchor), text = squash(op.text);
      return edit(anchor, (t, i) => op.where === 'after'
        ? `${t.slice(0, i + anchor.length)} ${text}${/^[\s,;.:)]/.test(t.slice(i + anchor.length)) || !t.slice(i + anchor.length) ? '' : ' '}${t.slice(i + anchor.length)}`
        : `${t.slice(0, i)}${text} ${t.slice(i)}`, op.every);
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
        last.text = tidy(`${last.text.slice(0, r[0])}${join(last.text.slice(r[0], r[1]))} ${last.text.slice(r[1])}`);
      } else last[field] = join(last[field]);
      return { ok: true, doubts };
    }
    case 'repealUnit': case 'replaceUnit': {
      const kind = op.units[0]!.kind;
      if (kind === 'period') {
        for (const u of [...op.units].reverse()) {
          const p = pieces(spot.nodes, spot.alinea);
          if (p.length > 1 && !spot.alinea) doubts.push('periodo in un comma con elenco');
          const t = p[0]?.get() ?? '', r = pick(periods(t), u.num);
          if (!r) return fail('periodo non trovato');
          const mid = op.t === 'replaceUnit' ? (u === op.units[0] ? hideBreaks(squash(closed(op.text))) : '') : GONE('PERIODO');
          p[0]!.set(tidy(`${t.slice(0, r[0])}${mid} ${t.slice(r[1])}`));
        }
        return { ok: true, doubts };
      }
      if (kind === 'alinea') {
        if (op.t !== 'replaceUnit') return fail('soppressione di alinea');
        spot.nodes[0]!.text = squash(op.text);
        return { ok: true, doubts };
      }
      if (kind === 'rubric') {
        const r = a.nodes.find(n => n.kind === 'rubric');
        if (!r || op.t !== 'replaceUnit') return fail('rubrica non trovata');
        const t = squash(op.text);
        r.text = /^\(.*\)\.?$/.test(r.text) && !/^\(/.test(t) ? `(${t})${r.text.endsWith('.') && !t.endsWith('.') ? '.' : ''}` : t;
        return { ok: true, doubts };
      }
      const found: { n: Node; list: Node[] }[] = [];
      for (const u of op.units) {
        const s = resolve(a, [...path, u]);
        if (typeof s === 'string') return fail(s);
        found.push({ n: s.nodes[0]!, list: s.list });
      }
      if (op.t === 'repealUnit') {
        for (const { n } of found) { n.text = GONE(GONE_NAME[n.kind]!); n.kids = []; n.tail = ''; }
        return { ok: true, doubts };
      }
      const fresh = units(closed(op.text), found[0]!.n.kind);
      if (fresh.length === 0) return fail('testo sostitutivo vuoto');
      const first = found[0]!;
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
        const p = pieces(spot.nodes, spot.alinea)[0]; if (!p) return fail('comma non trovato');
        const t = p.get(), r = op.anchor ? pick(periods(t), op.anchor.num) : undefined;
        if (!r) return fail('periodo non trovato');
        const cut = op.where === 'after' ? r[1] : r[0];
        const add = hideBreaks(squash(closed(op.text)));
        p.set(tidy(op.where === 'after' ? `${t.slice(0, cut)}${JOIN} ${add} ${t.slice(cut)}` : `${t.slice(0, cut)}${add}${JOIN} ${t.slice(cut)}`));
        return { ok: true, doubts };
      }
      const fresh = units(closed(op.text), 'comma');
      if (!fresh.length) return fail('testo da inserire vuoto');
      // A text dated before the edit may already show it; adding it again would print it twice.
      const added = squash(flat(fresh));
      if (added.length > 40 && squash(flat(a.nodes)).includes(added)) doubts.push('il testo da aggiungere e\' gia\' presente: possibile doppia applicazione');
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
      for (const n of fresh) n.fresh = true;
      list.splice(at, 0, ...fresh);
      return { ok: true, doubts };
    }
  }
}

const HEAD = new RegExp(`^\\s*"?${ART_HEAD}\\s*`, 'i');
/** Read whole articles out of quoted text ("Art. 5-bis. (Titolo). - 1. ..."). */
export function readArticles(text: string, annex: string): Article[] {
  const parts = text.split(ART_SPLIT).filter(p => HEAD.test(p));
  return parts.map(p => {
    const m = HEAD.exec(p)!;
    const body = p.slice(m[0].length);
    const h = /^\s*(\((?:[^()]|\([^()]*\))*\)\.?)\s*(?:[-–.]+\s*)*/.exec(body);
    const rest = (h ? body.slice(h[0].length) : body.replace(/^\s*[-–]\s*/, ''));
    const ls = rest.split('\n').flatMap(l => l.split(/(?<=[;:.])\s+(?=(?:\d+(?:-\w+)?(?:\.\d+)*[.)]|[a-z]{1,2}(?:-\w+)?\))\s)/));
    const nodes = buildTree(ls);
    if (h) nodes.unshift(node('rubric', '', '', squash(h[1]!).replace(/\)\.$/, ')')));
    return { annex, id: normNum(m[1]!), label: `Art. ${m[1]}.`, nodes, raw: ls, notes: [] };
  });
}

export interface ArticleResult { article?: Article; repealed?: boolean; edits: { edit: Edit; ok: boolean; doubts: string[] }[] }

/** Apply, in order, every edit that one act makes to one article. */
export function applyAll(before: Article | undefined, edits: Edit[]): ArticleResult {
  let cur = before ? clone(before) : undefined, repealed = false;
  const log: ArticleResult['edits'] = [];
  for (const e of edits) {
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
      if (mine) { cur = mine; r = { ok: true, doubts: [] }; } else r = fail('articolo non leggibile nel testo nuovo');
    } else if (op.t === 'repealUnit' && op.units[0]!.kind === 'article') {
      if (cur) { cur.nodes = [node('comma', '', '', GONE('ARTICOLO'))]; repealed = true; r = { ok: true, doubts: [] }; }
      else r = fail('articolo da abrogare non trovato');
    } else if (op.t === 'repealAct') {
      if (cur) { cur.nodes = [node('comma', '', '', GONE('ARTICOLO'))]; repealed = true; r = { ok: true, doubts: [] }; }
      else r = fail('articolo da abrogare non trovato');
    } else if (!cur) r = fail('articolo da modificare non trovato');
    else r = applyOp(cur, e.path, op);
    // Words changed throughout an act need not stand in this article.
    if (e.everywhere && !r.ok) r = { ok: true, doubts: [] };
    log.push({ edit: e, ok: r.ok, doubts: [...new Set([...e.doubts, ...r.doubts])] });
  }
  const clean = (n: Node) => { n.text = n.text.replaceAll(JOIN, ''); n.tail = n.tail.replaceAll(JOIN, ''); delete n.fresh; n.kids.forEach(clean); };
  cur?.nodes.forEach(clean);
  return { article: cur, repealed, edits: log };
}
