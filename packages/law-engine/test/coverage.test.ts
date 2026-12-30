import { test } from 'node:test';
import assert from 'node:assert/strict';
import { carried, readAll, refs, secondLook } from '../src/coverage.ts';
import { Citations } from '../src/cite.ts';
import { readEdits } from '../src/directives.ts';
import type { Act } from '../src/model.ts';
import { buildTree } from '../src/structure.ts';

// All texts are invented.
const act = (raw: string, urn = 'urn:nir:stato:legge:2022-01-10;900', id = '1', title = 'Disposizioni varie'): Act => {
  const lines = raw.split('\n');
  return { urn, type: 'LEGGE', title, published: '2022-01-10', closing: '', articles: [{ annex: '', id, label: '', nodes: buildTree(lines), raw: lines, notes: [] }] };
};
const look = (raw: string) => { const a = act(raw); return secondLook(a, readEdits(a)).map(f => [f.signal, f.target?.urn.replace('urn:nir:stato:', ''), f.article]); };

test('a text whose edits are all read leaves nothing to say', () => {
  assert.deepEqual(look("1. All'articolo 3, comma 1, della legge 5 marzo 1999, n. 901, le parole «dieci giorni» sono sostituite dalle seguenti: «venti giorni»."), []);
});
test('a derogation names the provision set aside', () => {
  assert.deepEqual(look("1. Gli incarichi sono conferiti in deroga all'articolo 7 della legge 5 marzo 1999, n. 901."), [['derogation', 'legge:1999-03-05;901', '7']]);
});
test('a term that is moved, a scope and a reading', () => {
  assert.ok(look("1. Le disposizioni di cui all'articolo 4, comma 2, della legge 5 marzo 1999, n. 901, restano in vigore fino al 31 dicembre 2022.").some(f => f[0] === 'term' && f[2] === '4'));
  assert.ok(look("1. L'articolo 9 della legge 5 marzo 1999, n. 901, non si applica alle isole minori.").some(f => f[0] === 'scope' && f[2] === '9'));
  assert.ok(look("1. L'articolo 9 della legge 5 marzo 1999, n. 901, si interpreta nel senso che comprende le isole minori.").some(f => f[0] === 'meaning' && f[2] === '9'));
});
test('a mere reference raises nothing', () => {
  assert.deepEqual(look("1. I soggetti di cui all'articolo 9 della legge 5 marzo 1999, n. 901, presentano domanda al comune."), []);
});
test('references keep their act and article', () => {
  const r = refs("ai sensi degli articoli 2 e 5-bis della legge 5 marzo 1999, n. 901", new Citations());
  assert.deepEqual(r.filter(x => x.act.urn).map(x => x.article).sort(), ['2', '5-bis']);
});
test('a finding becomes an edit without an operation, after the edits read', () => {
  const a = act("1. All'articolo 3, comma 1, della legge 5 marzo 1999, n. 901, le parole «dieci» sono sostituite dalle seguenti: «venti».\n2. Le nomine avvengono in deroga all'articolo 7 della legge 5 marzo 1999, n. 901."), all = readAll(a);
  assert.equal(all.length, 2);
  assert.ok(all[0]!.op && !all[1]!.op && all[1]!.doubts.length === 1 && all[1]!.article === '7');
  assert.equal(new Set(all.map(e => e.id)).size, 2);
});
test('an edit to a derogation is carried to the act set aside, only for the comma touched', () => {
  const old = act("1. Le nomine avvengono in deroga all'articolo 7 della legge 5 marzo 1999, n. 901, fino al 31 dicembre 2021.\n2. I compensi sono dovuti fino al 31 dicembre 2021.", 'urn:nir:stato:legge:2020-02-02;902', '4');
  const on = (comma: number) => carried(readEdits(act(`1. All'articolo 4, comma ${comma}, della legge 2 febbraio 2020, n. 902, le parole «31 dicembre 2021» sono sostituite dalle seguenti: «31 dicembre 2022».`)), u => u === old.urn ? old : undefined);
  assert.deepEqual(on(1).map(f => [f.target?.urn, f.article]), [['urn:nir:stato:legge:1999-03-05;901', '7']]);
  assert.deepEqual(on(2), []);
});
test('moving the first day of an amending act touches all it amends', () => {
  const old = act("1. All'articolo 3, comma 1, della legge 5 marzo 1999, n. 901, le parole «dieci» sono sostituite dalle seguenti: «venti».", 'urn:nir:stato:legge:2022-01-02;903', '1');
  const f = carried(readEdits(act("1. Dopo l'articolo 8 della legge 2 gennaio 2022, n. 903, e' inserito il seguente: «Art. 8-bis (Decorrenza). - 1. Le disposizioni recate dal presente provvedimento e dalla presente legge si applicano a decorrere dal 1° gennaio 2023.».")), () => old);
  assert.deepEqual(f.map(x => [x.target?.urn, x.article, x.inner]), [['urn:nir:stato:legge:1999-03-05;901', '3', 'start']]);
});
test('a name given in a definition stands for the act', () => {
  const a = act("1. Ai fini della presente legge si intende per:\na) decreto-legge ponti, il decreto-legge 6 aprile 2019, n. 905;\n2. All'articolo 2, comma 1, del decreto-legge ponti, le parole «dieci» sono sostituite dalle seguenti: «venti».");
  assert.ok(readEdits(a).some(e => e.op && e.target?.urn === 'urn:nir:stato:decreto.legge:2019-04-06;905' && e.article === '2'));
});
test('the rules that carry out a code are not the code', () => {
  const a = act("1. All'articolo 4 del regolamento di attuazione del codice della strada, il comma 2 e' abrogato.");
  assert.ok(readEdits(a).every(e => e.target?.urn !== 'urn:nir:stato:decreto.legislativo:1992-04-30;285'));
});
test("a minister without a ministry signs in his own name", () => {
  const a = act("1. E' abrogato il decreto del Ministro per il riordino dei ponti 4 marzo 1988, n. 906.");
  assert.deepEqual(readEdits(a).map(e => e.target?.urn), ['urn:nir:ministro.riordino.ponti:decreto:1988-03-04;906']);
});
test('edits that follow a quotation never closed are doubted', () => {
  const all = readAll(act("1. Alla legge 5 marzo 1999, n. 901, sono apportate le seguenti modificazioni:\na) all'articolo 3, dopo il comma 1 e' inserito il seguente: «1-bis. Il comune provvede.\nb) all'articolo 5, comma 1, le parole «dieci» sono sostituite dalle seguenti: «venti»."));
  assert.ok(all.length > 1 && all.every(e => e.doubts.length > 0), JSON.stringify(all));
});
test('a new chapter heading alone concerns the articles after it, not the text of the one named', () => {
  const all = readAll(act("1. Alla legge 5 marzo 1999, n. 901, sono apportate le seguenti modificazioni:\na) all'articolo 3 e' premessa la seguente partizione: «Capo II. Disposizioni finali».\nb) all'articolo 5, comma 1, le parole «dieci» sono sostituite dalle seguenti: «venti»."));
  assert.deepEqual(all.map(e => [e.article, e.op?.t, e.doubts[0]]), [[undefined, undefined, 'nuova partizione: gli articoli che seguono vi rientrano'], ['5', 'replaceWords', undefined]]);
});
test('words changed throughout a part of an act concern articles nobody named', () => {
  const [e] = readAll(act("1. Alla legge 5 marzo 1999, n. 901, alla parte II, titolo I, le parole «e simili», ovunque ricorrano, sono soppresse."));
  assert.deepEqual([e!.article, e!.op, e!.doubts.includes('articolo da modificare non identificato')], [undefined, undefined, true]);
});
