import { LATIN, TRIPLE, node, type Node } from './model.ts';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const COMMA = new RegExp(`^(\\d+(?:[ -]?(?:${LATIN}))?(?:\\.\\d+)*)\\s*\\.\\s*(?=\\D|$)`, 'i');
const LETTER = new RegExp(`^((?:[a-z]{1,2}|${TRIPLE})(?:[ -]?(?:${LATIN}))?(?:\\.\\d+)*)\\)\\s*`, 'i');
const NUMBER = new RegExp(`^(\\d+(?:[ -]?(?:${LATIN}))?)\\)\\s*`, 'i');
const SUB = /^(\d+(?:\.\d+)+(?:-\w+)?)\)\s*/;
const RANK = { rubric: 0, comma: 1, letter: 2, number: 3, sub: 4 } as const;

export const normNum = (s: string) => s.toLowerCase().replace(/\s+/g, '-');

export function labelOf(line: string): { kind: 'comma' | 'letter' | 'number' | 'sub'; num: string; label: string; rest: string } | undefined {
  for (const [kind, re] of [['sub', SUB], ['number', NUMBER], ['letter', LETTER], ['comma', COMMA]] as const) {
    const m = re.exec(line);
    if (m) return { kind, num: normNum(m[1]!), label: m[0].trim(), rest: line.slice(m[0].length) };
  }
  return undefined;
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
