/**
 * Citations as lawyers write them in contracts and policies. `../cite.ts` reads
 * the full forms used in the Gazzetta; this file adds the short ones, and joins
 * each article to its act.
 */
import { Citations } from '../cite.ts';
import { LATIN } from '../model.ts';
import { normNum } from '../structure.ts';
import type { LegalPath } from './domain.ts';

export interface ActMention { urn: string; annex: string; at: number; end: number; doubts: string[] }
export interface Citation {
  act: string; annex: string; article: string; path: LegalPath; quote: string; at: number; end: number; doubts: string[];
}
export interface Unresolved { quote: string; at: number; why: string }

const N = (type: string, date: string, num: string) => `urn:nir:stato:${type}:${date};${num}`;
const LGS = 'decreto.legislativo', LEGGE = 'legge', DPR = 'decreto.del.presidente.della.repubblica', RD = 'regio.decreto';
const MODEL = 'nome generico: verificare a quale atto si riferisce';
/** Names in common use at the end of 2023. A doubt marks a name that fits more than one act. */
export const NAMES: [RegExp, string, string, string?][] = [
  [/disp(?:osizioni|\.)? (?:di )?att(?:uazione|\.)?(?: del)? (?:codice civile|c\. ?c\.|cod\. ?civ\.)/, N(RD, '1942-03-30', '318'), "DISPOSIZIONI PER L'ATTUAZIONE"],
  [/c\. ?p\. ?c\.|cod(?:ice|\.) (?:di )?proc(?:edura|\.) civ(?:ile|\.)/, N(RD, '1940-10-28', '1443'), 'CODICE DI PROCEDURA CIVILE'],
  [/c\. ?p\. ?p\.|cod(?:ice|\.) (?:di )?proc(?:edura|\.) pen(?:ale|\.)/, N(DPR, '1988-09-22', '447'), 'CODICE DI PROCEDURA PENALE'],
  [/c\. ?c\.(?! ?n\.? ?l)|cod(?:ice|\.) ?civ(?:ile|\.)/, N(RD, '1942-03-16', '262'), 'CODICE CIVILE'],
  [/c\. ?p\.(?! ?[cp]\.)|cod(?:ice|\.) ?pen(?:ale|\.)/, N(RD, '1930-10-19', '1398'), 'CODICE PENALE'],
  [/gdpr|rgpd|reg(?:olamento|\.)? ?(?:\(?ue\)? ?)?(?:generale sulla protezione dei dati|(?:n\. ?)?(?:\(ue\) ?)?(?:n\. ?)?2016\/679)(?: ?\(?ue\)?)?/, 'urn:eu:regolamento:2016;679', ''],
  [/codice (?:della |in materia di protezione dei dati personali|privacy)(?:privacy)?/, N(LGS, '2003-06-30', '196'), ''],
  [/l(?:egge|\.) ?(?:n\. ?)?104(?!\d| ?\/| del)/, N(LEGGE, '1992-02-05', '104'), ''],
  [/statuto dei lavoratori|st\. ?lav\.|s\. ?l\.(?= |,|\)|;)/, N(LEGGE, '1970-05-20', '300'), ''],
  [/(?:t\. ?u\.?|testo unico)(?: (?:sulla|della|in materia di|di))?(?: salute e)? ?sicurezza(?: (?:sul|nei luoghi di) lavoro)?|\btusl?\b/, N(LGS, '2008-04-09', '81'), ''],
  [/codice del consumo|cod\. ?cons\./, N(LGS, '2005-09-06', '206'), ''],
  [/t\. ?u\. ?f\.|\btuf\b|testo unico della finanza/, N(LGS, '1998-02-24', '58'), ''],
  [/t\. ?u\. ?b\.|\btub\b|testo unico bancario/, N(LGS, '1993-09-01', '385'), ''],
  [/t\. ?u\. ?i\. ?r\.|\btuir\b/, N(DPR, '1986-12-22', '917'), ''],
  [/codice dell'amministrazione digitale|\bcad\b/, N(LGS, '2005-03-07', '82'), ''],
  [/codice antimafia|codice delle leggi antimafia/, N(LGS, '2011-09-06', '159'), ''],
  [/codice dell'ambiente|testo unico (?:ambientale|dell'ambiente)|t\. ?u\. ?a\./, N(LGS, '2006-04-03', '152'), ''],
  [/codice della crisi(?: d'impresa)?(?: e dell'insolvenza)?|\bccii\b/, N(LGS, '2019-01-12', '14'), ''],
  [/codice della proprietà industriale|\bc\. ?p\. ?i\./, N(LGS, '2005-02-10', '30'), ''],
  [/codice delle assicurazioni(?: private)?/, N(LGS, '2005-09-07', '209'), ''],
  [/decreto antiriciclaggio/, N(LGS, '2007-11-21', '231'), ''],
  [/legge (?:sul|sulla protezione del) diritto d'autore/, N(LEGGE, '1941-04-22', '633'), ''],
  [/testo unico (?:sulla |della )?maternità(?: e(?: della)? paternità)?/, N(LGS, '2001-03-26', '151'), ''],
  [/testo unico (?:sul |del )?pubblico impiego/, N(LGS, '2001-03-30', '165'), ''],
  [/legge fallimentare/, N(RD, '1942-03-16', '267'), ''],
  [/legge biagi|decreto biagi/, N(LGS, '2003-09-10', '276'), ''],
  [/decreto trasparenza/, N(LGS, '2022-06-27', '104'), '', MODEL],
  [/decreto whistleblowing/, N(LGS, '2023-03-10', '24'), ''],
  [/codice dei contratti pubblici|codice (?:degli )?appalti/, N(LGS, '2023-03-31', '36'), '', 'dal 2023 il nome indica il nuovo codice; un testo precedente può riferirsi al D.Lgs. 50/2016'],
  [/jobs act/, N(LGS, '2015-06-15', '81'), '', MODEL],
];
const MONTH = 'gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre';
const MM = MONTH.split('|');
const TYPES: [string, string][] = [
  ['d\\. ?p\\. ?c\\. ?m\\.?|dpcm', 'decreto.del.presidente.del.consiglio.dei.ministri'],
  ['d\\. ?p\\. ?r\\.?|dpr|decreto del presidente della repubblica', DPR],
  ['d\\. ?lgs\\.?|d\\. ?leg\\.vo|d\\. ?l\\.vo|decreto legislativo|decr\\. ?leg\\.', LGS],
  ['r\\. ?d\\.|regio decreto', RD],
  ['d\\. ?m\\.|decreto ministeriale', 'decreto.ministeriale'],
  ['d\\. ?l\\.?|decreto[- ]legge', 'decreto.legge'],
  ['l\\.|legge', LEGGE],
];
const TYPE = `(?<![\\p{L}.])(?:${TYPES.map(([s], i) => `(?<t${i}>${s})`).join('|')})`;
const NUMBER = [
  // 8 giugno 2001, n. 231 / 08.06.2001 n. 231
  `(?:del )?(?<d>\\d{1,2})[°º]? ?(?<m>${MONTH}|[./-]\\d{1,2}[./-]) ?(?<y>\\d{4}),? ?(?:n\\.?|nr\\.?|num\\.) ?(?<n>\\d+)`,
  // n. 231/2001, n. 231 del 2001, n. 231 del 8 giugno 2001
  `(?:n\\.?|nr\\.?|num\\.)? ?(?<n2>\\d+)(?: ?/ ?(?<y2>\\d{4}|\\d{2}(?!\\d))| del (?:(?<d3>\\d{1,2})[°º]? (?<m3>${MONTH}) )?(?<y3>\\d{4}))`,
].join('|');
const SHORT = new RegExp(`${TYPE},? ?(?:${NUMBER})`, 'giu');
const NAMED = NAMES.map(([re, urn, annex, doubt]) => ({ re: new RegExp(`(?<![\\p{L}.])(?:${re.source})(?!\\p{L})`, 'giu'), urn, annex, doubt }));

/** Same length as the input, so offsets still hold. */
export const plain = (s: string) => s.replace(/[’‘`´]/g, "'").replace(/[\u00a0\n\t]/g, ' ');

/** Same act, even when one side gives only the year. */
export function sameAct(a: string, b: string): boolean {
  const k = (u: string) => /^(.*:)(\d{4})(?:-\d\d-\d\d)?(;.*)$/.exec(u);
  const x = k(a), y = k(b);
  return a === b || !!x && !!y && x[1] === y[1] && x[2] === y[2] && x[3] === y[3];
}

const FULL_CITES = /\d{4},? n\. ?\d+/;
function mentions(t: string): ActMention[] {
  const out: ActMention[] = [];
  const add = (m: Omit<ActMention, 'doubts'>, doubt?: string) => {
    if (!out.some(o => m.at < o.end && m.end > o.at)) out.push({ ...m, doubts: doubt ? [doubt] : [] });
  };
  for (const m of t.matchAll(SHORT)) {
    const g = m.groups!, type = TYPES[Object.keys(g).filter(k => /^t\d$/.test(k)).findIndex(k => g[k])]![1];
    const y = g.y ?? g.y2 ?? g.y3!, year = y.length === 2 ? `${+y > 30 ? 19 : 20}${y}` : y;
    const mon = g.m ?? g.m3, day = g.d ?? g.d3;
    const mm = mon && (MM.indexOf(mon.toLowerCase()) + 1 || +mon.replace(/\D/g, ''));
    const date = day && mm ? `${year}-${String(mm).padStart(2, '0')}-${day.padStart(2, '0')}` : year;
    add({ urn: N(type, date, g.n ?? g.n2!), annex: '', at: m.index, end: m.index + m[0].length });
  }
  // Forms only the Gazzetta reader knows.
  if (FULL_CITES.test(t)) for (const a of new Citations().all(t)) if (!a.annex) add({ urn: a.urn, annex: '', at: a.at, end: a.end });
  for (const n of NAMED) for (const m of t.matchAll(n.re)) add({ urn: n.urn, annex: n.annex, at: m.index, end: m.index + m[0].length }, n.doubt);
  return out.sort((a, b) => a.at - b.at);
}

const NUMS = `\\d+(?:[ -]?(?:${LATIN})(?![\\p{L}]))?(?:\\.\\d+)?`;
/** A hyphen joins two numbers only as a range: in "2-bis" it is part of the number. */
const SEP = '(?:, ?| e | ed | o | nonché | ?[-–] ?(?=\\d)| a )';
const LIST = (x: string) => `${x}(?:${SEP}(?:${x}))*`;
const LET = `[a-z]{1,2}(?:[ -](?:${LATIN}))?`;
const ORD = 'primo|secondo|terzo|quarto|quinto|sesto|ultimo';
const TOKEN = new RegExp([
  `(?<![\\p{L}.])(?:artt?\\.?|articol[oi]) ?(?:da )?(?<art>${LIST(NUMS)})(?<seq> ?(?:e |ed )(?:ss\\.?|seguenti|segg\\.?))?`,
  `(?<![\\p{L}.])(?:comm[ai]|commi|co\\.|c\\.) ?(?<com>${LIST(NUMS)})`,
  `(?<![\\p{L}])(?<ord>${ORD}) comma|(?<![\\p{L}])comma (?<ord2>${ORD})`,
  `(?<![\\p{L}.])(?:letter[ae]|lett\\.?) ?(?<let>["«]?${LET}["»]?\\)?(?:${SEP}["«]?${LET}["»]?\\))*)(?![\\p{L}])`,
  `(?<![\\p{L}.])(?:numer[oi]|n\\.|nn\\.) ?(?<num>${NUMS})\\)`,
  // European acts have paragraphs where Italian ones have commas.
  `(?<![\\p{L}.])(?:par\\.|paragraf[oi]|§) ?(?<par>${LIST(NUMS)})`,
].join('|'), 'giu');

const roman = (s: string) => normNum(s.trim().replace(/(\d)(?=[a-z])/i, '$1-'));
function numbers(list: string): string[] {
  const out: string[] = [], xs = list.split(new RegExp(`(${SEP})`, 'u'));
  for (let i = 0; i < xs.length; i += 2) {
    const sep = xs[i - 1]?.trim(), v = roman(xs[i]!);
    if ((sep === '-' || sep === '–' || sep === 'a') && /^\d+$/.test(v)) {
      const from = parseInt(out[out.length - 1] ?? v, 10);
      if (+v - from < 60) for (let k = from + 1; k < +v; k++) out.push(String(k));
    }
    out.push(v);
  }
  return out;
}
const letters = (s: string) => s.replace(/["«»)]/g, '').split(new RegExp(SEP, 'u')).map(x => normNum(x.trim())).filter(Boolean);

type Tok = { at: number; end: number } & (
  | { k: 'act'; act: ActMention } | { k: 'art'; nums: string[]; seq: boolean }
  | { k: 'comma' | 'letter' | 'number'; nums: string[] } | { k: 'own' });
const OWN = /(?:del |della |dell'|dello |al |alla |all')?(?:presente|presenti|ccnl|c\.c\.n\.l\.|contratto(?! (?:di lavoro )?collettivo)|accordo|allegato|capitolato|policy|procedura|codice etico|codice di condotta|codice disciplinare|statuto sociale|modello|regolamento (?:interno|aziendale)|condizioni generali)|(?:che (?:precede|segue)|precedente|successivo|di cui sopra)/giu;
const BACK = /(?:medesim[oa]|stess[oa]|citat[oa]|predett[oa]|suddett[oa]|anzidett[oa]|richiamat[oa]|suindicat[oa]|menzionat[oa]) (?<k>decreto|legge|codice|testo unico|d\. ?lgs\.|regolamento)|(?<k2>decreto|legge|codice|testo unico|d\. ?lgs\.|regolamento) (?:medesim[oa]|stess[oa]|citat[oa]|cit\.|predett[oa]|suddett[oa]|anzidett[oa])/giu;
/** Words that keep a citation going from one piece to the next. */
const JOIN = /^(?:[\s,()/–-]|(?:e|ed|o|nonché|di cui|del|dell'|della|dei|degli|dello|al|all'|alla|ai|agli|dal|dall'|dalla|ex|sensi|previst[oaie]|c\.d\.|cd\.|combinato disposto|in particolare|come modificato|anche)(?=[\s,(]|$|(?<=')))*$/iu;

/** Remembers the acts and the short names ("il Decreto") that a document has used so far. */
export class DocumentCitations {
  private last: ActMention[] = [];
  private names: { re: RegExp; act: ActMention }[] = [];

  /** Learn `(di seguito, il "Decreto")` before reading, since definitions may follow use. */
  constructor(whole: string) {
    const t = plain(whole);
    for (const a of mentions(t)) {
      const m = /^[^.;]{0,120}?\((?:[^()]{0,40}?(?:di seguito|in seguito|d'ora in (?:poi|avanti)|nel seguito|per brevità)[^()"“«]{0,40})?(?:(?:il|la|lo|l'|anche|solo) ?)*["“«]([^"”»]{3,40})["”»]\)/iu.exec(t.slice(a.end));
      if (!m) continue;
      // Only the nearest act before the brackets owns the name.
      if (mentions(t.slice(a.end, a.end + m[0].length)).length) continue;
      const name = m[1]!.trim().replace(/^(?:il|la|lo|l') ?/i, '');
      this.names.push({ re: new RegExp(`(?<![\\p{L}])${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?![\\p{L}]| ?\\d| (?:legislativo|legge|ministeriale))`, 'gu'), act: a });
    }
  }

  /** Read one clause. Call in document order. `headed`: the text opens with its own "Art. 3". */
  read(text: string, headed = false): { citations: Citation[]; acts: ActMention[]; unresolved: Unresolved[] } {
    const t = plain(text), toks: Tok[] = [], acts = mentions(t);
    const free = (at: number, end: number) => !toks.some(o => at < o.end && end > o.at);
    for (const a of acts) toks.push({ k: 'act', act: a, at: a.at, end: a.end });
    for (const n of this.names) for (const m of t.matchAll(n.re)) {
      const at = m.index, end = at + m[0].length;
      if (free(at, end)) toks.push({ k: 'act', at, end, act: { ...n.act, at, end } });
    }
    for (const m of t.matchAll(BACK)) {
      const at = m.index, end = at + m[0].length, want = (m.groups!.k ?? m.groups!.k2)!.toLowerCase();
      if (!free(at, end)) continue;
      const seen = [...this.last, ...toks.flatMap(o => o.k === 'act' && o.at < at ? [o.act] : [])].reverse();
      const hit = seen.find(a => /decreto|lgs/.test(want) ? /:decreto\./.test(a.urn) : want === 'legge' ? /:legge:/.test(a.urn)
        : want === 'regolamento' ? /urn:eu/.test(a.urn) : true);
      if (hit) toks.push({ k: 'act', at, end, act: { ...hit, at, end } });
    }
    const signing = /approva\w* (?:specific|espressa)|specificamente approva/i.test(t);
    for (const m of t.matchAll(TOKEN)) {
      const g = m.groups!, at = m.index, end = at + m[0].length;
      // "Art. 3 - Personale" is the clause's own heading; "articoli 2.3 e 5.1" are clauses of this document.
      if (!free(at, end) || g.art && (headed && at === 0 || /^\d+\.\d/.test(g.art))) continue;
      if (g.art && signing && !/^[\s,]*(?:del |della |dell')?(?:c\.|cod|d\.|l\.|legge)/iu.test(t.slice(end)) && toks.some(o => o.k === 'act' && o.end <= at)) continue;
      if (g.art) toks.push({ k: 'art', nums: numbers(g.art), seq: !!g.seq, at, end });
      else if (g.com ?? g.par) toks.push({ k: 'comma', nums: numbers((g.com ?? g.par)!), at, end });
      else if (g.ord ?? g.ord2) {
        const i = ORD.split('|').indexOf((g.ord ?? g.ord2)!.toLowerCase());
        toks.push({ k: 'comma', nums: [i === 6 ? '#-1' : String(i + 1)], at, end });
      } else if (g.let) toks.push({ k: 'letter', nums: letters(g.let), at, end });
      else toks.push({ k: 'number', nums: [roman(g.num!)], at, end });
    }
    for (const m of t.matchAll(OWN)) if (free(m.index, m.index + m[0].length)) toks.push({ k: 'own', at: m.index, end: m.index + m[0].length });
    toks.sort((a, b) => a.at - b.at);

    const citations: Citation[] = [], unresolved: Unresolved[] = [];
    let chain: Tok[] = [];
    const flush = () => { if (chain.length) this.chain(t, chain, citations, unresolved, toks); chain = []; };
    for (const k of toks) {
      const p = chain[chain.length - 1];
      if (p && !JOIN.test(t.slice(p.end, k.at))) flush();
      chain.push(k);
    }
    flush();
    this.last.push(...toks.flatMap(k => k.k === 'act' ? [k.act] : []));
    return { citations, acts: toks.flatMap(k => k.k === 'act' ? [k.act] : []), unresolved };
  }

  private chain(t: string, chain: Tok[], out: Citation[], unresolved: Unresolved[], all: Tok[]) {
    interface Art { nums: string[]; seq: boolean; paths: LegalPath[]; at: number; end: number; owner?: ActMention | 'own' }
    const arts: Art[] = [];
    let held: LegalPath[] = [], heldAt = -1;
    const cross = (ps: LegalPath[], kind: 'comma' | 'letter' | 'number', nums: string[]) =>
      (ps.length ? ps : [[]]).flatMap(p => nums.map(num => [...p, { kind, num }]));
    // Where each act stands, to give every article its act.
    const postfix = chain[0]!.k === 'act';
    let prev: ActMention | undefined;
    chain.forEach((k, i) => {
      const next = chain[i + 1], gap = next ? t.slice(k.end, next.at) : '';
      const cur = arts[arts.length - 1];
      if (k.k === 'art') {
        arts.push({ nums: k.nums, seq: k.seq, paths: held, at: heldAt >= 0 ? heldAt : k.at, end: k.end });
        held = []; heldAt = -1;
      } else if (k.k === 'act' || k.k === 'own') {
        const owner = k.k === 'act' ? k.act : 'own' as const;
        const before = i ? t.slice(chain[i - 1]!.end, k.at) : '';
        const joinsBack = /(?:^|[\s,(])(?:e|ed|nonché|o)\s/iu.test(before) || postfix && !/del|di cui|ex/iu.test(before);
        const open = arts.filter(a => !a.owner);
        for (const a of open) a.owner = prev && joinsBack ? prev : owner;
        if (k.k === 'act') prev = k.act; else prev = undefined;
      } else {
        // "comma 2 dell'art. 6", "lettera a) del comma 1": the smaller unit comes first.
        const ahead = next && (next.k === 'art' || k.k !== 'comma' && next.k === 'comma') && /^\s*,?\s*(?:del|dell'|di cui al|di cui all')\s*$/iu.test(gap);
        if (ahead || held.length) {
          if (heldAt < 0) heldAt = k.at;
          held = k.k === 'comma' && held.length ? held.flatMap(p => k.nums.map(num => [{ kind: 'comma' as const, num }, ...p])) : cross(held, k.k, k.nums);
        } else if (cur) {
          // A second group at the same level adds to the first ("comma 1, lett. a), comma 2").
          const last = cur.paths[cur.paths.length - 1];
          const rank = { comma: 0, letter: 1, number: 2 } as Record<string, number>;
          if (last && rank[last[last.length - 1]!.kind]! >= rank[k.k]!) {
            const stem = last.filter(s => rank[s.kind]! < rank[k.k]!);
            cur.paths.push(...k.nums.map(num => [...stem, { kind: k.k, num }]));
          } else {
            const deep = cur.paths.filter(p => p.length === last?.length);
            cur.paths = [...cur.paths.filter(p => p.length !== last?.length), ...cross(deep, k.k, k.nums)];
          }
          cur.end = k.end;
        }
      }
    });
    for (const a of arts) {
      let owner = a.owner ?? prev;
      const doubts: string[] = [];
      if (owner === 'own') continue;
      const quote = t.slice(a.at, Math.max(a.end, owner && owner.at >= a.at && owner.at - a.end < 60 ? owner.end : 0)).trim();
      if (!owner) {
        const near = [...all].reverse().find((o): o is Tok & { k: 'act' } => o.k === 'act' && o.end <= a.at);
        // A document that defines one law as "il Decreto" or "Testo Unico" is about that law.
        const main = this.names.length === 1 ? this.names[0]!.act : undefined;
        if (near) { owner = near.act; doubts.push(`atto non ripetuto accanto a «${quote}»: attribuito all'ultimo atto citato nella clausola`); }
        else if (main) { owner = main; doubts.push(`atto non indicato accanto a «${quote}»: attribuito a ${actName(main.urn, main.annex)}, che il documento definisce come riferimento`); }
        else { unresolved.push({ quote, at: a.at, why: 'articolo citato senza indicare l\'atto' }); continue; }
      }
      if (a.seq) doubts.push('«e seguenti»: collegato solo il primo articolo indicato');
      for (const article of a.nums) for (const path of a.paths.length && a.nums.length === 1 ? a.paths : a.paths.length && article === a.nums[a.nums.length - 1] ? a.paths : [[]])
        out.push({ act: owner.urn, annex: owner.annex, article, path, quote, at: a.at, end: a.end, doubts: [...owner.doubts, ...doubts] });
    }
  }
}

const NICE: Record<string, string> = { [LGS]: 'D.Lgs.', [LEGGE]: 'L.', 'decreto.legge': 'D.L.', [DPR]: 'D.P.R.', [RD]: 'R.D.', 'decreto.ministeriale': 'D.M.', 'decreto.del.presidente.del.consiglio.dei.ministri': 'D.P.C.M.' };
/** "D.Lgs. 8 giugno 2001, n. 231", or the name of the code. */
export function actName(urn: string, annex = ''): string {
  if (/^CODICE/i.test(annex)) return annex.toLowerCase().replace(/^c/, 'C');
  if (urn.includes('eu:regolamento:2016;679')) return 'Regolamento (UE) 2016/679 (GDPR)';
  const m = /:([a-z.]+):(\d{4})(?:-(\d\d)-(\d\d))?;(\w+)$/.exec(urn);
  if (!m) return urn;
  const type = NICE[m[1]!] ?? m[1]!.replaceAll('.', ' ');
  return `${type} ${m[3] ? `${+m[4]!} ${MM[+m[3] - 1]} ${m[2]}, n. ${m[5]}` : `n. ${m[5]}/${m[2]}`}${annex ? ` (${annex.toLowerCase()})` : ''}`;
}
