import { LATIN } from './model.ts';
import { normNum } from './structure.ts';

/**
 * Normattiva's export forgets units. In the version that first shows a letter
 * inserted whole, the text of the law often lacks it: the letter stands only in
 * the file's own list of insertions, "((d-bis) ...))". The next version has it back.
 * The list and the "((" marks in the text run in the same order, so a forgotten
 * unit is known to lie between two marks, and its label says where it fits.
 */
/** One article: its number, its heading, then its lines. */
export interface Host { head: string; lines: string[]; lost?: string[]; /** Units put back. */ forgotten?: string[] }
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** What an insertion says, up to its closing mark. */
const key = (s: string) => { const e = s.indexOf('))', 2); return (e < 0 ? s : s.slice(0, e)).replace(/[\s()]+/g, '').slice(0, 40); };
const UNIT_BREAK = /\n(?=\s*(?:\d+(?:-\w+)?(?:\.\d+)*\s*[).]|[a-z]{1,2}(?:-\w+)?(?:\.\d+)?\))\s)/;
/** A label at the head of a unit, whatever its kind. */
const UNIT = /^[\s(]*(?:\d+(?:-\w+)?(?:\.\d+)*\s*[).]|[a-z]{1,2}(?:-\w+)?(?:\.\d+)?\))(?=\s|$)/;
/** A unit of which the label alone is left. */
const EMPTY = /^[\s(]*(\d+(?:-\w+)?(?:\.\d+)*\s*[).]|[a-z]{1,2}(?:-\w+)?\))\s*(?:\(\(\s*)?(?:\)\)\s*)?[.;,]?$/;
const bare = (s: string) => s.replace(/[\s()]+/g, '');

/** Pairs of equal items in two lists, in order: first those unique in both, then greedily between them. */
function align(a: string[], b: string[]): number[] {
  const once = (xs: string[]) => { const m = new Map<string, number>(); xs.forEach((x, i) => m.set(x, m.has(x) ? -1 : i)); return m; };
  const ua = once(a), ub = once(b);
  const pairs = a.map((x, i) => [i, x && ua.get(x) === i ? ub.get(x) ?? -1 : -1] as const).filter(p => p[1] >= 0);
  // Longest increasing run, so one displaced item cannot throw off the rest.
  const tails: number[] = [], back = pairs.map(() => -1);
  pairs.forEach(([, j], n) => {
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = lo + hi >> 1; if (pairs[tails[mid]!]![1] < j) lo = mid + 1; else hi = mid; }
    if (lo) back[n] = tails[lo - 1]!;
    tails[lo] = n;
  });
  const out = a.map(() => -1);
  for (let n = tails[tails.length - 1] ?? -1; n >= 0; n = back[n]!) out[pairs[n]![0]] = pairs[n]![1];
  let from = 0;
  for (let i = 0; i < a.length; i++) {
    if (out[i]! >= 0) { from = out[i]! + 1; continue; }
    let next = i; while (next < a.length && out[next]! < 0) next++;
    const j = a[i] ? b.indexOf(a[i]!, from) : -1;
    if (j >= 0 && j < (next < a.length ? out[next]! : b.length)) { out[i] = j; from = j + 1; }
  }
  return out;
}
const SUFFIX = LATIN.split('|');
const LETTER = new RegExp(`^[(\\s]*([a-z]{1,2})(?:-(${LATIN}))?(?:\\.(\\d+))?\\)`, 'i');
const COMMA = new RegExp(`^[(\\s]*(\\d+)(?:-(${LATIN}))?(?:\\.(\\d+))?\\s*\\.\\s*(?=\\D|$)`, 'i');
const ORDER = ['', 'bis', 'ter', 'quater', 'quinquies', 'sexies', 'septies', 'octies', 'novies', 'decies', 'undecies', 'duodecies', 'terdecies', 'quaterdecies', 'quinquiesdecies', 'sexiesdecies', 'septiesdecies', 'octiesdecies', 'noviesdecies', 'vicies'];
const ALIAS: Record<string, string> = { nonies: 'novies', quindecies: 'quinquiesdecies', sexdecies: 'sexiesdecies', septdecies: 'septiesdecies', octodecies: 'octiesdecies', novodecies: 'noviesdecies' };
type Rank = [number, number, number];
const suffix = (s: string | undefined) => { const w = (s ?? '').toLowerCase(), i = ORDER.indexOf(ALIAS[w] ?? w); return i >= 0 ? i : 100 + SUFFIX.indexOf(w); };
const letters = (s: string) => [...s.toLowerCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 96, 0);
function rank(line: string, kind: 'letter' | 'comma'): Rank | undefined {
  const m = (kind === 'letter' ? LETTER : COMMA).exec(line);
  if (!m) return undefined;
  // "ii)" and "zz)" repeat one letter; both forms sort after "z".
  return [kind === 'letter' ? letters(m[1]!) : +m[1]!, suffix(m[2]), +(m[3] ?? 0)];
}
const cmp = (a: Rank, b: Rank) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
/** "d-bis" follows "d"; "e" follows "d" or "d-bis"; "l" follows "i". */
function follows(p: Rank, n: Rank): boolean {
  if (cmp(p, n) >= 0) return false;
  if (p[0] === n[0]) return n[1] === p[1] ? n[2] > 0 : n[1] === p[1] + 1 || n[2] > 0;
  if (n[1] || n[2]) return false;
  return n[0] === p[0] + 1 || p[0] === 9 && n[0] === 12 || p[0] === 22 && n[0] === 26 || p[0] === 26 && (n[0] === 27 || n[0] % 27 === 0);
}

/** Places where a unit with this label fits, as line numbers to insert before. */
function places(lines: string[], text: string, from: number, to: number): number[] {
  const kind = LETTER.test(text) ? 'letter' : COMMA.test(text) ? 'comma' : undefined;
  const me = kind && rank(text, kind);
  if (!kind || !me) return [];
  const out: number[] = [];
  // An article of which only the heading is left has lost its first paragraph.
  let prev: Rank | undefined, open = kind === 'comma' && (/^\W*-{5,}|^$/.test(lines[1] ?? '')
    || lines.length <= 2 && lines.slice(1).every(l => /^[(\s]*\(.*\)[\s).]*$/.test(l) && !COMMA.test(l)));
  // An opening mark on a line of its own belongs to what follows it.
  if (/^\W*$/.test(lines[to] ?? ' x')) to++;
  const stop = (i: number, next: Rank | undefined) => {
    // Line i ends the previous unit: the new one goes here if it fits between the two.
    if (i <= from || i > to) return;
    const first = me[0] === 1 && !me[1] && !me[2];
    if (prev ? follows(prev, me) && (!next || cmp(me, next) < 0) : open && first && (!next || cmp(me, next) < 0)) out.push(i);
  };
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (/-{5,}|AGGIORNAMENTO|^\s*Note all'art/.test(l)) { stop(i, undefined); return out; }
    if (kind === 'letter' && COMMA.test(l) && !LETTER.test(l)) { stop(i, undefined); prev = undefined; open = /:\W*$/.test(l); continue; }
    const r = rank(l, kind);
    if (r) { stop(i, r); prev = r; }
    else if (!prev && /:\W*$/.test(l)) open = true;
  }
  stop(lines.length, undefined);
  return out;
}

export const lostLog: { id: string; text: string }[] = [];
/** Put forgotten units back where they fit; name those that cannot be placed. */
export function restoreLost(hosts: Host[], insertions: string[]): void {
  const marks: { host: number; line: number; key: string }[] = [];
  const origin = hosts.map(h => h.lines.map((_, i) => i));
  hosts.forEach((h, host) => [`${h.head} ${h.lines[0] ?? ''}`, ...h.lines.slice(1)].forEach((l, line) => {
    for (let i = l.indexOf('(('); i >= 0; i = l.indexOf('((', i + 2)) marks.push({ host, line, key: key(l.slice(i) + (h.lines.slice(line + 1, line + 6).join(''))) });
  }));
  const pair = align(insertions.map(key), marks.map(m => m.key));
  /** `before`, `behind`: the units printed just before and after it in the same insertion. `open`: words with no label. */
  const pending: { text: string; after: { host: number; line: number }; next: number; before?: string; behind?: string; open?: boolean }[] = [];
  let last = { host: 0, line: 0 };
  const flat = hosts.map(h => bare(h.lines.join('')));
  const whole = new Set<string>();
  const unsure: { text: string; from: number; to: number }[] = [];
  insertions.forEach((text, i) => {
    if (pair[i]! >= 0) last = marks[pair[i]!]!;
    const next = pair.slice(i + 1).find(j => j >= 0) ?? marks.length, to = marks[next]?.host ?? hosts.length - 1;
    // One insertion can hold several units, and the export may keep only the first or the last.
    const raw = text.split(UNIT_BREAK).filter(x => x.trim()), parts = raw.map(squash);
    parts.forEach((t, n) => {
      if (n === 0 && !UNIT.test(t)) {
        // An article inserted whole, of which only the heading is left: the paragraphs under it.
        const m = pair[i]! >= 0 ? marks[pair[i]!]! : undefined, h = m && m.line === 0 ? hosts[m.host] : undefined, head = h && bare(h.head);
        if (h && head && /^\W*-{5,}|^$/.test(h.lines[1] ?? '') && bare(t).startsWith(head) && bare(t).length > head.length + 20) {
          const ls = raw[0]!.split('\n').map(squash).filter(l => bare(l)); let seen = '';
          while (ls.length && seen.length < head.length) seen += bare(ls.shift()!);
          if (seen === head) { h.lines.splice(1, 0, ...ls); origin[m!.host]!.splice(1, 0, ...ls.map(() => -1)); }
        } else if (pair[i]! < 0 && t.length > 30 && !flat.slice(last.host, to + 1).some(f => f.includes(bare(t).slice(0, 60)))) pending.push({ text: t, after: last, next, open: true });
        return;
      }
      // A number alone is not put back: it only makes the article doubtful.
      if (!LETTER.test(t) && !COMMA.test(t)) { if (/^[(\s]*\d+(?:\.\d+)*\)/.test(t)) unsure.push({ text: t, from: last.host, to }); return; }
      const says = bare(t).slice(0, 60);
      whole.add(bare(t).replace(/[.;:,]+$/, ''));
      if (flat.slice(last.host, to + 1).some(f => f.includes(says))) return;
      let own = t; const first = n;
      // A letter takes its numbers along.
      while (LETTER.test(t) && n + 1 < parts.length && /^\d+(?:-\w+)?\)/.test(parts[n + 1]!)) own += `\n${parts[++n]!}`;
      pending.push({ text: own, after: last, next, before: first > 0 ? parts[first - 1] : undefined, behind: parts[n + 1] });
    });
  });
  // The same units, when present, may have lost their closing marks and the stop after them.
  for (const h of hosts) h.lines = h.lines.map(l => /[.;:,)]$/.test(l) || !whole.has(bare(l)) ? l : `${l}))`);
  /** The one line that holds this unit, among the articles the insertion can belong to. */
  const find = (t: string, from: number, to: number): { host: number; at: number } | undefined => {
    const says = bare(t).slice(0, 60), out: { host: number; at: number }[] = [];
    if (says.length < 12) return undefined;
    for (let h = from; h <= to && h < hosts.length; h++) hosts[h]!.lines.forEach((l, at) => { if (bare(at ? l : hosts[h]!.head).includes(says)) out.push({ host: h, at }); });
    return out.length === 1 ? out[0] : undefined;
  };
  const insert = (host: number, at: number, own: string[]) => {
    const h = hosts[host]!;
    lostLog.push({ id: normNum(/\d+(?:[ -]\w+)?(?:\.\d+)?/.exec(h.lines[0] ?? '')?.[0] ?? ''), text: own[0]! });
    h.lines.splice(at, 0, ...own); (h.forgotten ??= []).push(...own); origin[host]!.splice(at, 0, ...own.map(() => -1));
  };
  for (const p of pending) {
    const end = marks[p.next] ?? { host: hosts.length - 1, line: Infinity };
    if (p.open) {
      // "2. ((...))" came out as "2. .": the words go there, if no other words are missing around it.
      if (pending.some(q => q !== p && q.open && q.next === p.next)) continue;
      const empty: { host: number; at: number }[] = [];
      for (let h = p.after.host; h <= end.host && h < hosts.length; h++) hosts[h]!.lines.forEach((l, at) => {
        const o = origin[h]![at]!;
        if (at && EMPTY.test(l) && (h > p.after.host || o >= p.after.line) && (h < end.host || o <= end.line)) empty.push({ host: h, at });
      });
      if (empty.length === 1) { const { host, at } = empty[0]!; hosts[host]!.lines[at] = `${EMPTY.exec(hosts[host]!.lines[at]!)![1]} ${p.text}`; }
      continue;
    }
    // Units printed one after the other in the insertion stand so in the law.
    const prev = p.before && find(p.before, p.after.host, end.host);
    if (prev) {
      const ls = hosts[prev.host]!.lines, whole = bare(p.before!); let at = prev.at + 1;
      while (at < ls.length && !UNIT.test(ls[at]!) && bare(ls[at]!).length > 0 && whole.includes(bare(ls[at]!))) at++;
      insert(prev.host, at, p.text.split('\n')); continue;
    }
    const foll = p.behind && find(p.behind, p.after.host, end.host);
    if (foll && foll.at) { insert(foll.host, foll.at, p.text.split('\n')); continue; }
    const spots: { host: number; at: number }[] = [];
    for (let h = p.after.host; h <= end.host && h < hosts.length; h++) {
      const from = h === p.after.host ? p.after.line : 0, to = h === end.host ? end.line : Infinity;
      // Units already put back count as neighbours of the next one.
      const now = (x: number) => x === Infinity ? x : origin[h]!.indexOf(x);
      const lines = hosts[h]!.lines;
      for (const s of places(lines, p.text, now(from), now(to))) spots.push({ host: h, at: s });
    }
    if (spots.length === 1) {
      insert(spots[0]!.host, spots[0]!.at, p.text.split('\n'));
    } else {
      const near = [...new Set(spots.length ? spots.map(s => s.host) : hosts.map((_, h) => h).filter(h => h >= p.after.host && h <= end.host))];
      if (spots.length || near.length <= 3) for (const h of near) (hosts[h]!.lost ??= []).push(squash(p.text).slice(0, 60));
    }
  }
  const now = hosts.map(h => bare(h.lines.join('')));
  for (const u of unsure) {
    const says = bare(u.text).replace(/[.;:,]+$/, '');
    if (u.to - u.from > 2 || now.slice(u.from, u.to + 1).some(f => f.includes(says))) continue;
    for (let h = u.from; h <= u.to; h++) (hosts[h]!.lost ??= []).push(squash(u.text).slice(0, 60));
  }
}
