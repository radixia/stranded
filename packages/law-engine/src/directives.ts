import { Citations, type ActRef } from './cite.ts';
import { clauseDate } from './dates.ts';
import { LATIN, NUM, type Act, type Article, type Node } from './model.ts';
import { mask, QRE } from './quotes.ts';
import { buildTree, labelOf, normNum } from './structure.ts';

export type UnitKind = 'article' | 'rubric' | 'alinea' | 'comma' | 'letter' | 'number' | 'sub' | 'period';
/** One step of a location. `num` is a label, or an ordinal "#1", "#-1" (last). */
export interface Step { kind: UnitKind; num: string }
export type Op =
  | { t: 'replaceWords'; old: string; to?: string; toEnd?: 'period' | 'unit'; text: string; every: boolean }
  | { t: 'insertWords'; anchor: string; where: 'after' | 'before'; text: string; every: boolean }
  | { t: 'append'; what: 'words' | 'period'; text: string }
  | { t: 'prepend'; what: 'words' | 'period'; text: string }
  | { t: 'replaceUnit'; units: Step[]; text: string }
  | { t: 'insertUnit'; kind: UnitKind; anchor?: Step; where: 'after' | 'before' | 'end' | 'start'; text: string }
  | { t: 'repealUnit'; units: Step[]; how: 'abrogato' | 'soppresso' };
export interface Edit {
  id: string;
  from: { article: string; path: string };
  /** The instruction as printed, quotes included. */
  clause: string;
  target?: ActRef;
  article?: string;
  path: Step[];
  op?: Op;
  /** Start date written in the instruction itself. */
  effective?: string;
  /** Anything the reader was not sure of. A doubt always sends the edit to a person. */
  doubts: string[];
}

const ORD: Record<string, string> = { primo: '#1', prima: '#1', secondo: '#2', seconda: '#2', terzo: '#3', terza: '#3', quarto: '#4', quinto: '#5', sesto: '#6', settimo: '#7', ottavo: '#8', nono: '#9', decimo: '#10', undicesimo: '#11', dodicesimo: '#12', ultimo: '#-1', ultima: '#-1', penultimo: '#-2' };
const O = Object.keys(ORD).join('|');
const L = `[a-z]{1,2}(?:[ -](?:${LATIN}))?(?:\\.\\d+)*`;
const N1 = `\\d+(?:[ -](?:${LATIN}))?`;
const LIST = (x: string) => `${x}(?:(?:, | e | ed )${x})*`;
const RANK: Record<UnitKind, number> = { article: 0, rubric: 1, alinea: 1.5, comma: 1, letter: 2, number: 3, sub: 4, period: 5 };

const LOC = new RegExp([
  `(?<art>articol[oi]) (?<artn>${LIST(NUM)})`,
  `comm[ai] (?<com>${LIST(NUM)})`,
  `(?<como>${LIST(`(?:${O})`)}) comm[ai]`,
  `letter[ae] (?<let>${LIST(`${L}\\)`)})`,
  `numer[oi] (?<num>${LIST(`${N1}\\)`)})`,
  `(?<per>${LIST(`(?:${O})`)}) period[oi]`,
  `(?<ali>alinea)`,
  `(?<rub>rubrica)`,
].join('|'), 'gi');

const items = (s: string) => s.split(/, | e | ed /).map(x => normNum(x.trim().replace(/\)$/, ''))).filter(Boolean);
const ords = (s: string) => s.split(/, | e | ed /).map(x => ORD[x.trim().toLowerCase()]!);

interface Found { kind: UnitKind; nums: string[]; at: number; end: number }
export function locate(t: string): Found[] {
  const out: Found[] = [];
  for (const m of t.matchAll(LOC)) {
    const g = m.groups!, at = m.index, end = at + m[0].length;
    if (g.artn) out.push({ kind: 'article', nums: items(g.artn), at, end });
    else if (g.com) out.push({ kind: 'comma', nums: items(g.com), at, end });
    else if (g.como) out.push({ kind: 'comma', nums: ords(g.como), at, end });
    else if (g.let) out.push({ kind: 'letter', nums: items(g.let), at, end });
    else if (g.num) out.push({ kind: 'number', nums: items(g.num), at, end });
    else if (g.per) out.push({ kind: 'period', nums: ords(g.per), at, end });
    else if (g.ali) out.push({ kind: 'alinea', nums: [''], at, end });
    else if (g.rub) out.push({ kind: 'rubric', nums: [''], at, end });
  }
  return out;
}

interface Ctx {
  target?: ActRef; article?: string; path: Step[];
  /** "Sono abrogati:" in front of a list applies to each item. */
  repeal?: 'abrogato' | 'soppresso';
  effective?: string;
}
const REPEAL_LIST = /(?:sono|e'|è|restano) (abrogat|soppress)[aeio](?: (?:i|le|gli|la|il) seguent[ei][^:]*| altresi'[^:]*)?\s*:?\s*$/i;

const UNIT = `(?:comm[ai]|letter[ae]|numer[oi]|articol[oi]|period[oi]|alinea|rubrica|capovers[oi])`;
const SOST = `(?:e'|sono|è) sostituit[aeio] (?:dal(?:la|le)?|dai|dagli)(?: seguent[ei])?`;
const INS = `(?:(?:e'|è|sono) )?(?:inserit|aggiunt)[aeio](?:,? (?:in fine|infine))?`;
/** A quoted text that opens with a label is a new unit, whatever the verb around it. */
function asUnit(op: Op): Op {
  if (op.t !== 'append') return op;
  const l = labelOf(op.text);
  return l && l.rest ? { t: 'insertUnit', kind: l.kind, where: 'end', text: op.text } : op;
}
const PAR = `(?:parol[ae]|cifr[ae]|segn[oi](?: di interpunzione)?|period[oi]|numer[oi]|espression[ei]|importo|rubrica)`;

type Rule = [RegExp, (m: RegExpExecArray, q: (i?: string) => string, h: H) => Op | undefined];
interface H { units(t: string): Step[]; pre: string }
const rx = (s: string) => new RegExp(s.replaceAll('%Q', QRE), 'i');
const kindOf = (w: string): UnitKind => /^comm|capov/i.test(w) ? 'comma' : /^lett/i.test(w) ? 'letter' : /^num/i.test(w) ? 'number' : /^art/i.test(w) ? 'article' : 'period';

/** Tried at every position; the earliest match wins, then the first in this list. */
const RULES: Rule[] = [
  // words
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:fino )?a(?:lle parole)?:? ?%Q,?(?: ovunque ricorr[^,]*,)? ${SOST}:? ?%Q`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), to: q(m[2]), text: q(m[3]), every: false })],
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:fino )?a(?:lle parole)?:? ?%Q,? sono (?:soppresse|abrogate)`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), to: q(m[2]), text: '', every: false })],
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:e )?(?:sino|fino) alla fine(?: (del periodo|del comma|della lettera|del numero|dell'alinea|dell'articolo))?,? ${SOST}:? ?%Q`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), toEnd: /periodo/.test(m[2] ?? '') ? 'period' : 'unit', text: q(m[3]), every: false })],
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:e )?(?:sino|fino) alla fine(?: (del periodo|del comma|della lettera|del numero|dell'alinea|dell'articolo))?,? sono soppresse`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), toEnd: /periodo/.test(m[2] ?? '') ? 'period' : 'unit', text: '', every: false })],
  [rx(`(?:l[ae]|il|i|gli|l')? ?${PAR}:? ?%Q,?((?:,? ?(?:ovunque|dovunque|ogni volta|ovunque esse)[^,;:]*,?)?) ${SOST}(?: ${PAR})?:? ?%Q`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), text: q(m[3]), every: !!m[2] })],
  [rx(`(?:l[ae]|il|i|gli|l')? ?${PAR}:? ?%Q,?((?:,? ?(?:ovunque|dovunque)[^,;:]*,?)?) (?:sono|e'|è) (?:soppress|abrogat|eliminat)[aeio]`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), text: '', every: !!m[2] })],
  [rx(`(dopo|prima del(?:la|le)?|prima di) (?:l[ae] |il )?${PAR}:? ?%Q,?((?:,? ?(?:ovunque|dovunque)[^,;:]*,?)?) ${INS},? (?:l[ae]|il|i) seguent[ei](?: ${PAR})?:? ?%Q`),
    (m, q) => ({ t: 'insertWords', where: /^dopo/i.test(m[1]!) ? 'after' : 'before', anchor: q(m[2]), text: q(m[4]), every: !!m[3] })],
  // additions at the end or the start
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],? in fine,? (?:l[ae]|il|i) seguent[ei]:? ?(parol[ae]|period[oi])?:? ?%Q`),
    (m, q) => ({ t: 'append', what: /^period/i.test(m[1] ?? '') ? 'period' : 'words', text: q(m[2]) })],
  [rx(`in fine,? (?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],? (?:l[ae]|il|i) seguent[ei]:? ?(parol[ae]|period[oi])?:? ?%Q`),
    (m, q) => ({ t: 'append', what: /^period/i.test(m[1] ?? '') ? 'period' : 'words', text: q(m[2]) })],
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt)[aeio],? (?:l[ae]|il|i) seguent[ei] (parole|period[oi]):? ?%Q`),
    (m, q) => ({ t: 'append', what: /^period/i.test(m[1]!) ? 'period' : 'words', text: q(m[2]) })],
  [rx(`(?:(?:e'|è|sono) )?premess[aeio],? (?:l[ae]|il|i) seguent[ei] (parol[ae]|period[oi]):? ?%Q`),
    (m, q) => ({ t: 'prepend', what: /^period/i.test(m[1]!) ? 'period' : 'words', text: q(m[2]) })],
  // whole units
  [rx(`(dopo|prima del(?:la|l')?) ?((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,60}?|(?:${O}) (?:comma|periodo|capoverso))),? ${INS},? (?:l[ae]|il|i|gli) seguent[ei]:? ?(${UNIT})?:? ?%Q`),
    (m, q, h) => {
      const u = h.units(m[2]!), a = u[u.length - 1];
      return a && { t: 'insertUnit', kind: a.kind, anchor: a, where: /^dopo/i.test(m[1]!) ? 'after' : 'before', text: q(m[4]) };
    }],
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],? (in fine, )?(?:l[ae]|il|i|gli) seguent[ei] (comm[ai]|letter[ae]|numer[oi]|articol[oi]):? ?%Q`),
    (m, q) => ({ t: 'insertUnit', kind: kindOf(m[2]!), where: 'end', text: q(m[3]) })],
  [rx(`(?:(?:e'|è|sono) )?premess[aeio],? (?:l[ae]|il|i|gli) seguent[ei] (comm[ai]|letter[ae]|numer[oi]|articol[oi]):? ?%Q`),
    (m, q) => ({ t: 'insertUnit', kind: kindOf(m[1]!), where: 'start', text: q(m[2]) })],
  [rx(`((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,80}?|(?:(?:${O})(?:, | e )?)+ (?:comm[ai]|period[oi]|capovers[oi])[^\u27e6;:]{0,40}?)),? ${SOST}(?: ${UNIT})?:? ?%Q`),
    (m, q, h) => { const u = h.units(m[1]!); return u.length ? { t: 'replaceUnit', units: u, text: q(m[2]) } : undefined; }],
  [rx(`((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,160}?|(?:(?:${O})(?:, | e )?)+ (?:comm[ai]|period[oi]|capovers[oi])[^\u27e6;:]{0,40}?)),? (?:e'|sono|è) (abrogat|soppress)[aeio]`),
    (m, _q, h) => { const u = h.units(m[1]!); return u.length ? { t: 'repealUnit', units: u, how: /^abr/i.test(m[2]!) ? 'abrogato' : 'soppresso' } : undefined; }],
];
const LOOKS_LIKE_EDIT = /sostituit|inserit|aggiunt|soppress|abrogat|premess|modificazioni|eliminat/i;

const steps = (f: Found[]): Step[] => {
  if (!f.length) return [];
  const deep = f.reduce((a, b) => RANK[b.kind] > RANK[a.kind] ? b : a);
  return deep.nums.map(num => ({ kind: deep.kind, num }));
};

/** Narrow a context by the location words in a text. Multiple numbers give several contexts. */
function narrow(ctx: Ctx, t: string, cites: Citations): Ctx[] {
  const acts = cites.all(t), found = locate(t);
  // References to other law inside the location ("di cui all'articolo 3 della legge ...") are not the target.
  const act = acts[0];
  const keep = { repeal: ctx.repeal, effective: clauseDate(t) ?? ctx.effective };
  let base: Ctx = act ? { target: { urn: act.urn, annex: act.annex }, path: [], ...keep } : { ...ctx, path: [...ctx.path] };
  const arts = found.filter(f => f.kind === 'article');
  if (arts.length) base = { target: base.target, article: undefined, path: [], ...keep };
  const own = found.filter(f => f.kind !== 'article');
  if (own.length) {
    const top = Math.min(...own.map(f => RANK[f.kind]));
    base.path = base.path.filter(s => RANK[s.kind] < top);
  }
  let out: Ctx[] = arts.length ? arts[0]!.nums.map(a => ({ ...base, article: a })) : [base];
  for (const k of ['rubric', 'comma', 'alinea', 'letter', 'number', 'sub', 'period'] as UnitKind[]) {
    const f = own.find(x => x.kind === k);
    if (f) out = out.flatMap(c => f.nums.map(num => ({ ...c, path: [...c.path, { kind: k, num }] })));
  }
  return out;
}

/** Read every edit an act orders. */
export function readEdits(act: Act): Edit[] {
  const cites = new Citations();
  const out: Edit[] = [];
  for (const art of act.articles) if (!art.annex) readArticle(art, cites, out);
  return out;
}

function readArticle(art: Article, cites: Citations, out: Edit[]) {
  const m = mask(art.raw.join('\n'));
  const show = (s: string) => s.replace(new RegExp(QRE, 'g'), (_, i: string) => `«${m.quotes[+i]}»`);
  const q = (i?: string) => m.quotes[+i!] ?? '';

  const visit = (n: Node, ctx: Ctx, path: string) => {
    const here = `${path}${n.label ? ` ${n.label}` : ''}`.trim();
    cites.learn(n.text);
    let ctxs = [ctx];
    if (n.kind !== 'rubric') ctxs = clause(n.text, ctx, here, n.kids.length > 0);
    for (const c of ctxs) for (const k of n.kids) visit(k, c, here);
  };

  /** Returns the contexts that the children inherit. */
  const clause = (t: string, ctx: Ctx, path: string, hasKids: boolean): Ctx[] => {
    let rest = t, cur = [ctx], any = false;
    for (;;) {
      let best: { m: RegExpExecArray; op: Op; pre: string } | undefined;
      for (const [re, make] of RULES) {
        const x = re.exec(rest);
        if (!x || (best && x.index >= best.m.index)) continue;
        const op = make(x, q, { units: s => steps(locate(s)), pre: rest.slice(0, x.index) });
        if (op) best = { m: x, op: asUnit(op), pre: rest.slice(0, x.index) };
      }
      if (!best) break;
      any = true;
      const doubts: string[] = m.broken ? ['virgolette non bilanciate'] : [];
      // The location is what precedes the action, plus what the action itself names.
      const inner = 'units' in best.op || best.op.t === 'insertUnit' ? best.m[0].replace(new RegExp(QRE, 'g'), '') : '';
      const next = cur.flatMap(c => narrow(c, best.pre, cites));
      const seen = new Set<string>();
      for (const c0 of next) {
        let c = c0;
        const op = best.op;
        if (inner) {
          const f = locate(inner), a = cites.all(inner)[0];
          if (a) c = { ...c, target: { urn: a.urn, annex: a.annex }, article: c.article, path: c.path };
          const opKind = op.t === 'insertUnit' ? op.kind : 'units' in op ? op.units[0]!.kind : 'comma';
          const outer = f.filter(x => RANK[x.kind] < RANK[opKind]);
          for (const o of outer) c = o.kind === 'article' ? { ...c, article: o.nums[0], path: [] }
            : { ...c, path: [...c.path.filter(s => RANK[s.kind] < RANK[o.kind]), { kind: o.kind, num: o.nums[0]! }] };
          c = { ...c, path: c.path.filter(s => RANK[s.kind] < RANK[opKind]) };
        }
        const units = 'units' in op && op.units[0]!.kind === 'article' ? op.units : undefined;
        for (const u of units ?? [undefined]) {
          const article = u ? u.num : op.t === 'insertUnit' && op.kind === 'article' ? op.anchor?.num : c.article;
          const o: Op = u && 'units' in op ? { ...op, units: [u] } : op;
          const d = [...doubts];
          if (!c.target) d.push('atto da modificare non identificato');
          if (!article) d.push('articolo da modificare non identificato');
          const e: Edit = {
            id: `${art.id}:${out.length + 1}`, from: { article: art.id, path },
            clause: show((best.pre + best.m[0]).trim()), target: c.target, article, path: c.path, op: o, effective: c.effective, doubts: d,
          };
          const key = JSON.stringify([e.target, e.article, e.path, e.op]);
          if (!seen.has(key)) { seen.add(key); out.push(e); }
        }
      }
      cur = next;
      rest = rest.slice(best.m.index + best.m[0].length);
    }
    if (!any && !hasKids && ctx.repeal) {
      const u = steps(locate(rest)), kind = u[0]?.kind;
      for (const c of narrow(ctx, rest, cites)) for (const x of kind === 'article' ? u.filter(s => s.num === c.article) : u.slice(0, 1)) {
        const op: Op = { t: 'repealUnit', units: kind === 'article' ? [x] : u, how: ctx.repeal };
        if (kind !== 'article' && out.some(e => e.clause === show(rest.trim()) && e.article === c.article)) continue;
        out.push({ id: `${art.id}:${out.length + 1}`, from: { article: art.id, path }, clause: show(rest.trim()), target: c.target,
          article: c.article, path: kind === 'article' ? [] : c.path.filter(s => RANK[s.kind] < RANK[kind!]), op, effective: c.effective,
          doubts: [...(c.target ? [] : ['atto da modificare non identificato']), ...(c.article ? [] : ['articolo da modificare non identificato'])] });
      }
      return cur;
    }
    const quoted = new RegExp(QRE).test(rest);
    if (LOOKS_LIKE_EDIT.test(rest) && quoted && !(hasKids && !any)) {
      out.push({ id: `${art.id}:${out.length + 1}`, from: { article: art.id, path }, clause: show(rest.trim()),
        target: cur[0]!.target, article: cur[0]!.article, path: cur[0]!.path, doubts: ['istruzione non compresa'] });
    }
    if (!hasKids) return cur;
    const rep = REPEAL_LIST.exec(rest)?.[1];
    return cur.flatMap(c => narrow(rep ? { ...c, repeal: /^abr/i.test(rep) ? 'abrogato' : 'soppresso' } : c, any ? '' : rest, cites));
  };

  for (const n of buildTree(m.text.split('\n'))) visit(n, { path: [] }, '');
}
