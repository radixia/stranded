import { joinQuoted } from '../src/akn.ts';
import { applyAll } from '../src/apply.ts';
import { canon } from '../src/compare.ts';
import { readEdits } from '../src/directives.ts';
import type { Article } from '../src/model.ts';
import { buildTree } from '../src/structure.ts';

export const article = (id: string, raw: string[]): Article => ({ annex: '', id, label: '', nodes: buildTree(raw), raw, notes: [] });
/** Read an invented instruction and apply it to an invented article. */
export function amend(before: string[], instruction: string[]) {
  const edits = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [article('1', instruction)] });
  const r = applyAll(article(edits[0]?.article ?? '', joinQuoted(before)), edits);
  return { edits, text: canon(r.article), doubts: r.edits.flatMap(e => e.doubts) };
}
