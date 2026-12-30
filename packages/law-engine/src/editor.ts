/**
 * Tells apart a wrong edit from an editor's touch: Normattiva sometimes changes
 * a comma or a space, on the day of an act, in a passage that no edit of that
 * act concerns. Such a unit stays a mismatch; this only lets it be counted apart.
 */
interface Word { w: string; gap: string }
const split = (s: string): { words: Word[]; end: string } => {
  const words: Word[] = []; let last = 0;
  for (const m of s.matchAll(/[\p{L}\p{N}]+/gu)) { words.push({ w: m[0], gap: s.slice(last, m.index) }); last = m.index + m[0].length; }
  return { words, end: s.slice(last) };
};
/** For each word of `b`, its place in `a`, from the longest common run (Myers), or undefined when the two are too far apart. */
function align(a: string[], b: string[]): Int32Array | undefined {
  const map = new Int32Array(b.length).fill(-1);
  let s = 0, ea = a.length, eb = b.length;
  while (s < ea && s < eb && a[s] === b[s]) { map[s] = s; s++; }
  while (ea > s && eb > s && a[ea - 1] === b[eb - 1]) map[--eb] = --ea;
  const n = ea - s, m = eb - s, max = Math.min(n + m, 3000), off = max + 1;
  if (!n || !m) return map;
  let v = new Int32Array(2 * off + 1); const trace: Int32Array[] = [];
  for (let d = 0; d <= max; d++) {
    trace.push(v.slice());
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || k !== d && v[off + k - 1]! < v[off + k + 1]! ? v[off + k + 1]! : v[off + k - 1]! + 1;
      while (x < n && x - k < m && a[s + x] === b[s + x - k]) x++;
      v[off + k] = x;
      if (x >= n && x - k >= m) {
        for (let i = d, X = n, Y = m; i >= 0; i--) {
          const p = trace[i]!, K = X - Y, down = K === -i || K !== i && p[off + K - 1]! < p[off + K + 1]!;
          const px = i ? down ? p[off + K + 1]! : p[off + K - 1]! : 0, py = i ? px - (down ? K + 1 : K - 1) : 0;
          while (X > px && Y > py && X > 0 && Y > 0 && a[s + X - 1] === b[s + Y - 1]) { X--; Y--; map[s + Y] = s + X; }
          X = px; Y = py;
        }
        return map;
      }
    }
  }
  return undefined;
}
/** True when `mine` and `official` differ only in punctuation or spacing that `mine` left as it was in `before`. */
export function editorOnly(before: string, mine: string, official: string): boolean {
  if (!before || mine === official) return false;
  const b = split(before), m = split(mine), o = split(official);
  if (m.words.length !== o.words.length || m.words.some((x, i) => x.w !== o.words[i]!.w)) return false;
  const map = align(b.words.map(x => x.w), m.words.map(x => x.w));
  if (!map) return false;
  for (const [i, x] of m.words.entries()) {
    if (x.gap === o.words[i]!.gap) continue;
    const j = map[i]!;
    if (j < 0 || b.words[j]!.gap !== x.gap || i > 0 && map[i - 1] !== j - 1) return false;
  }
  return m.end === o.end || m.end === b.end && map[m.words.length - 1] === b.words.length - 1;
}
