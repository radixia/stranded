import { GONE, periods, type Applied } from './apply.ts';
import type { Op } from './directives.ts';
import { LATIN, node, type Article, type Node } from './model.ts';
import { closed } from './quotes.ts';

/**
 * Annexes, tables and schedules.
 *
 * An annex is named by segments, outer to inner: "parte-ii/allegato-iv",
 * "tabella-a", "parte-i/tariffa". The same name is worked out from the title
 * Normattiva gives a document, from the editors' list and from an instruction,
 * so the reader, the applier and the scorer meet on it.
 *
 * Inside an annex the text is kept line by line as printed: annexes mix
 * headings, points, lists and tables too freely for one tree.
 */

const ORDINAL: Record<string, string> = { prima: 'i', primo: 'i', seconda: 'ii', secondo: 'ii', terza: 'iii', terzo: 'iii', quarta: 'iv', quarto: 'iv', quinta: 'v', quinto: 'v', sesta: 'vi', sesto: 'vi', settima: 'vii', settimo: 'vii', ottava: 'viii', ottavo: 'viii', nona: 'ix', nono: 'ix', decima: 'x', decimo: 'x' };
const ORD = Object.keys(ORDINAL).join('|');
/** "II-septies", "A.1", "3A", "I.12", "B bis", "1". Roman numerals and single letters are capitals in print. */
export const AID = `(?:(?:[IVXLC]+|[A-Z]{1,2}|\\d+[A-Z]?)(?![a-zA-Z]))(?:\\.\\d+)*(?:[ -](?:${LATIN})(?![\\w]))?`;
const DOC = 'allegat[oi]|tabell[ae]|tariff[ae]|elenc[oi]|anness[oi]|appendic[ei]|prospett[oi]|quadr[oi]';
const SINGULAR: Record<string, string> = { alle: 'allegato', tabe: 'tabella', tari: 'tariffa', elen: 'elenco', anne: 'annesso', appe: 'appendice', pros: 'prospetto', quad: 'quadro' };
export const docWord = (w: string) => SINGULAR[w.toLowerCase().slice(0, 4)] ?? w.toLowerCase();
export const normId = (s: string) => ORDINAL[s.toLowerCase()] ?? s.toLowerCase().trim().replace(/[\s-]+/g, '-');

const OUTER = ['parte', 'titolo', 'sezione', 'capo'];
const order = (segs: string[]) => [...segs].sort((a, b) => rankSeg(a) - rankSeg(b));
const rankSeg = (s: string) => { const i = OUTER.indexOf(s.split('-')[0]!); return i < 0 ? OUTER.length : i; };
const NAME = new RegExp(`(?<![\\p{L}\\d])(?:(parte|titolo|sezione)[ -]*(${AID}|${ORD})|(${DOC})(?:[ -]*(?:n[. ]+)?(${AID}))?)(?![\\p{L}\\d])`, 'giu');

/** Segments named in a title: "Parte II - Allegato IV bis" gives parte-ii, allegato-iv-bis. */
export function segments(name: string): string[] {
  const out: string[] = [];
  for (const m of name.matchAll(NAME)) {
    if (m[1]) out.push(`${m[1].toLowerCase()}-${normId(m[2]!)}`);
    // "Allegati-Allegato 3": the plural is only the box the annexes are kept in.
    else if (m[4]) out.push(`${docWord(m[3]!)}-${normId(m[4])}`);
    else out.push(docWord(m[3]!));
  }
  const full = out.filter(s => /-/.test(s)), bare = full.some(isDoc) ? undefined : out.find(s => !/-/.test(s));
  return order(bare ? [...full, bare] : full);
}
export const annexKey = (name: string): string => segments(name).join('/');
/** An identity of a whole annex, as opposed to an article number. */
export const isAnnexKey = (id: string) => new RegExp(`^(?:parte|titolo|sezione|${Object.values(SINGULAR).join('|')})(?:-|/|$)`).test(id);

/** "art. 5", or "allegato II-bis" for a whole annex. */
export const unitName = (id: string) => !isAnnexKey(id) ? `art. ${id}` : id.split('/').map(s => s.replace(/-(\S)/, ' $1').replace(/ ([ivxlc]+)(?=-|$)/, x => x.toUpperCase()).replace(/ [a-z]$/, x => x.toUpperCase())).join(', ');

const ROMAN: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
/** "ii-bis" and "2-bis" name the same annex when only one of them exists. */
const arabic = (seg: string) => seg.replace(/-([ivxlc]+)(?=-|$)/, (_, r: string) =>
  `-${[...r].reduce((s, c, i) => s + (ROMAN[c]! < (ROMAN[r[i + 1] ?? ''] ?? 0) ? -ROMAN[c]! : ROMAN[c]!), 0)}`);
const isDoc = (s: string) => rankSeg(s) === OUTER.length;

/** One step inside an annex. */
export interface Slot { kind: 'part' | 'section' | 'title' | 'table' | 'point' | 'letter' | 'note' | 'period' | 'line' | 'column' | 'alinea' | 'hint'; num: string; word: string }
export interface Found { article?: Article; doubt?: string }

/** Find the annex an instruction names among the documents an act has. */
export function findAnnex(all: Article[], key: string, inner: Slot[] = [], alone = true): Found {
  const docs = all.filter(a => a.annex && (isAnnexKey(a.id) || !a.id));
  const want = key.split('/'), doc = want.filter(isDoc);
  const segs = docs.map(a => ({ a, s: a.id.split('/') }));
  const has = (s: string[], x: string) => s.includes(x);
  const exact = segs.filter(({ s }) => s.length === want.length && want.every(w => has(s, w)));
  if (exact.length === 1) return { article: exact[0]!.a };
  if (exact.length > 1) return { doubt: `piu' allegati con lo stesso nome: ${key}` };
  // "tabella A, parte III": the part may be a document of its own, or a heading inside the table.
  const part = inner[0]?.kind === 'part' ? `parte-${inner[0].num}` : '';
  const tests: ((s: string[]) => boolean)[] = [
    s => !!part && doc.every(d => has(s, d)) && has(s, part),
    s => doc.length > 0 && has(s, doc[0]!) && s.filter(x => !isDoc(x)).every(x => has(want, x)) && want.filter(x => !isDoc(x)).every(x => has(s, x)),
    s => want.length === 1 && has(s, want[0]!),
    s => want.length === s.length && want.every((w, i) => arabic(w) === arabic(s[i]!)),
    // "tabella A" of an act whose tables are filed together, without a letter.
    s => s.length === 1 && doc.length > 0 && s[0] === doc[0]!.split('-')[0],
  ];
  for (const t of tests) {
    const hit = segs.filter(({ s }) => t(s));
    if (hit.length === 1) return { article: hit[0]!.a };
    if (hit.length > 1) return { doubt: `piu' allegati corrispondono a ${key}` };
  }
  // The act has a single annex and the instruction gives it no number.
  if (alone && !/-/.test(key) && docs.length === 1) return { article: docs[0]! };
  return { doubt: `allegato non trovato: ${key}` };
}

const words = (s: string) => s.toUpperCase().replace(/[’`]/g, "'").replace(/\bPER L'ATTUAZIONE\b/g, 'DI ATTUAZIONE').replace(/[^A-Z0-9]+/g, ' ').trim();
/** Whether a named collection of articles ("codice civile", "allegato 1") is this document. */
export function sameBook(want: string, name: string): boolean {
  if (isAnnexKey(want)) { const s = segments(name); return want.split('/').every(w => s.includes(w) || !isDoc(w) && s.every(isDoc)); }
  // "Allegato 1 Codice dei mulini" is that code too.
  const n = words(name), w = words(want);
  return n.startsWith(w) || n.replace(/^(?:ALLEGATO|ANNESSO)(?: (?:\d+|[IVXLC]+|[A-Z]))?(?: |$)/, '').startsWith(w);
}
/**
 * The article an instruction means. An act can hold two articles with one
 * number: its own and that of the code or regulation it approves.
 */
export function findArticle(all: Article[], annex: string, id: string): { article?: Article; doubt?: string } {
  const c = all.filter(a => a.id === id);
  // "Testo unico" may be only what people call an act whose articles are its own.
  const named = annex ? c.find(a => a.annex && sameBook(annex, a.annex)) : undefined;
  // "Articolo 13 della tariffa": the annex may be filed as "Allegato A" and call itself a tariff only inside.
  const word = annex.split('/').find(isDoc);
  if (word && !named && isAnnexKey(annex)) {
    const inside = c.filter(a => a.annex && new RegExp(`\\b${word.replace(/-/g, ' ')}\\b`, 'i').test(a.raw.slice(0, 4).join(' ').slice(0, 300)));
    if (inside.length === 1) return { article: inside[0]! };
    if (c.length > 1) return { doubt: `articolo ${id} non trovato in ${annex}` };
  }
  const hit = named ?? c.find(a => !a.annex);
  if (hit) return { article: hit, ...(!named && c.length > 1 ? { doubt: `l'articolo ${id} esiste sia nell'atto sia in un suo allegato` } : {}) };
  if (c.length === 1) return { article: c[0]! };
  return c.length ? { doubt: `piu' allegati hanno un articolo ${id}` } : {};
}

/** Lines of an annex as its body: never re-ordered, one node each. */
export const annexNodes = (lines: string[]): Node[] => lines.map(l => node('comma', '', '', l));
/** Name of the annex as printed at its top, without its title. */
export const HEADING = new RegExp(`^\\W*(?:${DOC})(?:\\s*(?:n[. ]+)?${AID})?`, 'i');

// ---- applying ---------------------------------------------------------

export const TABLE = /\|.*\||[-=_]{8,}|\+-{3,}|\.{6,}/;
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A label as printed: "2-bis" also as "2 bis" and "2.bis". */
const lab = (n: string) => esc(n).replace(/-/g, '[ .-]?');

interface Range { from: number; to: number; /** The end was given by the next unit of the series, a heading or the scope. */ sure: boolean }
const HEAD_WORD: Partial<Record<Slot['kind'], string>> = { part: 'PARTE', section: 'SEZIONE', title: 'TITOLO', table: 'TABELLA' };
const RANK: Record<Slot['kind'], number> = { title: 1, part: 2, section: 3, table: 4, point: 5, letter: 6, note: 5, line: 6, column: 6, hint: 6, alinea: 7, period: 8 };
const NAMES: Record<Slot['kind'], string> = { title: 'titolo', part: 'parte', section: 'sezione', table: 'tabella', point: 'punto', letter: 'lettera', note: 'nota', line: 'riga', column: 'colonna', alinea: 'alinea', period: 'periodo', hint: 'posizione' };
const ordOf = (roman: string) => Object.entries(ORDINAL).filter(([, v]) => v === roman).map(([k]) => k);

type Style = { open: string; close: string };
/** Ways a point is numbered at the start of a line. The next one must use the same. */
const STYLES: Style[] = [
  { open: '', close: '\\)' }, { open: '', close: '\\.(?!\\d)' }, { open: '', close: '\\s*[-–](?![\\d\\w])' }, { open: '\\u2308', close: '\\.?\\u230b' },
  { open: 'n\\.\\s*', close: '\\)?' }, { open: '(?:punto|numero|voce|n\\.)\\s*', close: '\\)?' }, { open: '\\(', close: '\\)' }, { open: '', close: '(?=\\s)' },
];
const NUMBER = `\\d+(?:\\.\\d+)*(?:[ .-]?(?:${LATIN}))?(?:\\.\\d+)*`;

/** Range of one unit within a range of the text, or why it cannot be told. */
function unit(t: string, r: Range, p: Slot): Range | string {
  const s = t.slice(r.from, r.to), what = `${p.word || NAMES[p.kind]} ${p.num}`;
  const starts = (re: string, flags = 'g') => [...s.matchAll(new RegExp(`(?<=^|\\n)[ "(«]*${re}`, flags))].map(m => m.index);
  const heads = (above: number) => Object.entries(HEAD_WORD).filter(([k]) => RANK[k as Slot['kind']] <= above).map(([, w]) => `${w}\\b`).join('|');
  if (HEAD_WORD[p.kind]) {
    const w = p.kind === 'table' ? p.word.toUpperCase() : HEAD_WORD[p.kind]!, id = [lab(p.num), ...ordOf(p.num)].join('|');
    let at = starts(`${w}\\s+(?:n\\.\\s*)?(?:${id})(?![\\w.]\\w|\\w|[ -](?:${LATIN})\\b)`, 'gi');
    let next = `(?:${heads(RANK[p.kind])}${p.kind === 'table' ? `|${w}` : ''})\\s+(?:${AID}|${ORD.toUpperCase()}|${ORD})(?!\\w)`;
    // "A. Istruzioni", "B. Modulo": parts printed with the letter alone.
    if (!at.length && /^[a-z]$|^[ivx]+$/.test(p.num)) {
      at = [...s.matchAll(new RegExp(`(?:^|\\n|\\s)(?=${p.num.toUpperCase()}\\. ?[A-Z])`, 'g'))].map(m => m.index + m[0].length);
      next = /^[a-z]$/.test(p.num) ? `${String.fromCharCode(p.num.charCodeAt(0) + 1).toUpperCase()}\\. ?[A-Z]` : '[IVX]+\\. ?[A-Z]';
    }
    if (!at.length) return `${what} non trovata`;
    if (at.length > 1) return `${what} presente piu' volte`;
    const from = at[0]!, after = new RegExp(`\\n[ "(«]*(?:${next})`, 'gi');
    after.lastIndex = from + 1;
    const e = after.exec(s);
    return { from: r.from + from, to: e ? r.from + e.index : r.to, sure: true };
  }
  if (p.kind === 'point') {
    const styles = /\./.test(p.num) ? [STYLES[0]!, STYLES[1]!, STYLES[2]!, STYLES[7]!, ...STYLES.slice(3, 7)] : STYLES;
    for (const st of styles) {
      const at = starts(`${st.open}${lab(p.num)}${st.close}`, 'gi');
      if (!at.length) continue;
      if (at.length > 1) return `${what} presente piu' volte nell'allegato`;
      const from = at[0]!, depth = p.num.split('.').length;
      // The next label of the same style that is not one of its own sub-points.
      const re = new RegExp(`\\n[ "(«]*(?:(${st.open}(${NUMBER})${st.close})|(?:${heads(4)})\\s+(?:${AID}|${ORD})(?!\\w)|[-=_]{5,}|\\(\\*?\\d*\\)\\s)`, 'gi');
      re.lastIndex = from + 1;
      let end = s.length, sure = false;
      for (let m; (m = re.exec(s));) {
        if (m[2] && m[2].split('.').length > depth && m[2].startsWith(p.num.replace(/-.*/, '') + '.')) continue;
        end = m.index; sure = !!m[2]; break;
      }
      const own = s.slice(from, end);
      return { from: r.from + from, to: r.from + end, sure: sure || !own.includes('\n') };
    }
    return `${what} non trovato`;
  }
  if (p.kind === 'letter') {
    let at = starts(`${lab(p.num)}\\)`, 'g'), inline = false;
    if (!at.length) at = starts(`${lab(p.num.toUpperCase())}[.)]`, 'g');
    if (!at.length) { at = [...s.matchAll(new RegExp(`(?<=[;:.,] )${lab(p.num)}\\) `, 'g'))].map(m => m.index); inline = true; }
    if (!at.length) return `${what} non trovata`;
    if (at.length > 1) return `${what} presente piu' volte: manca il punto a cui appartiene`;
    const from = at[0]!;
    const re = inline ? new RegExp(`(?<=[;:.,]) (?=[a-z]{1,2}(?:-(?:${LATIN}))?\\) )|\\n`, 'g') : new RegExp(`\\n[ "(«]*(?:[a-z]{1,2}(?:[ -](?:${LATIN}))?\\)|\\d+(?:-\\w+)?[).])`, 'gi');
    re.lastIndex = from + 1;
    const e = re.exec(s);
    const own = s.slice(from, e ? e.index : s.length);
    return { from: r.from + from, to: r.from + (e ? e.index : s.length), sure: !!e || !own.includes('\n') };
  }
  if (p.kind === 'note') {
    const at = starts(`(?:NOTA\\s*)?\\(?${lab(p.num)}\\)`, 'gi');
    if (at.length !== 1) return at.length ? `${what} presente piu' volte` : `${what} non trovata`;
    const e = /\n[ "(«]*(?:NOTA\s*)?\(?(?:\d+|\*+|[a-z])\)/gi; e.lastIndex = at[0]! + 1;
    const x = e.exec(s);
    return { from: r.from + at[0]!, to: r.from + (x ? x.index : s.length), sure: !!x || !s.slice(at[0]!).includes('\n') };
  }
  if (p.kind === 'alinea') {
    const e = s.indexOf('\n');
    return { from: r.from, to: e < 0 ? r.to : r.from + e, sure: e >= 0 };
  }
  if (p.kind === 'period') {
    const ps = periods(s.replace(/\n/g, ' ')), n = +p.num.slice(1), x = n < 0 ? ps[ps.length + n] : ps[n - 1];
    return x ? { from: r.from + x[0], to: r.from + x[1], sure: true } : 'periodo non trovato';
  }
  return `modifica di una ${NAMES[p.kind]} di tabella: da fare a mano`;
}

const wordy = (c: string | undefined) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
function hits(t: string, what: string): [number, number][] {
  const re = new RegExp(esc(squash(what)).replace(/ /g, '\\s+'), 'g'), out: [number, number][] = [];
  for (const m of t.matchAll(re)) {
    const e = m.index + m[0].length;
    if (wordy(m[0][0]) && wordy(t[m.index - 1]) || wordy(m[0][m[0].length - 1]) && wordy(t[e])) continue;
    out.push([m.index, e]);
  }
  return out;
}

export function applyAnnex(a: Article, places: Slot[], op: Op, name = a.id, withAct = false): Applied {
  let t = a.nodes.map(n => n.text).join('\n');
  const doubts: string[] = [], no = (why: string): Applied => ({ ok: false, doubts: [why] });
  const done = (): Applied => { a.nodes = annexNodes(t.split('\n').map(squash).filter(Boolean)); return { ok: true, doubts: [...new Set(doubts)] }; };
  const splice = (f: number, e: number, s: string) => { t = t.slice(0, f) + s + t.slice(e); };
  const inTable = (r: { from: number; to: number }) => {
    const f = t.lastIndexOf('\n', r.from - 1) + 1, e = t.indexOf('\n', r.to);
    return TABLE.test(t.slice(f, e < 0 ? t.length : e));
  };
  // Tables filed together: the one named is a part of this text.
  const seg = name.split('/').find(s => isDoc(s) && s.includes('-')), box = seg && !a.id.includes('-') && isDoc(a.id) && a.nodes.length ? seg.split('-') : undefined;
  if (box) {
    const word = box[0]!, slot: Slot = { kind: 'table', num: box.slice(1).join('-'), word };
    if (op.t === 'setAnnex' || op.t === 'repealAct') {
      const r = unit(t, { from: 0, to: t.length, sure: true }, slot);
      if (typeof r === 'string') return no(r);
      splice(r.from, r.to, op.t === 'setAnnex' ? op.raw.join('\n') : GONE('PROVVEDIMENTO'));
      doubts.push(`${word} ${slot.num} dentro un documento con piu' tabelle: controllare i confini`);
      return done();
    }
    if (typeof unit(t, { from: 0, to: t.length, sure: true }, slot) !== 'string') places = [slot, ...places];
  }
  if (op.t === 'setAnnex') { t = op.raw.join('\n'); return done(); }

  let scope: Range = { from: 0, to: t.length, sure: true };
  // Rows, columns and titles given in words narrow nothing safely: they only help to choose, and to say when a choice was made.
  const soft = (p: Slot) => p.kind === 'hint' || p.kind === 'line' || p.kind === 'column';
  const hints = places.filter(soft); places = places.filter(p => !soft(p));
  if (hints.length && op.t !== 'replaceWords' && op.t !== 'insertWords') return no('posizione indicata da una riga, una colonna o un titolo: da fare a mano');
  for (const [i, p] of places.entries()) {
    // The part is the document itself: "tariffa, parte I".
    if (!i && p.kind === 'part' && a.id.split('/').includes(`parte-${p.num}`)) continue;
    const r = unit(t, scope, p);
    if (typeof r === 'string') return no(r);
    scope = { ...r, to: Math.min(r.to, scope.to) };
  }
  const find = (what: string, from = scope.from): [number, number][] =>
    hits(t.slice(from, scope.to), what).map(([f, e]) => [f + from, e + from]);
  const line = (s: string) => s.split('\n').map(squash).filter(Boolean).join('\n');

  switch (op.t) {
    case 'replaceWords': case 'insertWords': {
      const key = op.t === 'insertWords' ? op.anchor : op.old;
      let h = find(key);
      if (h.length > 1 && !op.every) for (const p of hints) {
        const at = p.num ? find(p.num) : [];
        const after = at.length === 1 ? h.filter(([f]) => f >= at[0]![1]) : [];
        if (after.length) { h = after; doubts.push(`le parole ricorrono piu' volte: scelte le prime dopo «${p.num.slice(0, 60)}»`); break; }
      }
      if (!h.length) return no(TABLE.test(t.slice(scope.from, scope.to)) ? `parole non trovate nella tabella, che puo' averle spezzate: «${key.slice(0, 80)}»` : `parole non trovate: «${key.slice(0, 80)}»`);
      if (h.length > 1 && !op.every) doubts.push(`le parole ricorrono ${h.length} volte ${scope.to - scope.from < t.length ? 'nel punto indicato' : 'nell\'allegato'}: modificata la prima`);
      for (const [f, e0] of (op.every ? h : h.slice(0, 1)).reverse()) {
        let e = e0;
        const add = squash(op.text);
        if (inTable({ from: f, to: e })) doubts.push('modifica dentro una tabella: controllare l\'allineamento');
        if (op.t === 'insertWords') {
          if (op.where === 'after') splice(e, e, `${/^[,;.:)]/.test(add) ? '' : ' '}${add}${wordy(t[e]) ? ' ' : ''}`);
          else splice(f, f, `${add} `);
          continue;
        }
        if (op.to !== undefined) {
          const to = find(op.to, e)[0];
          if (!to) return no(`parole non trovate: «${op.to.slice(0, 80)}»`);
          e = to[1];
        } else if (op.toEnd) {
          e = op.toEnd === 'period' ? f + (periods(t.slice(f, scope.to).replace(/\n/g, ' '))[0]?.[1] ?? 0) : scope.to;
          if (!scope.sure && op.toEnd === 'unit') doubts.push('fine del punto non certa');
          if (/[.;]$/.test(t.slice(f, e)) && !/[.;]$/.test(add)) e--;
        }
        splice(f, e, add);
      }
      t = t.replace(/ +([,;.:)])/g, '$1').replace(/ {2,}/g, ' ');
      return done();
    }
    case 'append': case 'prepend': {
      if (!places.length) doubts.push('posizione nell\'allegato non indicata');
      if (!scope.sure) doubts.push('fine del punto non certa');
      if (inTable({ from: scope.to - 1, to: scope.to - 1 })) doubts.push('modifica dentro una tabella: controllare l\'allineamento');
      const add = op.text.includes('\n') ? line(op.text) : squash(op.text);
      if (op.t === 'prepend') { splice(scope.from, scope.from, `${add} `); return done(); }
      const cur = t.slice(scope.from, scope.to).trimEnd(), end = scope.from + cur.length;
      if (op.what === 'period' || /[\n]/.test(add)) splice(end, end, `${op.what === 'period' ? ' ' : '\n'}${add}`);
      else {
        const m = /[.;:,]$/.exec(cur);
        splice(m ? end - 1 : end, end, `${/^[,;.:)]/.test(add) ? '' : ' '}${m ? add.replace(/[.;:,]$/, '') + m[0] : add}`);
      }
      return done();
    }
    case 'repealUnit': case 'replaceUnit': {
      const us = op.units.flatMap(u => u.place ?? []);
      if (!us.length) return no('punto da modificare non identificato');
      const rs: { r: Range; p: Slot }[] = [];
      for (const p of us) {
        const r = unit(t, scope, p);
        if (typeof r === 'string') return no(r);
        if (!r.sure) doubts.push(`fine del ${p.word || NAMES[p.kind]} ${p.num} non certa`);
        if (TABLE.test(t.slice(r.from, r.to))) doubts.push('il punto contiene una tabella: controllare l\'allineamento');
        rs.push({ r, p });
      }
      rs.sort((x, y) => y.r.from - x.r.from);
      const first = rs[rs.length - 1]!;
      for (const { r, p } of rs) {
        const old = t.slice(r.from, r.to), label = /^\s*[^\s]*?[\d\w]+[)\].–-]*(?=\s|$)/.exec(old)?.[0] ?? '';
        if (op.t === 'repealUnit') {
          splice(r.from, r.to, p.kind === 'period' ? GONE('PERIODO') : `${label} ${GONE((p.word || NAMES[p.kind]).toUpperCase())}`);
        } else if (r !== first.r) splice(r.from, Math.min(r.to + 1, t.length), '');
        else {
          let s = line(/[.;:]\s*$/.test(old) ? closed(op.text) : op.text);
          if (p.kind === 'point' && !new RegExp(`^\\W*(?:n\\.\\s*|punto )?${lab(p.num)}\\W`, 'i').test(s) || p.kind === 'letter' && !new RegExp(`^\\W*${lab(p.num)}\\W`, 'i').test(s)) s = `${label} ${s}`;
          splice(r.from, r.to, s);
        }
      }
      return done();
    }
    case 'insertUnit': {
      const anchor = op.anchor?.place;
      if (anchor) {
        const r = unit(t, scope, anchor);
        if (typeof r === 'string') return no(r);
        const old = t.slice(r.from, r.to);
        if (anchor.kind !== 'period' && r.to < t.trimEnd().length && !/[.;:,»\"]\s*$/.test(op.text)) doubts.push('punteggiatura finale del testo aggiunto non indicata');
        if (op.where === 'before') splice(r.from, r.from, `${line(op.text)}\n`);
        else {
          if (!r.sure) doubts.push(`fine del ${anchor.word || NAMES[anchor.kind]} ${anchor.num} non certa`);
          if (anchor.kind === 'period') splice(r.to, r.to, ` ${squash(op.text)}`);
          else splice(r.to, r.to, `\n${line(/[.;]\s*$/.test(old) ? closed(op.text) : op.text)}`);
        }
        if (TABLE.test(old.split('\n').pop()!)) doubts.push('aggiunta accanto a una tabella: controllare l\'allineamento');
        return done();
      }
      if (!scope.sure) doubts.push('fine del punto non certa');
      if (!places.length && op.where !== 'start' && /\n[^\n]*(?:[-=_]{5,}|^\(\*?\d*\))/.test(t)) doubts.push('l\'allegato ha note finali: posizione da controllare');
      if (op.where === 'start') return no('posizione iniziale nell\'allegato da indicare a mano');
      splice(scope.to, scope.to, `\n${line(op.text)}`);
      return done();
    }
    case 'repealAct': {
      // Repealed with its act, an annex keeps the title Normattiva files it under; repealed alone, its printed one.
      const printed = HEADING.exec(t)?.[0], filed = HEADING.exec(a.annex.split(/ - |-(?=[A-Z])/).pop()!)?.[0];
      // Either form is found in the official text, and the instruction does not say which.
      if (withAct && (filed !== a.annex && a.annex.endsWith(filed ?? '') || printed && printed !== filed)) doubts.push('allegato abrogato con il suo atto: forma dell\'intestazione da controllare');
      t = `${(withAct ? undefined : printed) ?? filed ?? ''}\n${GONE('PROVVEDIMENTO')}`;
      return done();
    }
  }
  return no('modifica dell\'allegato non prevista');
}

/** The name, among those already in use, of the annex meant by a key that may be less or more complete. */
export function looseKey(key: string, inner: Slot[], used: string[]): string {
  if (used.includes(key)) return key;
  const named = used.filter(isAnnexKey).map(id => ({ annex: id, id, label: '', nodes: [], raw: [], notes: [] }));
  return findAnnex(named, key, inner, false)?.article?.id ?? key;
}
