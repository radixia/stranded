import { mergeAnnex } from './annex-read.ts';
import type { Slot } from './annex.ts';
import { Citations, refOf, type ActRef } from './cite.ts';
import { clauseDate, readDate } from './dates.ts';
import { LATIN, LETTERS, type Act, type Article, type Node } from './model.ts';
import { articleIds, withHeads } from './novella.ts';
import { places, rank, type Place } from './places.ts';
import { mask, QRE } from './quotes.ts';
import { buildTree, labelOf } from './structure.ts';

export type UnitKind = 'article' | 'rubric' | 'alinea' | 'comma' | 'letter' | 'number' | 'sub' | 'period';
/** One step of a location. `num` is a label, or an ordinal "#1", "#-1" (last). */
export interface Step { kind: UnitKind; num: string; /** The same unit as an annex names it. */ place?: Slot }
export type Op =
  | { t: 'replaceWords'; old: string; to?: string; toEnd?: 'period' | 'unit'; text: string; every: boolean }
  | { t: 'insertWords'; anchor: string; where: 'after' | 'before'; text: string; every: boolean }
  | { t: 'append'; what: 'words' | 'period'; text: string }
  | { t: 'prepend'; what: 'words' | 'period'; text: string }
  | { t: 'replaceUnit'; units: Step[]; run?: boolean; text: string; untitled?: true }
  | { t: 'insertUnit'; kind: UnitKind; anchor?: Step; where: 'after' | 'before' | 'end' | 'start'; text: string }
  | { t: 'repealUnit'; units: Step[]; run?: boolean; how: 'abrogato' | 'soppresso' }
  /** The whole act is repealed: the edit holds for each of its articles, save those of `keep` or the commas of them named there. */
  | { t: 'repealAct'; keep?: { article: string; path: Step[] }[] }
  /** A whole annex, new or replaced, line by line. */
  | { t: 'setAnnex'; raw: string[] };
export interface Edit {
  id: string;
  from: { article: string; path: string };
  /** The instruction as printed, quotes included. */
  clause: string;
  target?: ActRef;
  article?: string;
  path: Step[];
  /** Set when the edit is to an annex: the place inside it, outer to inner. `article` then holds the annex's name. */
  place?: Slot[];
  op?: Op;
  /** Start date written in the instruction itself. */
  effective?: string;
  /** The words are changed wherever they stand in the act: the edit holds for each article that has them. */
  everywhere?: boolean;
  /** "ovunque ricorrano" in several places: the words need not stand in each. */
  among?: boolean;
  /** Anything the reader was not sure of. A doubt always sends the edit to a person. */
  doubts: string[];
}

interface Ctx {
  target?: ActRef; article?: string; path: Step[];
  /** "Sono abrogati:" in front of a list applies to each item. */
  repeal?: 'abrogato' | 'soppresso';
  /** "Negli articoli da 1 a 24, ovunque ricorrano:" in front of a list of words. */
  every?: boolean;
  effective?: string;
  /** The text around gives a start that no date could be read from. */
  later?: boolean;
  /** The act is taken from the comma before, which this one does not say. */
  guess?: boolean;
}

/** Put what a text names on top of what already holds. */
function over(c: Ctx, p: Place): Ctx {
  const out: Ctx = { ...c, path: [...c.path] };
  if (p.act && !(p.back && c.target)) {
    if (p.act.urn !== c.target?.urn) { out.article = undefined; out.path = []; }
    out.target = p.act.urn ? p.act : undefined; out.guess = undefined;
  }
  if (p.article !== undefined) { out.article = p.article; out.path = []; }
  const own = p.anchor && p.anchor.step.kind !== 'article' ? [...p.path, p.anchor.step] : p.path;
  if (own.length) {
    const top = Math.min(...own.map(s => rank(s.kind)));
    out.path = [...out.path.filter(s => rank(s.kind) < top && !(s.kind === 'alinea' && top < 5)), ...p.path];
  }
  if (p.anchor?.step.kind === 'article') out.path = [];
  return out;
}

const AUX = `(?:e'|è|sono|viene|vengono)`;
/** The verb of an instruction. Without "e'" or "sono" it may only be a participle ("introdotto da"). */
const VERB = new RegExp(`(?<![\\p{L}'])(?:(?<aux>${AUX}) (?:(?:,? ?(?:altresi'|conseguentemente|pertanto|quindi|di conseguenza|rispettivamente|cosi'|inoltre|infine|in fine|alla fine|da ultimo|all'inizio),? )+)?)?(?<stem>sostituit|sostitut|inserit|aggiunt|premess|antepost|soppress|abrogat|eliminat)[aeio](?![\\p{L}])`, 'giu');
const PAR = `(?:parol[ae]|cifr[ae]|segn[oi](?: d(?:i |')interpunzione)?|period[oi]|numer[oi]|espression[ei]|import[oi]|sigl[ae]|rubrica|locuzion[ei]|dat[ae]|lemm[ai]|disposizion[ei]|virgol[ae]|congiunzion[ei]|numerazion[ei]|dizion[ei]|valor[ei]|denominazion[ei]|dicitur[ae]|acronim[oi])`;
const THE = `(?:(?:il|lo|la|l'|i|gli|le) ?)?`;
/** One quotation or a row of them: "le parole: A, B e C", "le parole A e la parola B". */
const ROW = `${QRE}(?:(?:,? (?:e|ed|nonche'|o|ovvero) |, )(?:${THE}${PAR}:? ?)?${QRE})*`.replaceAll('(\\d+)', '\\d+');
/** The same without a new noun: "e le parole" after a new text opens the next instruction. */
const TEXTS = `${QRE}(?:(?:,? (?:e|ed) |[, ]+)${QRE})*`.replaceAll('(\\d+)', '\\d+');
const EVERY = `(?:,? ?(?:ovunque|dovunque|ogni volta|in ogni|in qualunque)[^,;:\u27e6]*,?)`;
const NAMES = `(?:l[ae] )?(?:seguent[ei]|(?:denominazion|dicitur|parol|espression)[aei])(?: (?:di )?)?:? ?`;
const NAMED_ROW = `${QRE}(?:(?:,? (?:e|ed) |, )(?:di |${NAMES})?${QRE})*`.replaceAll('(\\d+)', '\\d+');
const ACTIVE = new RegExp(`(?:l[ae] )?(?:denominazion[ei]|dicitur[ae]|parol[ae]|espression[ei])(?: di)?:? ?(?<neu>${NAMED_ROW}) sostituisc(?:e|ono),?(?=[^;]*(?:ovunque|dovunque))[^;\u27e6]*?${NAMES}(?<old>${NAMED_ROW})[^\u27e6;]*`, 'iu');
/** The words an instruction is about, at the end of what precedes its verb. */
const WORDS = new RegExp(`(?<pos>(?<![\\p{L}])(?:dopo|prima(?: di| del(?:la|le|l')?)?|tra|fra) ?)?${THE}(?<par>${PAR})?(?<da>,? ?(?:da(?: ${THE}${PAR})?|dall[ae] parol[ae]))?:? ?(?<row>${ROW})(?:`
  + `,? ?(?:e )?(?:(?:sino|fino) )?(?:a|ad|al|alla|alle|allo|all')(?: (?:successiv[ae] )?${PAR})?:? ?(?<to>${QRE.replace('(\\d+)', '\\d+')})`
  + `|,? ?(?<fin>(?:e )?(?:(?:sino|fino) )?(?:(?:alla|a) fine|al termine))(?: (?<of>(?:del|dello|della|dell') ?(?:\\p{L}+ )?(?:periodo|comma|lettera|numero|alinea|articolo)))?)?(?<every>${EVERY})?(?<rest>[^\u27e6]*)$`, 'iu');
const KW = `(?:parol|cifr|espression|segn|sigl|period|comm|letter|numer|articol|capovers|alinea|rubric|punt|cap[oi]|titol|sezion|voc|tabell|allegat|trattin|import|valor|dat[ae])\\p{L}*`;
/** What follows "sostituito": "dal seguente: Q". */
const BY = new RegExp(`^(?<every>${EVERY})?,? ?(?:rispettivamente,? ?)?(?:,? ?(?:con )?(?:da|del|della|delle|dal|dallo|dalla|dall'|dai|dagli|dalle|con|con il|con la|con le|con i|col|coi) ?)?(?:seguent[ei])?,? ?(?<kw>${KW})?(?: seguent[ei])?,? ?[:;]? ?(?<row>${TEXTS})`, 'iu');
/** What follows "aggiunto": ", in fine, il seguente periodo: Q". */
const NEW = new RegExp(`^(?<f1>,? ?(?:in fine|infine|alla fine|in calce|da ultimo|all'inizio))?,? ?(?:anche |altresi',? |rispettivamente,? )?(?:(?:il|lo|la|l'|i|gli|le|un|una) ?)?(?:ulterior[ei] )?(?:seguent[ei])?,? ?(?<kw>${KW})?(?<lab> [^\u27e6;:]{1,60}?)?(?: ?seguent[ei])?,?(?<f2> ?(?:in fine|infine|alla fine),?)?[:;]? ?(?<row>${TEXTS})(?<f3>,? (?:in fine|infine))?`, 'iu');
const AFTER_VERB = new RegExp(`^,? ?(?:altresi'|inoltre)?,? ?(?:(?:il|lo|la|i|gli|le) |l')`, 'i');
/** A condition that narrows the instruction: nothing here can apply it. */
const ONLY_IF = /(?<![\p{L}])(?:limitatamente|ad eccezione|fatt[oaie] salv[oaie]|salvo|tranne|eccetto|nella parte in cui|per la parte|nei limiti)(?![\p{L}])/iu;
const SOME_USES = /^\W*(?:con (?:esclusivo )?(?:riguardo|riferimento)|relativamente|limitatamente|per quanto (?:riguarda|concerne)|in relazione) (?:a|al|alla|alle|agli|ai|il|la|le|gli|i)(?: sole)? ?(?:funzion|materi|competenz|attivit|compit)/i;
const LOOKS_LIKE_EDIT = /(?<![\p{L}])(?:sostituit|sostitut|inserit|aggiunt|soppress|abrogat|premess|antepost|eliminat|modificat|rinumerat|ridenominat|rinominat)[aeio](?![\p{L}])/iu;
const ORDERS_TEXT = new RegExp(`(?:seguent[ei]|parol[ae]|period[oi]|comm[ai]|letter[ae]|cifr[ae]|articol[oi]|rubrica|numer[oi]|titolo|sostituit[aeio]|inserit[aeio]|aggiunt[aeio])[^.;\u27e6]{0,40}${QRE}`, 'i');
const RENUMBERS = /(?:e'|è|sono) (?:conseguentemente )?(?:rinumerat|ridenominat|rinominat)[aeio]/i;
/** "L'autorizzazione di spesa di cui all'articolo 5 ... e' incrementata": the law changes, its text does not. */
const EFFECT = /(?:autorizzazion[ei]|indennita'|misur[ae]|valor[ei]|assegn[oi]|compens[oi]|contribut[oi]|contingent[ei]|trattament[oi]|limit[ei]|fond[oi]|dotazion[ei]|stanziament[oi]|risorse|spes[ae]|termin[ei]|import[oi])[^;:]{0,160}?(?:di cui|previst[aeio]|fissat[aeio]|stabilit[aeio]|iscritt[aeio])[^;]*?(?:e'|è|sono) (?:\p{L}+ )?(?:incrementat|rideterminat|ridott|prorogat|differit|rifinanziat|integrat|elevat|fissat)[aeio](?![\p{L}])/iu;

/** "ogni riferimento al Ministero A, ovunque ricorra, deve intendersi riferito all'Agenzia B": the words stay as they are. */
const REFERS = /(?<![\p{L}])(?:riferiment[oi]|richiam[oi])(?![\p{L}])[^;:]{0,300}?(?:si |deve |devono |va |vanno |e'? |sono )(?:da )?(?:\p{L}+ )?(?:intend\p{L}*|intes[oiae]) (?:\p{L}+ )?(?:riferit|sostituit|effettuat|fatt)?[oiae]?(?![\p{L}])/iu;
/** "il termine previsto dall'articolo 8, gia' prorogato dall'articolo 1 della legge B, e' prorogato": what an earlier law did to it. */
const EARLIER = /,? gia' \p{L}+[aeio] [^;]*?(?=, (?:e'|è|sono) )/giu;
/** The last thing before the verb that an EFFECT is about. */
function nearest(t: string): string {
  let s = EFFECT.exec(t)?.[0] ?? t;
  for (;;) { const m = EFFECT.exec(s.slice(1)); if (!m) return s; s = m[0]; }
}

/** "a decorrere dalla data di cui al comma 1": a start that no date gives. */
const LATER = /(?:(?:a decorrere|a partire|con effetto|con decorrenza|decors[iao]|fino al)(?: (?:da|al)[^\s]*| ?dall')|(?<![\p{L}])dalla data (?:di|in cui))[^,;:]*/giu;
const PARTIAL = 'istruzione con eccezioni o condizioni';
const SPARES = /,? (?:ad eccezione|ad esclusione|eccetto|tranne|salvo|fatt[aoei] (?:eccezione|salv[aoei])|limitatamente)(?![\p{L}])/iu;
const NOW = /entrata in vigore del(?:la|le)? (?:\p{L}+ )*?present[ei]|data di pubblicazione/iu;
/** "A decorrere dall'anno 2023" says to what the new text applies, not when it is written. */
const PERIOD = /(?:da|dal|dall'|dagli|dai) ?(?:\p{L}+ )?(?:ann[oi]|period[oi]|eserciz\p{L}+|mes[ei])(?![\p{L}])/iu;
const late = (t: string) => [...t.matchAll(LATER)].some(x => (/dalla data (?:di|in cui)/i.test(x[0]) || !readDate(x[0].slice(0, 50))) && !NOW.test(x[0]) && !PERIOD.test(x[0]));
const unsure = (t: string) => late(t) ? ['decorrenza non determinata'] : [];

const quotesIn = (s: string) => [...s.matchAll(new RegExp(QRE, 'g'))].map(m => m[1]!);
const kindOf = (w = ''): UnitKind | 'words' | 'block' | undefined => /^(?:comm|capov)/i.test(w) ? 'comma' : /^lett/i.test(w) ? 'letter' : /^(?:num|punt)/i.test(w) ? 'number'
  : /^art/i.test(w) ? 'article' : /^period/i.test(w) ? 'period' : /^alin/i.test(w) ? 'alinea' : /^rubr/i.test(w) ? 'rubric' : /^(?:cap[oi]|titol|sez)/i.test(w) ? 'block' : w ? 'words' : undefined;
const BLOCK = /^\s*(?:Capo|Titolo|Sezione|Parte|Libro)\s+[IVXL\d]/i;
/** The unit a quoted text is, by its own label. */
function unitOf(text: string): UnitKind | 'block' | undefined {
  if (BLOCK.test(text)) return 'block';
  if (articleIds(text).length) return 'article';
  const l = labelOf(text);
  return l && l.rest ? l.kind : undefined;
}
/** Sentence breaks outside quotes. */
const sentences = (t: string) => t.replace(/(?<=\u27e7\.) (?=\u27e6)/g, '\u2060').split(/(?<=(?<!(?<![\p{L}])(?:n|nn|art|artt|lett|co|c|d|l|lgs|p|r|s|cfr|ss|S\.p|[A-Z]))\.)\s+(?=["(]?[A-ZÈ\u27e6])/u).map(s => s.replaceAll('\u2060', ' ')).filter(s => s.trim());

/** Read every edit an act orders. */
export function readEdits(act: Act): Edit[] {
  const cites = new Citations(act.urn);
  const out: Edit[] = [];
  cites.learn(act.title);
  for (const art of act.articles) if (!art.annex) { readArticle(art, cites, out); listed(act, art, out); }
  return mergeAnnex(act, out);
}
/** "Le disposizioni di cui all'allegato 1 sono abrogate": each line of that annex is read as an order of its own. */
export const LISTS = /(?:disposizioni|norme|provvedimenti|atti) (?:\p{L}+ )?(?:di cui|elencat[ei]|indicat[ei]|riportat[ei]|contenut[ei]) (?:al|all'|nell'|nella |alla )(allegato|tabella|elenco)(?: ([A-Z]|\d+|[IVX]+)(?![\p{L}\d]))?[^.;:]{0,80}? sono abrogat[ei]/iu;
function listed(act: Act, art: Article, out: Edit[]) {
  for (const l of art.raw) {
    const m = LISTS.exec(l), label = /^\S+[.)]/.exec(l)?.[0] ?? ''; if (!m) continue;
    const of = act.articles.filter(a => a.annex && a.annex.toLowerCase() === `${m[1]}${m[2] ? ` ${m[2]}` : ''}`.toLowerCase());
    if (of.length !== 1) continue;
    // A row names an act; its number and its closing stop are set aside.
    const rows = of[0]!.raw.map(r => r.replace(/^(?:\d+|[a-z]{1,2})[.)] /, '').replace(/[.;]\s*$/, '')).filter(r => / n\. ?\d/.test(r));
    rows.forEach((r, i) => {
      const own: Edit[] = [], from = { article: art.id, path: label };
      readArticle({ ...art, raw: ['1. Sono abrogati:', `a) ${r[0]!.toLowerCase()}${r.slice(1)};`] }, new Citations(act.urn), own);
      // "Quanto resta della legge ...": less than the act it names.
      const plain = /^(?:l'|gli |il |i |le |la )?(?:articol|comm|letter|legge|decret|regi)/i.test(r);
      const good = plain ? own.filter(e => e.target?.urn && /^repeal/.test(e.op?.t ?? '')) : [];
      for (const [k, e] of good.entries()) out.push({ ...e, id: `${art.id}:${m[1]!.toLowerCase()}-${i + 1}${k ? `.${k + 1}` : ''}`, from });
      if (!good.length) {
        const target = new Citations(act.urn).all(r).find(c => c.urn);
        out.push({ id: `${art.id}:${m[1]!.toLowerCase()}-${i + 1}`, from, clause: r, ...(target ? { target: { urn: target.urn, annex: target.annex } } : {}), path: [], doubts: ["riga dell'elenco delle abrogazioni non letta"] });
      }
    });
  }
}

const SPACED = new RegExp(`(\\d-(?:${LATIN}))\\. (?=\\d{1,2}, comm)`, 'gi');
const GLUED = new RegExp(`(?<=[:;.\\u27e7]|; e|, e) (?=(?:\\d+(?:-\\w+)?\\.|(?:${LETTERS})(?:-\\w+)?\\)|\\d+(?:-\\w+)?\\)) ?\\S)`, 'g');
const ALPHA = 'abcdefghilmnopqrstuvz';
/** "2" then "3" or "2-bis"; "b" then "c" or "b-bis"; "z" then "aa". */
function follows(prev: string, next: string): boolean {
  const [p = '', ps] = prev.split('-'), [n = '', ns] = next.split('-');
  if (p === n) return !!ns && ns !== ps;
  if (ns) return false;
  if (/^\d+$/.test(p) && /^\d+$/.test(n)) return +n === +p + 1;
  if (!/^[a-z]+$/.test(p + n)) return false;
  const i = ALPHA.indexOf(p[0]!), up = p[0] === 'z' ? ALPHA[0]! : ALPHA[i + 1];
  return n.length === p.length + (p[0] === 'z' ? 1 : 0) && n[0] === up || n.length === p.length && ({ i: 'j', j: 'k', k: 'l' } as Record<string, string>)[p] === n;
}
/**
 * The Gazzetta text sometimes runs commas and letters together on one line.
 * A label is taken for one only when it is the next in its own series.
 */
export function unglue(lines: string[]): { lines: string[]; nested: Set<number> } {
  const out: string[] = [], nested = new Set<number>();
  const last: Record<string, string> = {};
  // Letters may start again below a number: "b) all'articolo 5: 1) al comma 2: a) ...; b) ...; c) all'articolo 6".
  const order = ['comma', 'letter', 'number', 'low', 'sub'];
  let outer = '';
  const mark = (kind: string, num: string) => { last[kind] = num; for (const k of order.slice(order.indexOf(kind) + 1)) delete last[k]; };
  const names = (t: string) => /^(?:\S+ ){0,2}(?:all'|l'|gli |agli |nell'|dell')?articol[oi](?![\p{L}])/iu.test(t);
  /** Which series a letter goes on: the one below a number, or the outer one. */
  const level = (num: string, rest: string, opened: boolean): 'low' | 'letter' | undefined => {
    if (num === 'a' && opened && last.number !== undefined) return 'low';
    const low = last.low !== undefined && follows(last.low, num), up = last.letter !== undefined && follows(last.letter, num);
    return low && !(up && names(rest) && names(outer)) ? 'low' : up ? 'letter' : undefined;
  };
  // "le lettere a),\nb) ed e) sono abrogate": a list of labels broken by a line end.
  const whole: string[] = [];
  for (const l of lines) {
    if (whole.length && /(?:lettere|numeri) (?:[^\s,]+\), )*[^\s,]+\),$/.test(whole[whole.length - 1]!) && /^[^\s,]+\)(?:,| e | ed )/.test(l)) whole[whole.length - 1] += ` ${l}`;
    else whole.push(l);
  }
  let opened = false;
  for (const line of whole) {
    let from = 0, low = false;
    const enter = (kind: string, num: string, rest: string) => { mark(kind, num); low = kind === 'low'; if (kind === 'letter') outer = rest; };
    const push = (t: string) => { if (low) nested.add(out.length); out.push(t); low = false; };
    const l0 = labelOf(line);
    if (l0) enter(l0.kind === 'letter' ? level(l0.num, l0.rest, opened) ?? 'letter' : l0.kind, l0.num, l0.rest);
    for (const m of line.matchAll(GLUED)) {
      const l = labelOf(line.slice(m.index + 1)); if (!l || !l.rest) continue;
      const before = line[m.index - 1]!;
      let kind: string = l.kind, ok: boolean;
      if (kind === 'letter' && (last.low !== undefined || before === ':' && last.number !== undefined)) {
        const k = before === '.' ? undefined : level(l.num, l.rest, before === ':');
        ok = !!k; kind = k ?? kind;
      } else {
        const prev = last[kind];
        ok = kind === 'comma' ? !!prev && /[.\u27e7]/.test(before) && /^["(\u27e6A-ZÈ]/.test(l.rest) && follows(prev, l.num)
          : before === ':' ? !prev && (l.num === 'a' || l.num === '1') : !!prev && before !== '.' && follows(prev, l.num);
      }
      if (!ok) continue;
      push(line.slice(from, m.index)); from = m.index + 1; enter(kind, l.num, l.rest);
    }
    push(line.slice(from));
    opened = /:\s*$/.test(line);
  }
  return { lines: out, nested };
}

type Words = { old: string; near?: string; pos?: string; to?: string; toEnd?: 'period' | 'unit'; every: boolean };

function readArticle(art: Article, cites: Citations, out: Edit[]) {
  const m = mask(art.raw.join('\n'));
  // "all'articolo 9-ter. 2, comma 1"
  m.text = m.text.replace(SPACED, '$1.')
    // "sono inseritele seguenti", "dopo le parole: A inserire le seguenti: B"
    .replace(/((?:inserit|aggiunt|sostituit|soppress)[aeio])(?=(?:l[aei]|il|i|gli|dal|dalle|dalla|dai) seguent)/g, '$1 ')
    .replace(/(?<=\u27e7,? )(inser|aggiung)(?:ire|ere)(?= (?:l[ae]|il|i|gli) seguent)/g, (_, w: string) => `sono ${w === 'inser' ? 'inserite' : 'aggiunte'}`);
  const show = (s: string) => s.replace(new RegExp(QRE, 'g'), (_, i: string) => `«${m.quotes[+i]}»`).trim();
  const q = (i: string) => m.quotes[+i] ?? '';
  /** The place of the comma before, for "al medesimo articolo". */
  let before: Ctx = { path: [] };

  /** "Modifiche al decreto legislativo ...": the heading names the act, and the text below may not repeat it. */
  let titled: ActRef | undefined;
  const heading = (t: string) => {
    if (!/(?:modific|integrazion|abrogazion|introduzion|inseriment|soppression|sostituzion|novell)/i.test(t)) return;
    const acts = cites.all(t).filter(a => a.urn && !a.back);
    if (new Set(acts.map(a => a.urn)).size === 1) titled = refOf(acts[0]!);
  };

  const visit = (n: Node, ctx: Ctx, path: string) => {
    const here = `${path}${n.label ? ` ${n.label}` : ''}`.trim();
    let ctxs = [ctx];
    if (!path && !n.label && !n.kids.length) heading(n.text);
    if (n.kind !== 'rubric') ctxs = clause(n.text, ctx, here, n.kids.length > 0);
    cites.learn(n.text);
    const def = new RegExp(`^${QRE}(?::| (?:il|la|lo) )`).exec(n.text); if (def) cites.define(q(def[1]!), n.text);
    for (const c of ctxs) for (const k of n.kids) visit(k, c, here);
    if (n.tail) { clause(n.tail, { path: [] }, here, false); cites.learn(n.tail); }
    if (!path && ctxs[0]?.target) before = ctxs[0];
  };

  /** The sentence as printed, when it is read in other words. */
  let printed: string | undefined;
  /** Set while the words of one instruction are read for several places. */
  let many = false;
  const put = (path: string, clause: string, c: Ctx, op: Op | undefined, doubts: string[], article = c.article) => {
    const d = [...doubts, ...quotesIn(clause).some(i => m.bad.has(+i)) ? ['virgolette non bilanciate'] : []];
    if (c.later && !c.effective) d.push('decorrenza non determinata');
    if (c.guess && c.target) d.push('atto dedotto dal comma precedente');
    if (!c.target) d.push('atto da modificare non identificato');
    if (!article && op?.t !== 'repealAct') d.push('articolo da modificare non identificato');
    // "ovunque ricorrano" in a whole act.
    const everywhere = op?.t === 'replaceWords' && op.every && !article && !c.path.length && !!c.target && d.length === 1;
    // "Con riguardo alle funzioni in materia di energia, la denominazione A sostituisce, ovunque presente, B": where B is meant so, a person must tell.
    if (op?.t === 'replaceWords' && op.every && SOME_USES.test(clause)) { op = undefined; d.push(PARTIAL); }
    else if (everywhere) d.length = 0;
    // "alla parte IV, le parole ..., ovunque ricorrano": which articles, a person must tell.
    else if (op?.t === 'replaceWords' && op.every && !article && c.target) op = undefined;
    const e: Edit = { id: `${art.id}:${out.length + 1}`, from: { article: art.id, path }, clause: show(printed ?? clause), target: c.target, article,
      path: c.path, op, effective: c.effective, ...(everywhere ? { everywhere } : {}), ...(op?.t === 'replaceWords' && op.every && (many || c.every) && !everywhere ? { among: true } : {}), doubts: [...new Set(d)] };
    const key = JSON.stringify([e.clause, e.target, e.article, e.path, e.op]);
    if (!out.some(x => x.from.path === path && key === JSON.stringify([x.clause, x.target, x.article, x.path, x.op]))) out.push(e);
  };

  /** Returns the contexts that the children inherit. */
  const clause = (t: string, ctx: Ctx, path: string, hasKids: boolean): Ctx[] => {
    let cur = [ctx];
    const parts = sentences(t);
    parts.forEach((s, i) => { cur = sentence(s, cur, path, hasKids && i === parts.length - 1); });
    return cur;
  };

  /** What a text names, on top of each context. */
  const at = (cur: Ctx[], text: string): { c: Ctx; p: Place }[] => {
    let ps = places(text, cites);
    // A place in a foreign act, next to real ones, is a reference.
    if (ps.some(p => p.act?.urn !== '')) ps = ps.filter(p => p.act?.urn !== '');
    if (!ps.length || ps.every(p => !p.act)) {
      // "Le norme stabilite dal decreto X si applicano con le seguenti modificazioni:"
      const acts = /modific/i.test(text) && cur.every(c => !c.target) ? cites.all(text).filter(a => a.urn) : [];
      const only = new Set(acts.map(a => a.urn)).size === 1 ? refOf(acts[0]!) : undefined;
      ps = (ps.length ? ps : [{ path: [] }]).map(p => only ? { ...p, act: only } : p);
    }
    const effective = clauseDate(text);
    const same = /(?:medesim|stess|predett|citat)[oa] (articolo|comma)(?! \d)/i.exec(text);
    const res: { c: Ctx; p: Place }[] = [];
    for (const c0 of cur) for (const p of ps) {
      let base = c0;
      if (!base.target && !p.act && (same || !base.article && p.article && before.target && /(?:medesim|stess|predett|citat)[oa] (?:decreto|legge|codice|testo unico)/i.test(text)))
        base = { ...base, target: before.target, article: base.article ?? before.article, path: same?.[1] === 'comma' ? before.path : [] };
      // "di cui all'articolo 2 del decreto-legge ..., al comma 3 del medesimo articolo 2"
      if (!base.target && !p.act && p.article) {
        const again = new RegExp(`(?:medesim|stess|predett|citat)[oa] articolo ${p.article}(?![\\d-])`, 'i').exec(text);
        const a = again && cites.all(text.slice(0, again.index)).find(x => x.urn && new RegExp(`articol[oi] ${p.article}(?:,[^;]*)?,? del(?:la|l'|lo)? ?$`, 'i').test(text.slice(0, x.at)));
        if (a) base = { ...base, target: refOf(a) };
      }
      const c = over(base, p);
      if (!c.target && !p.act && (p.article || p.anchor || p.other && /^(?:tit|cap|sez|part|lib)/i.test(p.other)) && titled) c.target = titled;
      else if (!c.target && !p.act && p.article && before.target) { c.target = before.target; c.guess = true; }
      if (effective) c.effective = effective;
      if (!res.some(x => JSON.stringify([x.c, x.p.the, x.p.anchor]) === JSON.stringify([c, p.the, p.anchor]))) res.push({ c, p });
    }
    return res;
  };

  const sentence = (s0: string, ctxs: Ctx[], path: string, hasKids: boolean): Ctx[] => {
    // "Ovunque ricorrano, la parola A e' sostituita da B e l'acronimo C e' sostituito da D": said once for both.
    let cur = /^(?:ovunque|dovunque) ricorrano,/i.test(s0.trim()) ? ctxs.map(c => ({ ...c, every: true })) : ctxs, from = 0, any = false;
    // "Le denominazioni A e B sostituiscono, ovunque presenti, le denominazioni C e D": read as "C e D sono sostituite da A e B".
    const turned = ACTIVE.exec(s0), s = turned ? `${s0.slice(0, turned.index)}le parole ${quotesIn(turned.groups!.old!).map(i => `\u27e6${i}\u27e7`).join(', ')}, ovunque ricorrano, sono sostituite dalle seguenti: ${quotesIn(turned.groups!.neu!).map(i => `\u27e6${i}\u27e7`).join(', ')}` : s0;
    printed = turned ? s0 : undefined;
    const verbs = [...s.matchAll(VERB)];
    let stem = '';
    for (let i = 0; i < verbs.length; i++) {
      const v = verbs[i]!;
      if (v.index < from) continue;
      const next = verbs.slice(i + 1).find(x => x.groups!.aux)?.index ?? s.length;
      const r = order(s.slice(from, v.index), v, s.slice(v.index + v[0].length), s.slice(v.index + v[0].length, next), cur, path, hasKids);
      if (!r) continue;
      any = true; from = v.index + v[0].length + r.used; cur = r.next; stem = v.groups!.stem!;
      // "... e dopo le parole: A le seguenti: B": the verb is not said again.
      for (;;) {
        const rest = s.slice(from), g = /^,? ?(?:e|ed|nonche')? ?(?=dopo |prima )[^\u27e6;]*\u27e6\d+\u27e7,? (?=(?:la|le|il|i) seguent)/i.exec(rest);
        if (!g || !/^(?:inser|agg)/.test(stem)) break;
        const w = new RegExp(VERB.source, 'iu').exec(`sono ${stem}e`);
        const again = order(g[0], w!, ` ${rest.slice(g[0].length)}`, ` ${rest.slice(g[0].length)}`, cur, path, hasKids);
        if (!again) break;
        from += g[0].length + again.used - 1; cur = again.next;
      }
    }
    const rest = s.slice(from);
    if (!any && !hasKids && REFERS.test(rest)) {
      const told = at(cur, rest.slice(0, rest.search(REFERS))).filter(x => x.c.target && x.c.article);
      for (const { c } of told) put(path, rest, c, undefined, ['riferimenti da intendere ad altro soggetto o atto: il testo non cambia']);
      if (told.length) return cur;
    }
    if (!any && !hasKids && ctxs[0]!.repeal) { const r = repealed(rest, '', ctxs, path, ctxs[0]!.repeal, true); if (r) return r; }
    // A quotation that swallowed the verb behind it.
    const quoted = ORDERS_TEXT.test(rest), broken = !quoted && !any && !hasKids && quotesIn(rest).some(i => m.bad.has(+i));
    if ((LOOKS_LIKE_EDIT.test(rest) && quoted || broken || RENUMBERS.test(rest) || !any && EFFECT.test(rest)) && !(hasKids && !any)) {
      const why = broken ? 'virgolette non bilanciate' : quoted ? 'istruzione non compresa' : RENUMBERS.test(rest) ? 'rinumerazione non eseguita' : 'importo o termine cambiato senza modificare il testo';
      // "In attuazione dell'articolo 2, il fondo di cui all'articolo 5 e' incrementato": only what stands with the verb.
      const near = quoted || broken || RENUMBERS.test(rest) ? rest : nearest(rest.replace(EARLIER, ''));
      const where = quoted || broken || RENUMBERS.test(rest) ? at(cur, rest) : at([{ path: [] }], near.replace(/di cui (?=al)|previst[aeio] (?=dal)/g, '').replace(/(?<![\p{L}])dal(?=l|(?: ))/gu, 'al'));
      const told = new Set<string>();
      for (const { c } of where) if (!told.has(JSON.stringify([c.target, c.article])) && told.add(JSON.stringify([c.target, c.article])) && (quoted || broken || c.target && c.article)) put(path, rest, c, undefined, [why]);
    }
    if (!hasKids) return cur;
    const since = readDate(/(?:abrogat|soppress)[aeio] (?:a decorrere |a partire |con effetto |con decorrenza )?dal(?:l')? ?[^,;:]{0,25}/i.exec(rest)?.[0] ?? '');
    const more = { ...(late(rest) ? { later: true } : {}), ...(EVERY_AFTER.test(rest) ? { every: true } : {}), ...(since ? { effective: since } : {}) };
    const rep = /(?:sono|e'|è|restano|(?:dalla|dal|decorrere)[^:]*) (?:altresi' |inoltre )?(abrogat|soppress)[aeio](?:[^:\u27e6]*)?:?\s*$/i.exec(rest)?.[1];
    return at(cur, rest).map(({ c }) => ({ ...c, ...more, ...(rep ? { repeal: /^abr/i.test(rep) ? 'abrogato' as const : 'soppresso' as const } : {}) }));
  };

  /** One verb with what stands around it. Undefined when it orders nothing. */
  function order(left: string, v: RegExpExecArray | RegExpMatchArray, right: string, near: string, cur: Ctx[], path: string, hasKids: boolean): { used: number; next: Ctx[] } | undefined {
    const stem = v.groups!.stem!.toLowerCase(), done = (used: number, next: Ctx[]) => ({ used, next: next.length ? next : cur });
    const drop = /^(?:sopp|elim|abr)/.test(stem);
    const doubts: string[] = [];
    if (ONLY_IF.test(left.replace(/(?:^|[,;] )(?:fermo|salvo)[^,]*,/gi, ''))) doubts.push(PARTIAL);
    doubts.push(...unsure(left));

    // The words before the verb, if it is about words.
    left = left.replace(TITLE, '$1');
    let w = WORDS.exec(left);
    // "l'articolo 5 «Congedi», le parole: «A»": the first quotation is a name, not words to look for.
    if (w && !w.groups!.par && !w.groups!.pos && !w.groups!.da) w = WORDS.exec(left.slice(0, w.index) + left.slice(w.index).replace(new RegExp(`${QRE}(?=,? (?:e )?${THE}${PAR}:? ?${QRE})`), '')) ?? w;
    const g = w?.groups;
    // "al capo IV, «Congedo»": a quotation that only gives a name.
    const name = !!g && !g.par && !g.pos && !g.da;
    let words: Words[] = [], loc = left;
    // "la rubrica: A e' sostituita": the heading as a whole, quoted for the reader's sake.
    const head = !!g && /^rubrica$/i.test(g.par ?? '') && !g.pos && !g.da && quotesIn(g.row!).length === 1;
    if (head) { loc = `${left.slice(0, w!.index)} la rubrica`; } else
    if (w && g && !name) {
      loc = `${left.slice(0, w.index)} ${g.every ?? ''} ${g.rest}`.replace(/\s+/g, ' ');
      const every = !!g.every || EVERY_AFTER.test(loc) || !!cur[0]?.every;
      const to = g.to ? q(quotesIn(g.to)[0]!) : undefined, toEnd = g.fin ? (/periodo/i.test(g.of ?? '') ? 'period' as const : 'unit' as const) : undefined;
      if (g.fin && g.of) loc += ` ${/^(?:del|dello|della|dell') ?(?:periodo|comma|lettera|numero|alinea|articolo)$/i.test(g.of) ? '' : g.of}`;
      let row = quotesIn(g.row!), near: string | undefined;
      // "dopo la parola: A, le parole: B sono soppresse"
      if (/^dopo/i.test(g.pos ?? '') && row.length === 2 && !/^(?:ins|agg|pre|ant)/.test(stem)) near = q(row.shift()!);
      words = row.map((x, i) => ({ old: q(x), pos: near === undefined ? g.pos?.trim().toLowerCase() : undefined, near, every, ...(i === row.length - 1 ? { to, toEnd } : {}) }));
      // "dopo le parole: A, le parole: B sono soppresse"
      const by = new RegExp(`(?:^|[ ,])dopo ${THE}${PAR}:? ?(${QRE}),? ?$`, 'i').exec(left.slice(0, w.index));
      if (by && !words[0]!.pos) { words = words.map(x => ({ ...x, near: q(by[2]!) })); loc = `${left.slice(0, by.index)} ${g.rest}`; }
    }
    loc = loc.replace(NAME, '$1');
    if (new RegExp(QRE).test(loc) || LOOKS_LIKE_EDIT.test(loc.replace(REFERENCE, ''))) doubts.push('parte dell\'istruzione non letta');
    const clean = (x: string) => x.replace(new RegExp(QRE, 'g'), ' ');

    if (/^sost/.test(stem)) {
      const b = BY.exec(right); if (!b) return undefined;
      if (b.groups!.every) for (const w of words) w.every = true;
      const texts = quotesIn(b.groups!.row!).map(q), full = left + v[0] + b[0];
      if (words.length && !words[0]!.pos) {
        if (texts.length > 1 && texts.length !== words.length) doubts.push('piu\' testi nuovi per le stesse parole');
        const where = at(cur, clean(loc));
        many = where.length > 1;
        for (const { c, p } of where) words.forEach((x, i) => put(path, full, c, swap(x, texts.length === 1 ? texts[0]! : texts[i] ?? texts.join(' ')), [...doubts, ...outside(p)]));
        return done(b[0].length, where.map(x => x.c));
      }
      if (words.length) doubts.push('parte dell\'istruzione non letta');
      const where = at(cur, clean(loc)), text = texts.join('\n');
      // A name for the whole act, a chapter or an annex.
      return units(where, 'replace', text, doubts, full, path, b[0].length, loc);
    }

    if (drop) {
      const how = /^abr/.test(stem) ? 'abrogato' as const : 'soppresso' as const;
      const post = new RegExp(`^,? ?(?:altresi',? )?${THE}(?:seguent[ei] )?${PAR}(?: seguent[ei])?:? ?(?<row>${ROW})(?!,? (?:${AUX}|sono) )(?<every>${EVERY})?`, 'i').exec(right)
        ?? new RegExp(`^,? ?(?:altresi',? )?(?:le|la) seguent[ei]:? ?(?<row>${ROW})(?!,? (?:${AUX}|sono) )(?<every>${EVERY})?`, 'i').exec(right);
      if (post || words.length && !words[0]!.pos) {
        if (post) {
          const anchor = words.length && words[0]!.pos === 'dopo' ? words[0]!.old : undefined;
          if (words.length && !anchor) doubts.push('parte dell\'istruzione non letta');
          words = quotesIn(post.groups!.row!).map(x => ({ old: q(x), every: !!post.groups!.every, near: anchor }));
        }
        const used = post ? post[0].length : 0, where = at(cur, clean(loc));
        many = where.length > 1;
        for (const { c, p } of where) for (const x of words) put(path, left + v[0] + right.slice(0, used), c, swap(x, ''), [...doubts, ...outside(p)]);
        return done(used, where.map(x => x.c));
      }
      if (!v.groups!.aux) return undefined;
      const stop = /[;:\u27e6]|\.(?=\s+["(]?[A-ZÈ]|\s*$)/.exec(near)?.index ?? near.length;
      const after = AFTER_VERB.test(near) || /^,? (?:dal|a decorrere)[^;\u27e6]{0,90}?,? (?:il|lo|la|i|gli|le|l') ?/i.test(near) && !/\bgia' /.test(near.slice(0, 20)) ? near.slice(0, stop).replace(/,? (?:e|ed|nonche')\s*$/, '') : '';
      if (!after && /^[^.;]*:\s*$/.test(near) && hasKids) return undefined;
      if (ONLY_IF.test(after || near.slice(0, stop))) doubts.push(PARTIAL);
      const tail = near.slice(0, stop), since = readDate(/^,? ?(?:a decorrere |a partire |con effetto |con decorrenza )?dal(?:l')? ?[^,;]{0,25}/i.exec(tail)?.[0] ?? '');
      if (!since) doubts.push(...unsure(tail));
      if (since) cur = cur.map(c => ({ ...c, effective: since }));
      const next = repealed(left, after, cur, path, how, false, v[0], doubts);
      if (!next && how === 'abrogato' && !REFERENCE_ONLY.test(left) && cites.all(after || left).some(a => a.urn && !a.back)) {
        const text = after || left;
        for (const { c } of at(cur, clean(text)).slice(0, 5)) put(path, `${left}${v[0]}${after}`, c, undefined, [...doubts, 'abrogazione non compresa']);
        return done(after.length, cur);
      }
      return next && done(after.length, next);
    }

    // inserito, aggiunto, premesso
    const n = NEW.exec(right); if (!n) return undefined;
    const ng = n.groups!, texts = quotesIn(ng.row!).map(q);
    // "sono aggiunti i seguenti: «1-bis. ...». «1-ter. ...»": each new unit in its own quotation, whatever stands between.
    let used = n[0].length;
    if (/seguenti/i.test(n[0]) && texts.length && labelOf(texts[0]!)) for (;;) {
      const m = new RegExp(`^[\\s;,.]*(?:e |ed )?${QRE}`).exec(right.slice(used)), t = m && q(m[1]!), l = t ? labelOf(t) : undefined;
      if (!l?.rest || l.kind !== labelOf(texts[0]!)!.kind) break;
      texts.push(t!); used += m![0].length;
    }
    const full = left + v[0] + right.slice(0, used);
    if (!v.groups!.aux && !ng.f1 && !/seguent/i.test(n[0]) && !words.length) return undefined;
    const end = /fin|ultimo|calce/i.test(`${ng.f1 ?? ''}${ng.f2 ?? ''}${ng.f3 ?? ''}${/fin|ultimo/i.exec(v[0]) ?? ''}`) || /(?:in|alla) fine,?\s*$/i.test(loc) || /(?:^|[ ,])(?:in|alla) fine[, ]/i.test(loc);
    const start = /inizio/i.test(`${ng.f1 ?? ''}${v[0]}${loc}`) || /^(?:prem|ante)/.test(stem);
    let said = kindOf(ng.kw);
    const text = texts.join('\n'), own = unitOf(text);
    if (words.length) {
      const x = words[words.length - 1]!, where = at(cur, clean(loc));
      if (!x.pos && !start) doubts.push('parte dell\'istruzione non letta');
      if (texts.length > 1) doubts.push('piu\' testi nuovi per le stesse parole');
      const between = /^(?:tra|fra)/.test(x.pos ?? '') && words.length === 2;
      if (/^(?:tra|fra)/.test(x.pos ?? '') && !between || words.length > 1 && !between && !x.every && words.length !== texts.length) doubts.push('piu\' punti di inserimento');
      const asPeriod = said === 'period';
      for (const { c, p } of where) for (const y of between ? [x] : words) put(path, full, c, between
        ? { t: 'replaceWords', old: `${words[0]!.old} ${x.old}`, text: `${words[0]!.old} ${text} ${x.old}`, every: false }
        : { t: 'insertWords', where: /^prima/.test(y.pos ?? '') || start && !y.pos ? 'before' : 'after', anchor: y.old, text, every: y.every }, [...doubts, ...outside(p), ...(asPeriod && !/[.]$/.test(y.old) ? ['periodo inserito dopo parole'] : [])]);
      return done(used, where.map(z => z.c));
    }
    const where = at(cur, clean(loc)), anchored = where.some(x => x.p.anchor);
    if (own && own !== 'block' && (!said || said === 'words' && !/parol/i.test(ng.kw ?? '') || said === 'number' || said === 'letter')) said = own;
    if (own === 'block' || said === 'block') said = 'block';
    if (said === 'article' || said === 'block' || (!said || said === 'comma' && !ng.kw) && where.some(x => x.p.anchor?.step.kind === 'article'))
      return units(where, 'insert', text, doubts, full, path, used, loc);
    const res: Ctx[] = [];
    for (let { c, p } of where) {
      const d = [...doubts, ...outside(p)], a = p.anchor;
      res.push(c);
      if (a) {
        const kind = a.step.kind;
        if (said && said !== kind && !(rank(kind) >= 3 && rank(said as UnitKind) === rank(kind))) d.push('il testo nuovo non e\' dello stesso tipo dell\'unita\' che lo precede');
        put(path, full, c, { t: 'insertUnit', kind, anchor: a.step, where: start ? 'before' : a.where, text }, d);
        continue;
      }
      const deep = c.path[c.path.length - 1];
      // "al primo comma e' premesso il seguente: «...»": a comma before that comma.
      if (!said && deep?.kind === 'comma' && /^(?:prem|ante)/.test(stem) && /[.]$/.test(text)) said = 'comma';
      if (!said) {
        if (anchored || !deep && !own) d.push('tipo di testo da inserire non indicato');
        said = 'words';
      }
      if (said === 'words' || said === 'period' || said === 'alinea' || said === 'rubric') {
        if (!end && !start && !stem.startsWith('agg')) d.push('punto di inserimento non indicato');
        let inP = said === 'period' && deep?.kind === 'period';
        // "al terzo periodo, ... ed e' aggiunto, in fine, il seguente periodo": at the end of the comma, not after the third.
        if (inP && end && !start) { c = { ...c, path: c.path.slice(0, -1) }; inP = false; }
        put(path, full, inP ? { ...c, path: c.path.slice(0, -1) } : c, inP ? { t: 'insertUnit', kind: 'period', anchor: deep, where: start ? 'before' : 'after', text }
          : { t: start ? 'prepend' : 'append', what: said === 'period' ? 'period' : 'words', text }, d);
        continue;
      }
      const kind = said as UnitKind;
      // "al comma 2 e' premesso il seguente: 01. ...": the place named is itself the anchor.
      if (deep && rank(deep.kind) === rank(kind)) { put(path, full, { ...c, path: c.path.slice(0, -1) }, { t: 'insertUnit', kind, anchor: deep, where: start ? 'before' : 'after', text }, d); continue; }
      const host = { ...c, path: c.path.filter(x => rank(x.kind) < rank(kind)) };
      if (host.path.length < c.path.length) d.push('punto di inserimento non indicato');
      const l = labelOf(text), base = !end && !start && l ? /^(.+)-bis$/.exec(l.num)?.[1] : undefined;
      put(path, full, host, base ? { t: 'insertUnit', kind, anchor: { kind, num: base }, where: 'after', text } : { t: 'insertUnit', kind, where: start ? 'start' : 'end', text }, d);
    }
    return done(used, res);
  }

  function swap(x: Words, text: string): Op {
    // "A" printed right before "B": both are found together, so B is the right one.
    if (x.near !== undefined && x.to === undefined && !x.toEnd) return { t: 'replaceWords', old: `${x.near}${/^[,;:.)]/.test(x.old) ? '' : ' '}${x.old}`, text: `${x.near} ${text}`.trim(), every: false };
    return { t: 'replaceWords', old: x.old, ...(x.to !== undefined ? { to: x.to } : {}), ...(x.toEnd ? { toEnd: x.toEnd } : {}), text, every: x.every };
  }
  /** Annexes, tables and the like stand outside the tree of articles. */
  function outside(p: Place): string[] { return [...(p.other ? [`parte dell'atto non gestita: ${p.other}`] : []), ...(p.vague ? ['elenco di unita\' ambiguo'] : [])]; }

  /** Whole units replaced or added: articles one by one, the rest under their parent. */
  function units(where: { c: Ctx; p: Place }[], how: 'replace' | 'insert', raw: string, doubts: string[], full: string, path: string, used: number, loc: string): { used: number; next: Ctx[] } | undefined {
    const next: Ctx[] = [], text = withHeads(raw, how === 'insert' && !BLOCK.test(raw)), ids = articleIds(text), acts = [...new Set(where.map(x => x.c.target?.urn))];
    const deep = (x: { c: Ctx; p: Place }): Step | undefined => x.p.path[x.p.path.length - 1] ?? (x.p.article !== undefined ? { kind: 'article', num: x.p.article } : undefined);
    const block = where.find(x => x.p.other && !x.p.path.length && x.p.article === undefined);
    if (how === 'insert' || block || where.every(x => deep(x)?.kind === 'article')) {
      const c0 = { ...where[0]!.c, path: [] }, named = how === 'replace' ? where.map(x => x.p.article).filter(x => x !== undefined) : [];
      const isBlock = !!block && /^(?:cap|tit|sez|part|libr)/i.test(block.p.other!) || BLOCK.test(raw);
      if (!ids.length) {
        if (how === 'replace' && !named.length && !block) return undefined;
        // "l'articolo 7 e' sostituito dal seguente: «1. ...»": the heading stands.
        if (how === 'replace' && named.length === 1 && where.length === 1 && !block && /^1\.\s/.test(text)) {
          put(path, full, c0, { t: 'replaceUnit', units: [{ kind: 'article', num: named[0]! }], text: `Art. ${named[0]}. ${text}`, untitled: true }, [...doubts, 'il testo nuovo non riporta la rubrica'], named[0]);
          return { used, next: [{ ...c0, article: named[0] }] };
        }
        // "all'articolo 18 e' premessa la seguente partizione: «Capo III. ...»": no article changes, those after it move.
        if (how === 'insert' && !block && BLOCK.test(raw)) { put(path, full, { ...c0, article: undefined }, undefined, [...doubts, 'nuova partizione: gli articoli che seguono vi rientrano']); return { used, next: where.map(x => x.c) }; }
        for (const x of where) put(path, full, { ...x.c, path: [] }, undefined, [...doubts, ...(block ? outside(block.p) : ['articoli nuovi non leggibili'])], how === 'insert' ? undefined : x.c.article);
        return { used, next: where.map(x => x.c) };
      }
      const d = [...doubts, ...(acts.length > 1 ? ['piu\' atti nella stessa istruzione'] : []), ...(block && !isBlock ? outside(block.p) : [])];
      const free = how === 'replace' && named.length === ids.length && named.length === 1;
      for (const id of ids) {
        const old = named.includes(id);
        if (free && !old) d.push('il testo nuovo ha un numero di articolo diverso');
        put(path, full, c0, how === 'replace' ? { t: 'replaceUnit', units: [{ kind: 'article', num: id }], text } : { t: 'insertUnit', kind: 'article', where: 'after', text }, d, id);
        next.push({ ...c0, article: id });
      }
      // Articles that lose their text, by name or because their whole chapter is replaced.
      for (const id of named) if (!ids.includes(id)) put(path, full, c0, undefined, [...d, 'articolo sostituito senza un testo nuovo'], id);
      if (how === 'replace' && (isBlock || where.some(x => x.p.run))) put(path, full, c0, undefined, [...d, 'altri articoli dello stesso gruppo possono perdere il loro testo'], undefined);
      return { used, next };
    }
    const groups = new Map<string, { c: Ctx; units: Step[]; run?: boolean; d: string[] }>();
    for (const x of where) {
      const u = x.c.path[x.c.path.length - 1];
      if (!u || !x.p.path.length) return undefined;
      const c = { ...x.c, path: x.c.path.slice(0, -1) }, k = JSON.stringify([c.target, c.article, c.path, u.kind]);
      const g = groups.get(k) ?? { c, units: [], d: outside(x.p) };
      if (x.p.run) g.run = true;
      g.units.push(u); groups.set(k, g); next.push(c);
    }
    if (groups.size > 1 && new Set([...groups.values()].map(g => g.units.map(u => u.kind + u.num).join())).size > 1) doubts.push('un solo testo per piu\' unita\'');
    if (/capovers/i.test(loc)) doubts.push('capoverso: numero del comma da controllare');
    for (const g of groups.values()) put(path, full, g.c, { t: 'replaceUnit', units: g.units, ...(g.run ? { run: true } : {}), text: raw }, [...doubts, ...g.d]);
    return { used, next };
  }

  /**
   * "la legge X, ad eccezione dell'articolo 5, commi 1 e 2" or "limitatamente all'articolo 10": what is spared, or all that is repealed.
   * Undefined when the act is named without either, 'unread' when it cannot be told.
   */
  function spared(t: string, act: ActRef): { only: boolean; at: Place[] } | 'unread' | undefined {
    const m = SPARES.exec(t); if (!m) return ONLY_IF.test(t) ? 'unread' : undefined;
    const rest = t.slice(m.index + m[0].length).replace(/^\s*(?:di |per )?(?:quanto (?:previsto|disposto) |(?:l[ae]|dell[ae]) (?:disposizion[ei]|previsioni|norm[ae]) )?(?:di cui |previst[ae] |contenut[ae] )?/i, ' ')
      .replace(/(?<![\p{L}])(?:dell'|dall'|nell'|all')(?=articolo)/giu, "l'").replace(/(?<![\p{L}])(?:degli|dagli|negli|agli) (?=articoli)/giu, 'gli ').replace(/;.*$/s, '');
    const ps = places(rest, cites);
    const bad = !/^\s*(?:l'articolo|gli articoli)/i.test(rest) || !ps.length || ps.some(p => p.article === undefined || p.anchor || p.other || p.vague || p.act && p.act.urn !== act.urn) || LOOKS_LIKE_EDIT.test(rest) || ONLY_IF.test(rest);
    return bad ? 'unread' : { only: /limitat/i.test(m[0]), at: ps };
  }

  /** Units, articles or whole acts repealed. `after`: what is named after the verb. */
  function repealed(left: string, after: string, cur: Ctx[], path: string, how: 'abrogato' | 'soppresso', listed: boolean, verb = '', doubts: string[] = []): Ctx[] | undefined {
    // "il decreto ..., recante attuazione della direttiva ...": the title of an act names no place.
    const first = listed ? cites.all(left)[0] : undefined;
    const bare = first && /^\s*(?:il|la|lo|l'|i|gli|le)? ?$/i.test(left.slice(0, first.at)) ? left.replace(/,? (?:recante|concernente|relativ[oa] a|in materia di)(?![\p{L}]).*$/isu, (x, i: number) => i >= first.end ? '' : x) : left;
    const text = after ? `${left} | ${after.trim()}` : bare, full = `${left}${verb}${after}`;
    const gone = new Set<string>();
    /** A whole act, or what the text says of it. */
    const away = (target: ActRef, effective: string | undefined, alone: boolean) => {
      const said = alone ? spared(after || left, target) : undefined, ds = said && said !== 'unread' ? doubts.filter(d => d !== PARTIAL) : doubts;
      if (!said || said === 'unread') put(path, full, { target, path: [], effective }, { t: 'repealAct' }, ds);
      else if (!said.only) put(path, full, { target, path: [], effective }, { t: 'repealAct', keep: said.at.map(p => ({ article: p.article!, path: p.path })) }, ds);
      else for (const p of said.at) put(path, full, { target, article: p.article, path: p.path.slice(0, -1), effective }, { t: 'repealUnit', units: [p.path[p.path.length - 1] ?? { kind: 'article', num: p.article! }], how }, ds);
    };
    const where = at(cur, text), told = where.filter(x => after || listed || x.p.the || x.p.path.length || x.p.article !== undefined || x.p.act);
    if (listed && ONLY_IF.test(left)) doubts = [...doubts, PARTIAL];
    // Prose such as "i termini sono soppressi", or an act that cannot be found.
    const sure = told.filter(x => x.p.the || x.p.whole || x.p.held || listed);
    const pick = sure.length ? sure : told.filter(x => x.p.path.length || x.p.article !== undefined);
    if (!pick.length && told.some(x => x.p.act) || listed && !where.some(x => x.p.path.length || x.p.article !== undefined)) {
      const acts = cites.all((after || left).split(/ (?:di cui|come|recante|convertit[oa]|fatt[oa] salv|ad eccezione|salvo|tranne)(?![\p{L}])/iu)[0]!).filter(a => a.urn && !a.back);
      if (!acts.length || where.some(x => x.p.other)) { if (listed) put(path, full, { ...cur[0]!, target: undefined, article: undefined, path: [] }, undefined, [...doubts, ...where.flatMap(x => outside(x.p))]); return listed ? cur : undefined; }
      const effective = clauseDate(text) ?? cur[0]!.effective;
      for (const a of acts) away(refOf(a), effective, acts.length === 1);
      return cur;
    }
    if (!pick.length) return undefined;
    const groups = new Map<string, { c: Ctx; units: Step[]; run?: boolean; d: string[] }>(), next: Ctx[] = [];
    for (const { c, p } of pick) {
      const own = p.path[p.path.length - 1], u = own ?? (p.article !== undefined ? { kind: 'article' as const, num: p.article } : undefined);
      if (!u) {
        if (p.act?.urn && !gone.has(p.act.urn)) { gone.add(p.act.urn); away(p.act, c.effective, new Set(pick.map(x => x.p.act?.urn)).size === 1); }
        continue;
      }
      const host = own ? { ...c, path: c.path.slice(0, -1) } : c;
      const k = JSON.stringify([host.target, u.kind === 'article' ? u.num : host.article, host.path, u.kind]);
      const g = groups.get(k) ?? { c: host, units: [], d: [...outside(p), ...(p.run && u.kind === 'article' ? ['intervallo: unita\' intermedie da controllare'] : []), ...(p.the || listed ? [] : ['parte dell\'istruzione non letta'])] };
      if (!g.units.some(x => x.num === u.num)) g.units.push(u);
      if (p.run) g.run = true;
      groups.set(k, g); next.push(host);
    }
    for (const g of groups.values()) put(path, full, g.c, { t: 'repealUnit', units: g.units, ...(g.run && g.units[0]!.kind !== 'article' ? { run: true } : {}), how }, [...doubts, ...g.d], g.units[0]!.kind === 'article' ? g.units[0]!.num : g.c.article);
    return next.length ? next : cur;
  }

  const flat = unglue(m.text.split('\n'));
  for (const n of buildTree(flat.lines, flat.nested)) visit(n, { path: [] }, '');
}
/** Participles that describe a text, and order nothing: "come sostituito dall'articolo 3". */
const REFERENCE = /(?:come |gia' |da ultimo |(?<!(?:e'|è|sono) ))(?:sostituit|modificat|inserit|introdott|aggiunt|abrogat|soppress|premess|eliminat)[aeio](?: e [\p{L}]+)?/giu;
/** Quoted titles: "recante «Testo unico ...»", "di seguito «Codice»". */
const TITLE = new RegExp(`((?:recante|concernente|intitolat[oa]|denominat[oa]|rubricat[oa]|di seguito)(?: (?:il|lo|la|l'|i|gli|le))?:?) ?${QRE.replace('(\\d+)', '\\d+')}`, 'giu');
const REFERENCE_ONLY = /(?:se|qualora|ove|quando|finche') [^,;]*$/i;
const NAME = new RegExp(`((?:capo|titolo|sezione|parte|libro|allegato|tabella) \\S+?),? (?:recante |denominat[oa] |rubricat[oa] )?${QRE.replace('(\\d+)', '\\d+')}`, 'gi');
const EVERY_AFTER = /(?:ovunque|dovunque|ogni volta)/i;
