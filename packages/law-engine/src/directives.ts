import { Citations, type ActRef } from './cite.ts';
import { clauseDate } from './dates.ts';
import { LATIN, NUM, type Act, type Article, type Node } from './model.ts';
import { articleIds } from './novella.ts';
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
  | { t: 'repealUnit'; units: Step[]; how: 'abrogato' | 'soppresso' }
  /** The whole act is repealed: the edit holds for each of its articles. */
  | { t: 'repealAct' };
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
const SEP = `(?:, nonche' |, | e | ed )(?:(?:il |la |i |le |lo |l'|al |alla |ai |alle |all'))?`;
const LIST = (x: string) => `${x}(?:${SEP}${x})*`;
const RANK: Record<UnitKind, number> = { article: 0, rubric: 1, alinea: 1.5, comma: 1, letter: 2, number: 3, sub: 4, period: 5 };

const LOC = new RegExp([
  `(?<art>articol[oi]|artt?\\.) ?(?<artn>${LIST(NUM)})`,
  `comm[ai] (?<com>${LIST(NUM)})`,
  `(?<como>${LIST(`(?:${O})`)}) comm[ai]`,
  `letter[ae] (?<let>${LIST(`${L}\\)`)})`,
  `numer[oi] (?<num>${LIST(`${N1}\\)`)})`,
  `(?<per>${LIST(`(?:${O})`)}) period[oi]`,
  `(?<ali>alinea)`,
  `(?<rub>rubrica)`,
].join('|'), 'gi');

const cut = (s: string) => s.split(new RegExp(SEP)).filter(Boolean);
const items = (s: string) => cut(s).map(x => normNum(x.trim().replace(/\)$/, ''))).filter(Boolean);
const ords = (s: string) => cut(s).map(x => ORD[x.trim().toLowerCase()]!);

interface Found { kind: UnitKind; nums: string[]; at: number; end: number }
/** Words that announce a reference ("di cui al comma 1"), not the place to edit. */
const REFERS = /(?:di cui|ai sensi|per gli effetti|in attuazione|nel rispetto|previst[aeio]|indicat[aeio]|disciplinat[aeio]|stabilit[aeio]|introdott[aeio]|modificat[aeio]|sostituit[aeio]|inserit[aeio]|come|fermo restando quanto) (?:a|al|allo|alla|all'|ai|agli|alle|dal|dallo|dalla|dall'|dai|dagli|dalle|del|dello|della|dell'|dei|degli|delle|nel|nella|nell')\s*$/i;
/** "Le disposizioni di cui all'articolo 14 sono abrogate": here the reference is the place. */
const SUBJECT = /(?:^|[.;:,] )(?:Le|Gli|I|Tutte le|le|gli|i) (?:disposizioni|norme|periodi|parole|commi|previsioni) (?:di cui|previst[aeio]|contenut[aeio]) \S+\s*$/;
export function locate(t: string): Found[] {
  const out: Found[] = [];
  let skipped = -1;
  for (const m of t.matchAll(LOC)) {
    const g = m.groups!, at = m.index, end = at + m[0].length, before = t.slice(0, at);
    const isRef = REFERS.test(before) && !SUBJECT.test(before)
      || skipped >= 0 && /^,? ?(?:(?:del|della|dell'|dei|e) ?)?$/.test(t.slice(skipped, at)) && !g.artn;
    if (isRef) { skipped = end; continue; }
    skipped = -1;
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

/** "articolo 14, commi 2 e 3, e articolo 16, comma 1, lettera a)": one place for each unit named. */
interface Place { article?: string; path: Step[] }
function places(t: string): Place[] {
  const out: Place[] = [];
  let open: Found[] = [];
  const flush = () => {
    if (!open.length) return;
    const byRank = [...open].sort((a, b) => RANK[a.kind] - RANK[b.kind]);
    let ps: Place[] = [{ path: [] }];
    for (const f of byRank) ps = ps.flatMap(p => f.nums.map(num => f.kind === 'article' ? { ...p, article: num } : { ...p, path: [...p.path, { kind: f.kind, num }] }));
    out.push(...ps);
  };
  for (const f of locate(t)) {
    const last = open[open.length - 1];
    const parent = /(?:del|dello|della|dell'|dei|degli|delle)\s*$/.test(t.slice(0, f.at));
    if (last && RANK[f.kind] <= RANK[last.kind] && !(parent && RANK[f.kind] < RANK[last.kind])) {
      flush();
      // The new place keeps what stands above it.
      open = open.filter(o => RANK[o.kind] < RANK[f.kind]);
    }
    open.push(f);
  }
  flush();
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
const SOST = `(?:e'|sono|è) sostitui?t[aeio] (?:dal(?:la|le)?|dai|dagli)(?: seguent[ei])?`;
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
    (m, q) => /^(?:la )?rubrica/i.test(m[0]) ? { t: 'replaceUnit', units: [{ kind: 'rubric', num: '' }], text: q(m[3]) } : { t: 'replaceWords', old: q(m[1]), text: q(m[3]), every: !!m[2] }],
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
  [rx(`((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,80}?|(?:(?:${O})(?:, | e )?(?:il |la )?)+ ?(?:comm[ai]|period[oi]|capovers[oi])[^\u27e6;:]{0,40}?)),? ${SOST}(?: ${UNIT})?:? ?%Q`),
    (m, q, h) => { const u = h.units(m[1]!); return u.length ? { t: 'replaceUnit', units: u, text: q(m[2]) } : undefined; }],
  [rx(`((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,400}?|(?:(?:${O})(?:, | e )?(?:il |la )?)+ ?(?:comm[ai]|period[oi]|capovers[oi])[^\u27e6;:]{0,40}?)),? (?:e'|sono|è) (abrogat|soppress)[aeio]`),
    (m, _q, h) => { const u = h.units(m[1]!); return u.length ? { t: 'repealUnit', units: u, how: /^abr/i.test(m[2]!) ? 'abrogato' : 'soppresso' } : undefined; }],
];
/** Signs of an instruction in text that no rule consumed. */
const UNREAD = /\b(?:sostitui?t|inserit|aggiunt|soppress|premess|spostat|rinumerat|differit)[aeio]\b/i;
const LOOKS_LIKE_EDIT = /sostitui?t[aeio]|inserit|aggiunt|soppress|abrogat|premess|modificazioni|eliminat/i;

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
    // "commi 1 e 5, lettera a)": the letter belongs to the last comma named.
    const many = f && own.find(x => RANK[x.kind] < RANK[f.kind] && x.nums.length > 1 && x.end <= f.at && /^,? ?$/.test(t.slice(x.end, f.at)));
    if (f) out = out.flatMap(c => many && c.path.some(s => s.kind === many.kind && s.num !== many.nums[many.nums.length - 1]) ? [c] : f.nums.map(num => ({ ...c, path: [...c.path, { kind: k, num }] })));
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
      // "sono inseriti i seguenti: «5-bis. ...»; «5-ter. ...»": the quotes that follow belong to the same edit.
      let more: RegExpExecArray | null, used = 0;
      const tail = rest.slice(best.m.index + best.m[0].length);
      if (best.op.t === 'insertUnit' || best.op.t === 'replaceUnit')
        while ((more = new RegExp(`^[\\s;,.]*(?:e )?${QRE}`).exec(tail.slice(used))) && labelOf(q(more[1]))) { best.op = { ...best.op, text: `${best.op.text}\n${q(more[1])}` }; used += more[0].length; }
      const doubts: string[] = m.broken ? ['virgolette non bilanciate'] : [];
      if (new RegExp(QRE).test(best.pre) || UNREAD.test(best.pre)) doubts.push('parte dell\'istruzione non letta');
      // "il primo e il | secondo periodo": the place was read only from its last item.
      if (new RegExp(`(?:\\b(?:${O})|\\d|\\b[a-z]\\))(?:,? e | ed )(?:il |la |l'|i |le |lo )?$`, 'i').test(best.pre)) doubts.push('elenco letto solo in parte');
      // The location is what precedes the action, plus what the action itself names.
      const inner = 'units' in best.op || best.op.t === 'insertUnit' ? best.m[0].replace(new RegExp(QRE, 'g'), '') : '';
      const next = cur.flatMap(c => narrow(c, best.pre, cites));
      const seen = new Set<string>(), after: Ctx[] = [];
      const many = best.op.t === 'repealUnit' ? places(inner) : [];
      if (new Set(many.map(p => JSON.stringify([p.article, p.path.slice(0, -1)]))).size > 1) {
        const acts = cites.all(inner);
        if (acts.length > 1) doubts.push('piu\' atti nella stessa abrogazione');
        for (const c of next) for (const p of many) {
          const target = acts[0] ? { urn: acts[0].urn, annex: acts[0].annex } : c.target, article = p.article ?? c.article;
          const unit: Step = p.path[p.path.length - 1] ?? { kind: 'article', num: article ?? '' };
          out.push({ id: `${art.id}:${out.length + 1}`, from: { article: art.id, path }, clause: show((best.pre + best.m[0]).trim()), target, article,
            path: p.path.slice(0, -1), op: { t: 'repealUnit', units: [unit], how: (best.op as { how: 'abrogato' }).how }, effective: c.effective,
            doubts: [...doubts, ...(target ? [] : ['atto da modificare non identificato']), ...(article ? [] : ['articolo da modificare non identificato']),
              ...(/, e \d+-/.test(inner.replace(LOC, '')) ? ['elenco letto solo in parte'] : [])] });
          after.push({ ...c, target, article });
        }
        next.length = 0;
      }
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
        let units = 'units' in op && op.units[0]!.kind === 'article' ? op.units : undefined;
        if (op.t === 'append' && op.what === 'period') c = { ...c, path: c.path.filter(x => x.kind !== 'period') };
        after.push(c);
        const fresh = units && op.t === 'replaceUnit' || op.t === 'insertUnit' && op.kind === 'article'
          ? articleIds((op as { text: string }).text) : [];
        // Whole articles: one edit for each article printed in the quoted text.
        const arts: { num: string; op: Op }[] = fresh.map(num => ({ num, op: op.t === 'replaceUnit' && units?.some(u => u.num === num)
          ? { ...op, units: [{ kind: 'article', num }] } : { t: 'insertUnit', kind: 'article', where: 'after', text: (op as { text: string }).text } }));
        for (const u of units ?? []) if (!fresh.includes(u.num)) arts.push({ num: u.num, op: { ...op, units: [u] } as Op });
        if (!arts.length && op.t === 'insertUnit' && op.kind === 'article') doubts.push('articoli nuovi non leggibili');
        for (const u of arts.length ? arts : [undefined]) {
          const article = u ? u.num : c.article;
          const o: Op = u ? u.op : op;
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
      cur = after;
      rest = tail.slice(used);
    }
    const whole = /(?:e'|è|sono) abrogat[aeio]/i.test(rest) || ctx.repeal;
    if (!any && !hasKids && whole && !locate(rest).length) {
      const acts = cites.all(rest.split(/ (?:di cui|come|recante|fatt[oa] salv|ad eccezione|salvo|tranne)/i)[0]!);
      if (acts.length) {
        for (const a of acts) out.push({ id: `${art.id}:${out.length + 1}`, from: { article: art.id, path }, clause: show(rest.trim()),
          target: { urn: a.urn, annex: a.annex }, path: [], op: { t: 'repealAct' }, effective: clauseDate(rest) ?? ctx.effective,
          doubts: /eccezione|salvo|tranne|salv[ei] /i.test(rest) ? ['abrogazione con eccezioni'] : [] });
        return cur;
      }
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
    // Text the act quotes and no edit uses: something was ordered and not read.
    if (any && quoted) for (const e of out) if (e.from.article === art.id && e.from.path === path && !e.doubts.includes('testo tra virgolette non usato')) e.doubts.push('testo tra virgolette non usato');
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
