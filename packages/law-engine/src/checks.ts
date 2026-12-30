import type { Edit } from './directives.ts';
import type { Article, Node } from './model.ts';
import { mask, QRE } from './quotes.ts';
import { buildTree, unitLines } from './structure.ts';

/**
 * Second opinions on an edit that was read and applied. None of them changes
 * the text: each looks at something the reader did not use, and a disagreement
 * sends the edit to a person.
 */

const WORD: Record<string, string> = { comma: 'comm[ai]|capovers[oi]', letter: 'letter[ae]', number: 'numer[oi]|punt[oi]', sub: 'numer[oi]|punt[oi]', period: 'period[oi]', article: 'articol[oi]', alinea: 'alinea', rubric: 'rubrica' };
const ORDS = "(?:prim|second|terz|quart|quint|sest|settim|ottav|non|decim|ultim|penultim)[oaie]|due|tre|quattro|e|il|la|l'";

/** Units printed at the top level of new text. */
const printed = (text: string, kind: string) => buildTree(unitLines(text)).filter(n => n.label && (n.kind === kind || kind === 'number' && n.kind === 'sub')).length;

/** Does the wording of the instruction agree with what was read from it? */
export function clauseDoubts(e: Edit): string[] {
  const op = e.op, out: string[] = [];
  if (!op) return out;
  const { text: t } = mask(e.clause), quote = new RegExp(QRE);
  const word = op.t === 'replaceWords' || op.t === 'insertWords' || op.t === 'append' || op.t === 'prepend';
  if (!word && op.t !== 'repealAct' && new RegExp(`\\b(?:parol[ae]|cifr[ae]|espression[ei]):? ?(?:da:? ?)?${QRE}`, 'i').test(t)) out.push('l\'istruzione parla di parole, la modifica letta riguarda un\'intera unita\'');
  if (op.t === 'repealUnit' || op.t === 'replaceUnit') {
    const verb = op.t === 'repealUnit' ? /(sono|e'|è) (?:abrogat|soppress)([aeio])/i.exec(t) : /(sono|e'|è) sostituit([aeio])/i.exec(t);
    const kind = op.units[0]!.kind, head = verb ? t.slice(0, verb.index) : '';
    const last = [...head.matchAll(new RegExp(`(?:\\b(al|allo|alla|all'|ai|agli|alle|del|dello|della|dell'|dei|degli|delle|nel|nella|nell'|dal|dalla|dall') ?)?(?:(?:${ORDS}) ?)*(?:${WORD[kind]})\\b`, 'gi'))].pop();
    if (last?.[1]) out.push('il soggetto dell\'istruzione potrebbe essere un\'altra unita\'');
    if (verb && last && kind !== 'article' && (verb[1]!.toLowerCase() === 'sono') !== op.units.length > 1) out.push('il numero di unita\' lette non concorda con il verbo');
    if (op.t === 'replaceUnit' && op.units.length === 1 && kind !== 'article') {
      const first = buildTree(op.text.split('\n'))[0];
      if (first?.label && first.num !== op.units[0]!.num && op.units[0]!.num[0] !== '#') out.push('il testo nuovo porta un\'altra etichetta');
    }
  }
  if (op.t === 'insertUnit' || op.t === 'replaceUnit') {
    const kind = op.t === 'insertUnit' ? op.kind : op.units[0]!.kind, n = printed(op.text, kind);
    const says = new RegExp(`\\b(seguent[ei])(?: (?:${WORD[kind]}))?:? ?${QRE}`, 'i').exec(t)?.[1];
    if (says && n && kind !== 'article' && /i$/.test(says) !== n > 1) out.push(`l'istruzione annuncia ${/i$/.test(says) ? 'piu\' unita\'' : 'una sola unita\''}, il testo nuovo ne contiene ${n}`);
  }
  if (!quote.test(t) && (word || op.t === 'insertUnit' || op.t === 'replaceUnit')) out.push('testo nuovo senza virgolette');
  const text = 'text' in op ? op.text : '';
  if ((text.match(/«/g)?.length ?? 0) !== (text.match(/»/g)?.length ?? 0) || (text.match(/"/g)?.length ?? 0) % 2) out.push('virgolette interne al testo nuovo non bilanciate');
  return out;
}

const LAT = ['', 'bis', 'ter', 'quater', 'quinquies', 'sexies', 'septies', 'octies', 'novies', 'decies', 'undecies', 'duodecies', 'terdecies', 'quaterdecies', 'quinquiesdecies', 'sexiesdecies', 'septiesdecies', 'octiesdecies', 'noviesdecies', 'vicies'];
/** Sort key of a label: "2-bis.1" after "2-bis", before "2-ter". Undefined when it follows no known pattern. */
function key(n: Node): number[] | undefined {
  const m = /^(?:(\d+)|([a-z]{1,2}))(?:-([a-z]+))?((?:\.\d+)*)$/.exec(n.num);
  if (!m) return undefined;
  const l = m[3] ? LAT.indexOf(m[3] === 'nonies' ? 'novies' : m[3]) : 0;
  if (l < 0) return undefined;
  const c = m[2], base = m[1] ? (m[1][0] === '0' ? +m[1] / 100 : +m[1]) : c!.length === 1 ? c!.charCodeAt(0) - 96 : c![0] === c![1] ? c!.charCodeAt(0) - 70 : 60;
  return [base, l, ...m[4]!.split('.').filter(Boolean).map(Number)];
}
const less = (a: number[], b: number[]) => { for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d < 0; } return false; };

/** Labels that repeat, or go backwards, among brothers. */
function disorder(a: Article): Set<string> {
  const out = new Set<string>();
  const walk = (ns: Node[], where: string) => {
    const seen = new Set<string>(); let prev: number[] | undefined;
    for (const n of ns) {
      if (n.num) {
        const id = `${n.kind} ${n.num}`, k = key(n);
        if (seen.has(id)) out.add(`${where}${id} due volte`); else if (k && prev && less(k, prev)) out.add(`${where}${id} fuori ordine`);
        seen.add(id); if (k) prev = k;
      }
      walk(n.kids, `${where}${n.num}/`);
    }
  };
  walk(a.nodes, '');
  return out;
}

/** Marks printed twice, ".." or ",,": the site mends them, or adds words lost between them, when it prints the next version. */
const TWICE = /(?<!\.)(?<!\p{L}\.\p{L}{1,3})\.\.(?!\.)|,\s?,|;\s?;|;\.(?!\S)/gu;
function twice(ns: Node[]): string[] {
  return ns.flatMap(n => [
    // The label's own stop printed again: "14.. Ferma restando".
    ...n.num && /^\.\s/.test(n.text) ? [`${n.num}..`] : [],
    ...[n.text, n.tail ?? ''].flatMap(t => [...t.matchAll(TWICE)].map(m => t.slice(Math.max(0, m.index - 40), m.index + m[0].length).trim())),
    ...twice(n.kids)]);
}

/** Is the numbering that comes out still in order where it was before, and the text without marks printed twice? */
export function resultDoubts(before: Article | undefined, after: Article | undefined): string[] {
  if (!before || !after) return [];
  const out: string[] = [], was = disorder(before);
  for (const d of disorder(after)) if (!was.has(d)) out.push(`numerazione dopo la modifica: ${d}`);
  // "A,, B" made by new words that end with a comma is printed so by the site too (28 times in 30); two full stops are not (15 in 28).
  const old = new Set(twice(before.nodes)), odd = twice(after.nodes).find(x => old.has(x) || x.endsWith('.')); if (odd) out.push(`punteggiatura doppia nel testo: «${odd}»`);
  return out;
}
