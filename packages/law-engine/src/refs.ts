import { Citations } from './cite.ts';
import { LATIN } from './model.ts';

/** From one label to another, both included: "da a) a l)" or a single "5-bis". */
export interface Range { from: string; to: string }
/** A place in an act, named by a reference such as "articolo 3, comma 1, lettera a)". */
export interface Scope { article?: Range; comma?: Range; letter?: Range; number?: Range; period?: boolean }
export interface Ref {
  scopes: Scope[]; at: number; end: number;
  /** The reference names another act: its URN, or "" when the act is not clear. */
  foreign?: string;
}
type Level = 'article' | 'comma' | 'letter' | 'number';
const DEPTH: Level[] = ['article', 'comma', 'letter', 'number'];
const RANKS = LATIN.split('|');
const label = `(?:\\d+|[a-z]{1,2})(?:[- ](?:${LATIN}))?(?:\\.\\d+)*(?![\\w'])\\)?`;
const TOKEN = new RegExp([
  `(?<kw>articol[oi]|artt?\\.|comm[ai]|letter[ae]|numer[oi])(?![\\w])`,
  `(?<per>(?:prim|second|terz|quart|quint|sest|settim|ultim)[oi](?:(?:, | e )(?:prim|second|terz|quart|quint|sest|settim|ultim)[oi])* period[oi]|capovers[oi]|alinea|period[oi])`,
  `(?<ord>prim|second|terz|quart|quint|sest|settim|ottav)[oi] comma`,
  `(?:da|dal|dall'|dalla) ?(?<from>${label}) (?:a|al|all'|alla) ?(?<to>${label})`,
  `(?<one>${label})`,
].join('|'), 'iy');
const GLUE = /(?:,|\s|e(?=\s|\s*l')|ed(?=\s)|o(?=\s)|nonche'|di cui|(?:a|de|da)l(?:l[ae]|lo)?(?=\s)|(?:a|de|da)ll'|(?:a|de|da)i(?=\s)|(?:a|de|da)gli(?=\s)|i(?=\s)|il(?=\s)|l[ae](?=\s)|gli(?=\s)|l'|medesim[oi](?=\s)|stess[oi](?=\s))+/iy;
const ORD: Record<string, string> = { prim: '1', second: '2', terz: '3', quart: '4', quint: '5', sest: '6', settim: '7', ottav: '8' };
const clean = (s: string) => s.toLowerCase().replace(/\)$/, '').replace(/ /g, '-');
const levelOf = (w: string): Level => /^art/i.test(w) ? 'article' : /^comm/i.test(w) ? 'comma' : /^lett/i.test(w) ? 'letter' : 'number';

/** Order of labels: 2 < 2-bis < 2-ter < 3; z < aa. */
export function labelOrder(a: string, b: string): number {
  const key = (s: string): number[] => {
    const m = /^(\d+|[a-z]+)(?:-([a-z]+))?((?:\.\d+)*)/i.exec(s.toLowerCase());
    if (!m) return [Infinity];
    const base = /^\d/.test(m[1]!) ? [+m[1]!] : [m[1]!.length * 100 + m[1]!.charCodeAt(0)];
    return [...base, m[2] ? RANKS.indexOf(m[2]) + 1 || 99 : 0, ...m[3]!.split('.').slice(1).map(Number)];
  };
  const x = key(a), y = key(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}
export const within = (x: string, r: Range) => labelOrder(x, r.from) >= 0 && labelOrder(x, r.to) <= 0;

/** Every reference in a sentence, with the units it names. */
export function readRefs(t: string, cites = new Citations()): Ref[] {
  const acts = cites.all(t), out: Ref[] = [];
  const start = /(?:articol[oi]|artt?\.|comm[ai]|letter[ae]|numer[oi]) ?(?=\d|d(?:a|al|all')\b|[a-z]{1,2}(?:-\w+)?\))|(?:prim|second|terz|quart|quint|sest|settim|ottav)o comma/gi;
  let free = 0;
  for (const m of t.matchAll(start)) {
    if (m.index < free || acts.some(a => m.index >= a.at && m.index < a.end)) continue;
    const scopes: Scope[] = [];
    let i = m.index, end = i, level: Level | undefined, cur: Scope = {}, plural: Level | undefined, open = false, single = false;
    const flush = () => { if (open) scopes.push(cur); open = false; };
    for (;;) {
      GLUE.lastIndex = i;
      const g = GLUE.exec(t); const j = g && end > m.index ? i + g[0].length : i;
      if (acts.some(a => j >= a.at && j < a.end)) break;
      TOKEN.lastIndex = j;
      const k = TOKEN.exec(t);
      if (!k) break;
      const x = k.groups!;
      const put = (l: Level, r: Range) => {
        const deeper = DEPTH.slice(DEPTH.indexOf(l));
        // "comma 1 dell'articolo 5": the wider unit comes after.
        if (open && cur[l] === undefined && !deeper.slice(1).every(d => cur[d] === undefined) && /(?:del|dell'|degli|dei)\s*(?:articol[oi]|comm[ai])?\s*$/i.test(t.slice(m.index, j))) {
          for (const s of [...scopes, cur]) if (s[l] === undefined) s[l] = r;
          return;
        }
        if (deeper.some(d => cur[d] !== undefined)) { flush(); cur = { ...cur }; for (const d of deeper) delete cur[d]; delete cur.period; }
        cur[l] = r; open = true;
      };
      if (x.kw) { level = levelOf(x.kw); single = !/^(?:articoli|artt|commi|lettere|numeri)/i.test(x.kw); if (!single && level !== 'letter' && level !== 'number') plural = level; }
      else if (x.per) { if (!open) break; cur.period = true; }
      else if (x.ord) put('comma', { from: ORD[x.ord.toLowerCase()]!, to: ORD[x.ord.toLowerCase()]! });
      else {
        const a = clean(x.from ?? x.one!), b = clean(x.to ?? x.one!), paren = /\)$/.test(x.from ?? x.one!), alpha = /^[a-z]/i.test(a);
        if (!level) break;
        let l: Level = level;
        if (alpha) { if (!paren) break; l = 'letter'; }
        else if (paren) l = 'number';
        // A bare number after "lettera a)" goes back to the list it came from.
        else if (level === 'letter' || level === 'number' && cur.number !== undefined) l = plural ?? 'comma';
        put(l, { from: a, to: b });
        level = single && plural ? plural : l; single = false;
      }
      i = end = j + k[0].length;
    }
    flush();
    if (!scopes.length) continue;
    free = end;
    const ref: Ref = { scopes, at: m.index, end };
    const rest = t.slice(end);
    if (!/^,? (?:del|della|dello|dell'|di cui al|di cui alla) ?present/i.test(rest)) {
      const next = acts.find(a => a.at >= end);
      if (next && /^,? ?(?:(?:del|della|dello|dell'|di cui al|di cui alla|al|alla) ?)?(?:(?:citat|medesim|predett|stess|suddett)[oa] )?(?:(?:testo unico|codice|regolamento)[^.;:]{0,160}?)?$/i.test(t.slice(end, next.at))) {
        ref.foreign = next.urn; ref.end = next.end;
      } else if (/^,? (?:del|della|dello|di cui al|di cui alla) (?:(?:citat|medesim|predett|stess|suddett|richiamat)[oa] )?(?:decreto|legge|regolamento|testo unico|codice|direttiva)|^,? (?:paragraf|della Costituzione|della direttiva|del Trattato)/i.test(rest)) ref.foreign = '';
    }
    out.push(ref);
  }
  return out;
}
