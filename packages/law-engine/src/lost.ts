import { labelOf } from './structure.ts';
import { all, isEl, kid, kids, text, type El } from './xml.ts';

/**
 * Normattiva's XML export drops some passages from the body when a later act
 * inserted them, but still carries them in its list of changes. This puts them
 * back where they can only belong. What cannot be placed marks the article as
 * incomplete, so that nobody takes the export for the official text.
 */
const bare = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
/** The first `n` characters or so of an element's text. */
const start = (e: El, n: number): string => { let s = ''; for (const k of e.kids) { if (s.length >= n) break; s += isEl(k) ? start(k, n - s.length) : k; } return s; };
const p = (t: string): El => ({ name: 'p', attrs: {}, kids: [t] });

/** "b" < "b-bis" < "c"; "2" < "2-bis" < "10". */
const LATIN = ['', 'bis', 'ter', 'quater', 'quinquies', 'sexies', 'septies', 'octies', 'novies', 'decies', 'undecies', 'duodecies', 'terdecies', 'quaterdecies', 'quinquiesdecies', 'sexiesdecies'];
function key(num: string): [number, string, number] | undefined {
  const m = /^(\d+|[a-z]{1,2})(?:-([a-z]+))?$/.exec(num); if (!m) return undefined;
  const l = LATIN.indexOf(m[2] ?? ''); if (l < 0) return undefined;
  return /^\d/.test(m[1]!) ? [+m[1]!, '', l] : [m[1]!.length, m[1]!, l];
}
const less = (a: string, b: string): boolean | undefined => {
  const x = key(a), y = key(b); if (!x || !y) return undefined;
  return x[0] !== y[0] ? x[0] < y[0] : x[1] !== y[1] ? x[1] < y[1] : x[2] < y[2];
};
const labelIn = (e: El) => { const n = kid(e, 'num'); return n ? labelOf(`${text(n).replace(/[()\s]*\(\(/g, '').trim()} x`)?.num : undefined; };

/** Repairs `act` in place. Returns the articles whose text is still incomplete. */
export function restoreLost(act: El): Set<El> {
  const bad = new Set<El>(), changes = new Map<number, string>();
  for (const m of all(act, 'textualMod')) {
    const id = /^#ins_(\d+)$/.exec(kid(m, 'destination')?.attrs.href ?? '');
    const t = kid(m, 'new'); if (id && t) changes.set(+id[1]!, text(t));
  }
  const bodies = kids(act).filter(k => k.name === 'body' || k.name === 'attachments');
  // Document order: which insertion and which list each place stands after.
  interface Place { at: number; article: El }
  const seen = new Map<number, Place>(), blanks: (Place & { e: El })[] = [], rows: (Place & { parent: El; e: El; num: string; kind: string })[] = [];
  let at = 0;
  const walk = (e: El, article: El | undefined) => {
    for (const k of kids(e)) {
      at++;
      const here = k.name === 'article' ? k : article;
      const id = /^ins_(\d+)$/.exec(k.attrs.eId ?? '');
      if (here) {
        if (id && k.name === 'ins') seen.set(+id[1]!, { at, article: here });
        if (k.name === 'paragraph' && !kid(k, 'num') && !text(k).trim()) blanks.push({ at, article: here, e: k });
        const num = k.name === 'paragraph' || k.name === 'point' ? labelIn(k) : undefined;
        if (num) rows.push({ at, article: here, parent: e, e: k, num, kind: k.name });
      }
      walk(k, here);
    }
  };
  for (const b of bodies) walk(b, undefined);
  // Insertions that kept their text but lost their tag still tell where we are.
  const heads = new Map<string, Place | null>();
  for (const r of rows) { const h = bare(start(r.e, 200)).slice(0, 60); if (h.length > 20) heads.set(h, heads.has(h) ? null : r); }
  for (const [id, t] of changes) if (!seen.has(id)) { const h = heads.get(bare(t.slice(0, 300)).slice(0, 60)); if (h) seen.set(id, h); }
  // For each row, the one after it in the same list, and whether it opens the list.
  const after = new Map<El, typeof rows[0]>(), opens = new Set<El>(), last = new Map<El, typeof rows[0]>();
  for (const r of rows) { const l = last.get(r.parent); if (l) after.set(l.e, r); else opens.add(r.e); last.set(r.parent, r); }
  const maybe = [...changes.keys()].some(id => !seen.has(id));
  const whole = maybe ? bare(bodies.map(text).join(' ')) : '', order = [...seen.keys()].sort((a, b) => a - b);
  const lost = [...changes].filter(([id, t]) => {
    if (seen.has(id)) return false;
    const a = bare(t.slice(0, 300)).slice(0, 60), z = bare(t.slice(-300)).slice(-60);
    return a.length > 3 && !whole.includes(a) && !whole.includes(z);
  }).sort((a, b) => a[0] - b[0]);
  for (const [id, t] of lost) {
    const lo = seen.get(order.filter(o => o < id).pop() ?? -1), hi = seen.get(order.find(o => o > id) ?? -1);
    const inside = (x: Place) => x.at > (lo?.at ?? 0) && x.at < (hi?.at ?? Infinity);
    const l = labelOf(t.replace(/^[\s(]*\(\(\s*/, '').trim());
    const spots: { list: El[]; after: El; article: El; gap: boolean; before?: boolean }[] = [];
    if (l && l.num !== '1' || l && l.kind !== 'comma') for (let i = 0; i < rows.length; i++) {
      const r = rows[i]!, next = after.get(r.e);
      if (r.kind !== (l.kind === 'comma' ? 'paragraph' : 'point') || /^\d/.test(r.num) !== /^\d/.test(l.num)) continue;
      const first = opens.has(r.e);
      if (next && r.article !== next.article) continue;
      if (less(r.num, l.num) && (!next || less(l.num, next.num)) && (!hi || r.at < hi.at) && (!lo || !next || next.at > lo.at))
        spots.push({ list: r.parent.kids as El[], after: r.e, article: r.article, gap: next ? !l.num.includes('-') : /;\s*$/.test(text(r.e).replace(/\)\)\s*$/, '')) });
      // A list that starts at c) lacks what came before.
      if (first && !/^(?:a|1)$/.test(r.num) && less(l.num, r.num) && (!lo || r.at > lo.at) && (!hi || r.at <= hi.at))
        spots.push({ list: r.parent.kids as El[], after: r.e, before: true, article: r.article, gap: true });
    }
    // A list that jumps from a) to c), or whose last item ends with a semicolon, lacks an item.
    const gaps = spots.filter(s => s.gap), sure = spots.length === 1 ? spots[0] : gaps.length === 1 ? gaps[0] : undefined;
    if (sure) {
      const s = sure; s.list.splice(s.list.indexOf(s.after) + (s.before ? 0 : 1), 0, { name: 'paragraph', attrs: {}, kids: [p(t)] });
      continue;
    }
    if (spots.length) { if (spots.length < 4) for (const s of spots) bad.add(s.article); continue; }
    const free = blanks.filter(b => inside(b) && !b.e.kids.some(k => isEl(k) && k.name === 'p')
      && !rows.some(r => r.article === b.article && r.kind === 'paragraph'));
    const one = new Set(free.map(b => b.article));
    if (one.size === 1 || free.length && free[0]!.article === lo?.article) { free[0]!.e.kids = [p(t)]; continue; }
    if (one.size) for (const a of one) bad.add(a);
    else if (lo && lo.article === hi?.article) bad.add(lo.article);
  }
  // Repealed items keep a placeholder, so a list with a hole has lost an item, whatever the list of changes says.
  for (const b of bodies) for (const a of all(b, 'article')) for (const list of all(a, 'list')) {
    const nums = kids(list).filter(k => k.name === 'point' || k.name === 'paragraph').map(k => labelIn(k) ?? labelOf(text(k).replace(/^[\s(]*\(\(\s*/, '').trim())?.num);
    if (nums.length > 1 && nums.every(n => n !== undefined) && hole(nums as string[])) bad.add(a);
  }
  return bad;
}
const ALPHABET = 'abcdefghilmnopqrstuvz';
/** True when a run of labels does not start at a) or 1), or jumps over one. */
function hole(nums: string[]): boolean {
  const main = nums.filter(n => /^(?:[a-z]|\d+)$/.test(n));
  if (!main.length || main.length < nums.filter(n => !n.includes('-')).length) return false;
  const at = (n: string) => /^\d/.test(n) ? +n : /[jkwxy]/.test(n) ? NaN : ALPHABET.indexOf(n) + 1;
  const xs = main.map(at);
  if (xs.some(Number.isNaN) || new Set(main.map(n => /^\d/.test(n))).size > 1) return false;
  return xs[0] !== 1 || xs.some((x, i) => i > 0 && x > xs[i - 1]! + 1);
}
