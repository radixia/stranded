import { LATIN, LETTERS, TRIPLE, node, type Node } from './model.ts';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/** Stands for the point missing after the number of a comma: it marks the label and is never printed. */
export const UNPOINTED = '\u2060';
const COMMA = new RegExp(`^(\\d+(?:[ .-]?(?:${LATIN}))?(?:\\.\\d+)*)\\s*[.${UNPOINTED}]\\s*(?=\\D|$)`, 'i');
const LETTER = new RegExp(`^((?:0?[a-z]{1,2}|${TRIPLE})(?:[ -]?(?:${LATIN}))?(?:\\.\\d+)*)\\)\\s*`, 'i');
const NUMBER = new RegExp(`^(\\d+(?:[ -]?(?:${LATIN}))?)\\)\\s*`, 'i');
const SUB = /^(\d+(?:\.\d+)+(?:-\w+)?)\)\s*/;
const ROMAN = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x', 'xi', 'xii'];
const RANK = { rubric: 0, comma: 1, letter: 2, number: 3, sub: 4 } as const;

/** One spelling for each suffix: drafters, editors and links write "nonies" and "novies", "quindecies" and "quinquiesdecies", "38-bis2" and "38-bis.2". */
const SPELT: [RegExp, string][] = [[/-nonies/, '-novies'], [/-qui(?:nqu?e?s?|n)decies/, '-quinquiesdecies'], [/-sexdecies/, '-sexiesdecies'], [/-septdecies/, '-septiesdecies'],
  [/-octodecies/, '-octiesdecies'], [/-novodecies/, '-noviesdecies'], [/-duodevicies/, '-octiesdecies'], [/-undevicies/, '-noviesdecies'], [/-(sex|sept|oct|nov)-decies/, '-$1iesdecies'], [/(?<=-(?:quinqu|sex|sept|oct|nov)ies)-(?=decies|vicies)/, ''], [/(?<=-[a-z]{2,}[srl])(?=\d)/, '.']];
export const normNum = (s: string) => { let n = s.toLowerCase().replace(/[\s-]+/g, '-').replace(/-viciessemel/, '-vicies-semel'); if (/-[a-z]{3}/.test(n)) for (const [a, b] of SPELT) n = n.replace(a, b); return n; };

export function labelOf(line: string): { kind: 'comma' | 'letter' | 'number' | 'sub'; num: string; label: string; rest: string } | undefined {
  for (const [kind, re] of [['sub', SUB], ['number', NUMBER], ['letter', LETTER], ['comma', COMMA]] as const) {
    const m = re.exec(line);
    if (m) return { kind, num: normNum(m[1]!), label: m[0].replace(UNPOINTED, '').trim(), rest: line.slice(m[0].length) };
  }
  return undefined;
}

/** The full stop of an abbreviation, which ends nothing. */
export const ABBR = /(?:\b(?:n|nn|art|artt|lett|co|c|p|pag|cfr|ss|s|d|l|lgs|r|cod|proc|civ|pen|num|cpv|S\.p|a|Sig|dott|prof|ecc|es|all|cit|sez|reg|G|U)|\b[A-Z])\.$/;
const UNIT_START = new RegExp(`(?<=[;:.])\\s+(?=(?:\\d+(?:-\\w+)?(?:\\.\\d+)*[.)]|0?(?:${LETTERS})(?:-\\w+)?(?:\\.\\d+)?\\))\\s)`, 'g');
/** Break quoted text into units: at line ends, and where a label follows a stop on the same line. */
export function unitLines(text: string): string[] {
  return text.split('\n').flatMap(l => {
    const out: string[] = [];
    let from = 0;
    for (const m of l.matchAll(UNIT_START)) {
      // "della legge n. 104. La stessa": a number after an abbreviation is not a label.
      if (ABBR.test(l.slice(from, m.index)) && !/\)\.$/.test(l.slice(from, m.index))) continue;
      out.push(l.slice(from, m.index)); from = m.index + m[0].length;
    }
    out.push(l.slice(from));
    return out;
  });
}

/**
 * Build the article tree from its lines. A line that opens with a label starts
 * a node; a line without one is an unnumbered comma, or closing text when it
 * follows a list. Works the same on Gazzetta text and on Normattiva text.
 */
/** `nested`: lines whose letter stands below a number ("2) al comma 1: a) ..."). */
export function buildTree(lines: string[], nested?: Set<number>): Node[] {
  const top: Node[] = [];
  let stack: Node[] = [];
  let sawNumbered = false;
  for (const [i, raw] of lines.entries()) {
    const line = squash(raw);
    if (!line) continue;
    let l = labelOf(line);
    if (l && nested?.has(i)) l = { ...l, kind: 'sub' };
    // "3) ...; 4. ...": in a text without numbered paragraphs, a full stop printed for a bracket.
    const open = stack[stack.length - 1];
    if (l?.kind === 'comma' && !sawNumbered && open?.kind === 'number' && +l.num === +open.num + 1) l = { ...l, kind: 'number' };
    // "l) ...: i) ...; ii) ...": Roman numerals below a letter, and "1) ..." below one of them.
    if (l?.kind === 'letter' && ROMAN.includes(l.num)) {
      const over = [...stack].reverse().find(n => ROMAN.includes(n.num) && n.kind !== 'letter');
      const below = open?.kind === 'letter' && !/^h(?:-|$)/.test(open.num) ? 'number' : open?.kind === 'number' ? 'sub' : undefined;
      if (l.num === 'i' ? below && /:$/.test(open!.text) : over && ROMAN.indexOf(over.num) === ROMAN.indexOf(l.num) - 1) l = { ...l, kind: l.num === 'i' ? below! : over!.kind as 'number' | 'sub' };
    } else if (l?.kind === 'number' && stack.some(n => n.kind === 'number' && ROMAN.includes(n.num))
      && (open?.kind === 'sub' ? +open.num === +l.num - 1 : l.num === '1' && /:$/.test(open?.text ?? ''))) l = { ...l, kind: 'sub' };
    if (l) {
      if (l.kind === 'comma') sawNumbered = true;
      const n = node(l.kind, l.num, l.label, l.rest);
      while (stack.length && RANK[stack[stack.length - 1]!.kind] >= RANK[l.kind]) stack.pop();
      const parent = stack[stack.length - 1];
      (parent ? parent.kids : top).push(n);
      stack.push(n);
      continue;
    }
    const last = stack[0], deep = stack[stack.length - 1];
    // "e' inserito il seguente:" with the quoted text on its own line.
    if (deep && (/^\u27e6/.test(line) || /\u27e7?:$/.test(deep.text) && !deep.kids.length && stack.length > 1)) {
      deep.text = squash(`${deep.text} ${line}`); continue;
    }
    if (!top.length && /^\(.*\)\.?$/.test(line)) { top.push(node('rubric', '', '', line)); continue; }
    // A repealed comma without its number is still a comma, not the end of the list above it.
    if (last && (last.kids.length || last.text) && /^[(\s[]*COMMA (?:ABROGAT|SOPPRESS)O/.test(line)) { const n = node('comma', '', '', line); top.push(n); stack = [n]; continue; }
    if (last && last.kids.length && (sawNumbered || /^[a-z]/.test(line))) {
      last.tail = squash(`${last.tail} ${line}`);
    } else if (last && sawNumbered) {
      last.text = squash(`${last.text} ${line}`);
    } else {
      const n = node('comma', '', '', line);
      top.push(n); stack = [n];
    }
  }
  return top;
}
