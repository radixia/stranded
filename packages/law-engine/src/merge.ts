/**
 * Three versions of one text: `base`, what one hand made of it (`a`) and what
 * another did (`b`). Both sets of changes are kept, word by word. Where the two
 * touch the same words `a` wins, and `clash` holds what `b` had there. Words both
 * add at one place are all kept, and told in `clash` too.
 */
export interface Merged { text: string; clash: string[] }
interface Hunk { i0: number; i1: number; j0: number; j1: number }

const words = (s: string) => s.match(/(?:[\p{L}\p{N}]+|[^\s\p{L}\p{N}])\s*/gu) ?? [];
const key = (w: string) => w.trimEnd();
const bare = (ws: string[]) => ws.join('').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Runs of words that differ, by longest common subsequence once the equal ends are cut off. */
function hunks(x: string[], y: string[]): Hunk[] {
  let s = 0; while (s < x.length && s < y.length && key(x[s]!) === key(y[s]!)) s++;
  let e = 0; while (e < x.length - s && e < y.length - s && key(x[x.length - 1 - e]!) === key(y[y.length - 1 - e]!)) e++;
  const n = x.length - s - e, m = y.length - s - e;
  if (!n && !m) return [];
  if (!n || !m || n * m > 3e7) return [{ i0: s, i1: s + n, j0: s, j1: s + m }];
  const w = m + 1, len = new Uint16Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) len[i * w + j] = key(x[s + i]!) === key(y[s + j]!) ? len[(i + 1) * w + j + 1]! + 1 : Math.max(len[(i + 1) * w + j]!, len[i * w + j + 1]!);
  const out: Hunk[] = []; let i = 0, j = 0, open: Hunk | undefined;
  while (i < n || j < m) {
    if (i < n && j < m && key(x[s + i]!) === key(y[s + j]!)) { if (open) { out.push(open); open = undefined; } i++; j++; continue; }
    open ??= { i0: s + i, i1: s + i, j0: s + j, j1: s + j };
    if (j < m && (i === n || len[i * w + j + 1]! >= len[(i + 1) * w + j]!)) j++; else i++;
    open.i1 = s + i; open.j1 = s + j;
  }
  if (open) out.push(open);
  return out;
}

export function merge(base: string, a: string, b: string): Merged {
  if (base === a || a === b) return { text: b, clash: [] };
  if (base === b) return { text: a, clash: [] };
  const o = words(base), x = words(a), y = words(b), ha = hunks(o, x), hb = hunks(o, y), clash: string[] = [];
  const out: string[] = []; let at = 0, p = 0, q = 0;
  // What nobody changed is taken as `b` spaces it.
  const same = [...o]; let d = 0, h = 0;
  for (let i = 0; i < o.length; i++) {
    while (h < hb.length && hb[h]!.i1 <= i) { d = hb[h]!.j1 - hb[h]!.i1; h++; }
    if (h < hb.length && hb[h]!.i0 <= i) continue;
    same[i] = y[i + d]!;
  }
  const copy = (to: number) => { for (; at < to; at++) out.push(same[at]!); };
  const put = (h: Hunk, w: string[]) => { copy(h.i0); out.push(...w.slice(h.j0, h.j1)); at = Math.max(at, h.i1); };
  while (p < ha.length || q < hb.length) {
    const f = ha[p], g = hb[q];
    if (!g || f && f.i1 < g.i0) { put(f!, x); p++; continue; }
    if (!f || g.i1 < f.i0) { put(g, y); q++; continue; }
    // They touch. All that touches is one group.
    let lo = Math.min(f.i0, g.i0), hi = Math.max(f.i1, g.i1); const as = [f], bs = [g]; p++; q++;
    for (;;) {
      if (ha[p] && ha[p]!.i0 <= hi) { hi = Math.max(hi, ha[p]!.i1); as.push(ha[p++]!); }
      else if (hb[q] && hb[q]!.i0 <= hi) { hi = Math.max(hi, hb[q]!.i1); bs.push(hb[q++]!); }
      else break;
    }
    const side = (hs: Hunk[], w: string[]) => { const r: string[] = []; let i = lo; for (const h of hs) { r.push(...o.slice(i, h.i0), ...w.slice(h.j0, h.j1)); i = h.i1; } r.push(...o.slice(i, hi)); return r; };
    const ta = side(as, x), tb = side(bs, y);
    copy(lo); at = hi;
    // Marks alone: the site's own typing near a change.
    const small = bs.every(h => bare(o.slice(h.i0, h.i1)) === bare(y.slice(h.j0, h.j1)));
    const apart = as.length === 1 && bs.length === 1 && (f.i1 <= g.i0 || g.i1 <= f.i0) && !(f.i0 === f.i1 && g.i0 === g.i1);
    if (bare(ta) === bare(tb)) out.push(...tb);
    else if (small) out.push(...ta);
    else if (apart) { const [u, uw, v, vw] = f.i1 <= g.i0 && !(f.i0 === g.i0 && g.i1 === g.i0) ? [f, x, g, y] as const : [g, y, f, x] as const; out.push(...uw.slice(u.j0, u.j1), ...vw.slice(v.j0, v.j1)); }
    // Both add words at one place: nothing is lost, only the order is unsure. At the end of the text the later words go last.
    else if (lo === hi) { clash.push(tb.join('').trim()); out.push(...(/\p{L}/u.test(o.slice(hi).join('')) ? [...ta, ...tb] : [...tb, ...ta])); }
    else { clash.push(tb.join('').trim()); out.push(...ta); }
  }
  copy(o.length);
  // A word taken from the end of a text brings no space with it, and two full stops that meet are one.
  const text = out.filter((w, i) => !(i && key(w) === '.' && key(out[i - 1]!) === '.' && !/\.\s*\./.test(x.join('') + y.join('')))).reduce((s, w) => s && /[\p{L}\p{N}]$/u.test(s) && /^[\p{L}\p{N}]/u.test(w) ? `${s} ${w}` : s + w, '');
  return { text: text.trim(), clash };
}
