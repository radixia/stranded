import { asPrinted } from './akn.ts';
import type { Edit } from './directives.ts';
import { clone, type Article, type Node } from './model.ts';
import { closed } from './quotes.ts';

/**
 * The text "as Normattiva shows it" on the day an act changes it.
 *
 * The engine's own text is clean law: every unit has its full stop, every
 * heading its brackets. Normattiva copies what the act quotes, mark by mark, and
 * sets it right only in its next version of the article. The rules, with the
 * evidence for each, are in the README. None of them changes a word.
 */
const bare = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '');
const line = (n: Node) => `${n.label} ${n.text}`;

/** Each line of an article: a unit's own text, or what closes its list. */
function rows(ns: Node[]): { s: string; label: string; plain?: boolean; cut: () => void }[] {
  const out: ReturnType<typeof rows> = [];
  const walk = (n: Node) => {
    out.push({ s: line(n), label: n.label, plain: n.kind === 'comma' && !n.label, cut: () => { n.text = n.text.slice(0, -1); } });
    n.kids.forEach(walk);
    if (n.tail) out.push({ s: n.tail, label: '', cut: () => { n.tail = n.tail.slice(0, -1); } });
  };
  ns.forEach(walk);
  return out;
}
/**
 * The mark the engine gave to the end of a quotation that had none goes again.
 * Not in codes whose paragraphs have no number (`para`): there Normattiva writes the stop itself.
 * Nor when `old`, the text of the day before, already had a unit with that end: then only words inside it are new.
 */
function reopen(ns: Node[], text: string, para: boolean, old?: Article) {
  const end = bare(text);
  let best: ReturnType<typeof rows>[0] | undefined;
  for (const r of rows(ns)) if (/[.;]$/.test(r.s) && bare(r.s) && end.endsWith(bare(r.s)) && bare(r.s).length >= bare(best?.s ?? '').length) best = r;
  if (best && !(para && best.plain) && !(old && rows(old.nodes).some(r => r.label === best!.label && bare(r.s).slice(-15) === bare(best!.s).slice(-15)))) best.cut();
}

/** What an old heading is shown with: a bracket or a full stop that the reader levels, kept while nobody rewrites the heading. */
function oldHead(before: Article, h: Node): void {
  const p = asPrinted.get(before)?.(), was = before.nodes[0], seen = p?.article.nodes[0];
  // Its marks go with this version, and the stop with them.
  if (!p || p.newHead || was?.kind !== 'rubric' || seen?.kind !== 'rubric' || was.text === seen.text) return;
  if (was.text.startsWith('(') && !seen.text.startsWith('(') && h.text.startsWith('(')) h.text = h.text.slice(1);
  if (seen.text.endsWith('.') && !was.text.endsWith('.') && !h.text.endsWith('.')) h.text += '.';
}

/** An edit and whether it was made. `again`: a decree-law had made it in other words, and its conversion corrects it. */
export interface Quoted { edit: Pick<Edit, 'op'>; ok: boolean; again?: boolean }
/** `edits`: those that this version of the article brings, with the text each quotes. */
export function asShown(before: Article | undefined, mine: Article | undefined, edits: Quoted[]): Article | undefined {
  if (!mine) return undefined;
  const out: Article = { ...mine, nodes: clone(mine.nodes) }, h = out.nodes[0]?.kind === 'rubric' ? out.nodes[0] : undefined;
  let fresh = false;
  for (const { edit: { op }, ok, again } of edits) {
    if (!ok || !op || op.t !== 'insertUnit' && op.t !== 'replaceUnit') continue;
    const kind = op.t === 'insertUnit' ? op.kind : op.units[0]!.kind, text = op.text;
    if (kind === 'rubric') fresh = true;
    if (kind === 'rubric' || kind === 'period' || kind === 'alinea') continue;
    if (closed(text) !== text) reopen(out.nodes, text, kind === 'comma', again ? before : undefined);
    if (kind === 'article' && h && !(again && before)) {
      fresh = true;
      const at = (s: string) => s.replace(/\s+/g, ''), t = at(text), i = t.indexOf(at(h.text));
      if (h.text.endsWith(')') && i >= 0 && t[i + at(h.text).length] === '.') h.text += '.';
    }
  }
  if (before && h && !fresh) oldHead(before, h);
  return out;
}
