import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyAll } from '../src/apply.ts';
import { canon } from '../src/compare.ts';
import { readEdits } from '../src/directives.ts';
import { BUILD_CUTOFF, CutoffError, Normattiva } from '../src/fetcher.ts';
import { buildTree } from '../src/structure.ts';
import type { Article } from '../src/model.ts';

const article = (id: string, raw: string[]): Article => ({ annex: '', id, label: '', nodes: buildTree(raw), raw, notes: [] });
export function amend(before: string[], instruction: string[]) {
  const edits = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [article('1', instruction)] });
  const r = applyAll(article(edits[0]?.article ?? '', before), edits);
  return { edits, text: canon(r.article), doubts: r.edits.flatMap(e => e.doubts) };
}
const LAW = ['1. Il gestore tiene il registro.', '2. Il registro contiene:', 'a) il nome;', 'b) la data.', '3. Restano ferme le altre norme.'];
const ON = "All'articolo 5 della legge 1 marzo 2010, n. 99,";

test('replaces words inside the named letter', () => {
  const r = amend(LAW, [`1. ${ON} comma 2, lettera a), le parole: «il nome» sono sostituite dalle seguenti: «il nome e il cognome».`]);
  assert.match(r.text, /a\) il nome e il cognome; b\)/);
  assert.equal(r.edits[0]!.target!.urn, 'urn:nir:stato:legge:2010-03-01;99');
  assert.deepEqual(r.doubts, []);
});
test('inserts a comma whose text starts on its own line', () => {
  const r = amend(LAW, [`1. ${ON} dopo il comma 1 e' inserito il seguente:`, '«1-bis. Il registro e\' pubblico.».']);
  assert.match(r.text, /registro\. 1-bis\. Il registro e' pubblico\. 2\./);
});
test('a list under one repeal verb repeals each item', () => {
  const r = amend(LAW, ['1. Sono abrogati:', "a) l'articolo 5 della legge 1 marzo 2010, n. 99;", "b) l'articolo 7 della legge 2 aprile 2011, n. 100."]);
  assert.deepEqual(r.edits.map(e => e.article), ['5', '7']);
});
test('words that are not there are flagged, not guessed', () => {
  const r = amend(LAW, [`1. ${ON} comma 1, le parole: «il prefetto» sono soppresse.`]);
  assert.match(r.doubts.join(), /non trovate/);
});
test('the build fetcher refuses anything after the cutoff', () => {
  const n = new Normattiva({ dir: '/tmp/law-engine-test' });
  assert.equal(n.cutoff, BUILD_CUTOFF);
  assert.throws(() => n.akn({ urn: 'x', gu: '2020-01-01', code: 'x' }, '2024-01-01'), CutoffError);
});
test('adding a paragraph the text already has is flagged', () => {
  const again = "Il registro resta aperto al pubblico nei giorni feriali.";
  const r = amend([...LAW, `4. ${again}`], [`1. ${ON} dopo il comma 3 e' inserito il seguente: «3-bis. ${again}».`]);
  assert.deepEqual(r.doubts, []);
  const twice = amend([...LAW, `3-bis. ${again}`], [`1. ${ON} dopo il comma 3 e' inserito il seguente: «3-bis. ${again}».`]);
  assert.match(twice.doubts.join(), /gia' presente/);
});
