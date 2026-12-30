import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAkn } from '../src/akn.ts';
import { readEdits } from '../src/directives.ts';
import type { Node } from '../src/model.ts';
import { mask } from '../src/quotes.ts';
import { buildTree } from '../src/structure.ts';
import { amend, article } from './amend.ts';

// All texts are invented. A tree is written "1(a b) 2": numbers with what they hold.
const shape = (ns: Node[]): string => ns.filter(n => n.kind !== 'rubric').map(n => n.num + (n.kids.length ? `(${shape(n.kids)})` : '')).join(' ');
const read = (body: string, head = 'Registro', num = 'Art. 1.') => parseAkn(`<akomaNtoso><act><body><article eId="art_1"><num>${num}</num><heading>${head}</heading><paragraph><content><p>${body}</p></content></paragraph></article></body></act></akomaNtoso>`).articles[0]!;
const tree = (body: string, head?: string) => shape(read(body, head).nodes);
const ON = "All'articolo 5 della legge 1 marzo 2010, n. 99,";

test('commas whose label is misprinted', () => {
  assert.equal(tree('1. Uno. \n ((2)). Due. \n 3. Tre.'), '1 2 3');
  assert.equal(tree('1. Uno. \n 2 Due. \n 3. Tre.'), '1 2 3');
  assert.equal(tree('1. Uno. \n 2. gli elenchi restano. \n 3. Tre.'), '1 2 3');
  assert.equal(tree('1. Uno. \n 1-bis. Due. \n 1-bis.1 Il gestore decide. \n 2. Tre.'), '1 1-bis 1-bis.1 2');
  // The point that is missing stays missing in the text.
  assert.equal(read('1. Uno. \n 2 Due.').nodes.at(-1)!.label, '2');
});
test('commas after the letters of an earlier comma, and commas lost between two', () => {
  assert.equal(tree('1. Il registro contiene: \n a) il nome; \n b) la data. \n 2. Due. \n 3. Tre.'), '1(a b) 2 3');
  assert.equal(tree('1. Uno. \n 2. Due. \n 6. Sei. \n 7. Sette. \n 8. Otto.'), '1 2 6 7 8');
  assert.equal(tree('1. Uno. \n 1-bis. COMMA ABROGATO DAL D.L. 1 MARZO 2010, N. 99. (6)  1-ter. Il gestore decide. \n 2. Due.'), '1 1-bis 1-ter 2');
});
test('a quotation never closed does not swallow the commas after it', () => {
  assert.equal(tree('1. Uno: "Il gestore versa. \n 2. Due. \n 3. Tre "breve".'), '1 2 3');
});
test('commas without numbers are told from broken lines', () => {
  const long = 'Il gestore del registro '.repeat(9);
  assert.equal(read(`${long}versa. \n ${long}decide. \n ${long}chiude.`).nodes.filter(n => n.kind === 'comma').length, 3);
  assert.equal(read('Il gestore del\nregistro versa\nla somma.').nodes.filter(n => n.kind === 'comma').length, 1);
});
test('triple letters, and Roman numerals below a letter', () => {
  assert.equal(shape(buildTree(['1. Si intende per:', 'zz) uno;', 'aaa) due;', 'bbb) tre.'])), '1(zz aaa bbb)');
  assert.equal(shape(buildTree(['1. Si intende per:', 'a) elenco:', 'i) uno;', 'ii) due;', 'b) tre.'])), '1(a(i ii) b)');
  assert.equal(shape(buildTree(['1. Si intende per:', 'g) uno;', 'h) due:', 'i) tre.'])), '1(g h i)');
});
test('a new article printed whole in its heading is divided', () => {
  const a = read('(( ))', '(( (Registro dei soci) \n \n 1. Il gestore tiene il registro. \n 2. Il registro resta.))');
  assert.equal(shape(a.nodes), '1 2');
});
test('marks of quotation of other kinds', () => {
  for (const [a, b] of [['‹‹', '››'], ['<<', '>>']]) assert.deepEqual(mask(`le parole: ${a}uno${b} sono soppresse`).quotes, ['uno']);
  const law = ['1. Il gestore versa la somma annua.'];
  assert.match(amend(law, [`1. ${ON} comma 1, le parole: ‹‹somma annua›› sono sostituite dalle seguenti: ‹‹quota mensile››.`]).text, /la quota mensile\.$/);
  assert.match(amend(law, [`1. ${ON} al comma 1, le parole: »somma annua» sono sostituite dalle seguenti: «quota mensile».`]).text, /la quota mensile\.$/);
});
test('a new unit whose opening mark is lost or stands after its label', () => {
  const law = ['1. Il gestore versa la somma annua.', '2. Resta fermo.'];
  for (const q of ['1-bis. Decide il socio.»', '1-bis. «Decide il socio.»']) assert.match(amend(law, [`1. ${ON} sono apportate le seguenti modificazioni:`, `a) dopo il comma 1 e' inserito il seguente: ${q};`, "b) al comma 2, la parola: «fermo» e' sostituita dalla seguente: «salvo»."]).text, /annua\. 1-bis\. Decide il socio\. 2\. Resta salvo\.$/);
});
test('instructions with small misprints', () => {
  const law = ['1. Il gestore versa la somma annua.', '2. Resta fermo.'];
  assert.match(amend(law, [`1. ${ON} comma 1, dopo la parola: «gestore» sono inseritele seguenti: «del registro».`]).text, /gestore del registro versa/);
  assert.match(amend(law, [`1. ${ON} il comma 2 e' sostituito dal seguente; «2. Tutto cambia.».`]).text, /2\. Tutto cambia\.$/);
});
test('one quotation across two sentences is changed once', () => {
  const r = amend(['1. Il gestore tiene il registro. Il socio lo legge. Il comune decide.'], [`1. ${ON} al comma 1, al primo e al secondo periodo, le parole: «tiene il registro. Il socio lo legge» sono sostituite dalle seguenti: «decide».`]);
  assert.match(r.text, /^1\. Il gestore decide\. Il comune decide\.$/); assert.ok(!r.doubts.join().includes('non trovate'));
});
test('a reference to be understood otherwise changes no text, and says so', () => {
  const edits = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [article('1', ["1. Ogni riferimento al Ministero dei ponti contenuto nella legge 1 marzo 2010, n. 99, deve intendersi riferito al Ministero delle strade."])] });
  assert.ok(edits.every(e => e.doubts.length > 0), JSON.stringify(edits));
});
test('a mark printed twice in the text in force is a doubt, an abbreviation before a stop is not', () => {
  const by = (law: string) => amend([law], [`1. ${ON} al comma 1, la parola: «dieci» e' sostituita dalla seguente: «venti».`]).doubts.join();
  assert.match(by("1. Il gestore,, sentito il comune, versa dieci euro."), /punteggiatura doppia nel testo: «Il gestore,,»/);
  assert.equal(by("1. Il gestore versa dieci euro alla Alfa S.p.A.. Il comune controlla."), '');
});
test('"ovunque ricorrano" after the verb', () => {
  const r = amend(['1. Il canone vale dieci. Il canone resta.'], [`1. ${ON} al comma 1 le parole «Il canone» sono sostituite, ovunque ricorrano, dalle seguenti: «La tassa».`]);
  assert.equal(r.text, '1. La tassa vale dieci. La tassa resta.'); assert.deepEqual(r.doubts, []);
});
test('a mark printed on both sides of the new label', () => {
  const r = amend(['1. Il socio paga.', '2. Resta fermo il canone.'], [`1. ${ON} sono apportate le seguenti modificazioni:`, `a) il comma 1 e' sostituito dal seguente: "1. "Il gestore paga.".`, `b) al comma 2, la parola "canone" e' sostituita dalla seguente: "prezzo".`]);
  assert.equal(r.text, '1. Il gestore paga. 2. Resta fermo il prezzo.');
});
test('new words with their own mark take the place of the one that stood there', () => {
  const law = ['1. Il gestore cura:', 'a) i registri; le copie e gli avvisi;', 'b) i conti.'];
  assert.match(amend(law, [`1. ${ON} al comma 1, lettera a), le parole da «le copie» fino alla fine della lettera sono soppresse.`]).text, /a\) i registri; b\)/);
  assert.match(amend(law, [`1. ${ON} al comma 1, lettera b), dopo le parole «i conti» sono inserite le seguenti: «; gli atti;».`]).text, /gli atti;$/);
});
test('a second new comma after the closing mark of the first', () => {
  const r = amend(['1. Il socio paga.'], [`1. ${ON} dopo il comma 1 sono inseriti i seguenti: «1-bis. Il gestore paga.»; 1-ter. Il comune paga.».`]);
  assert.equal(r.text, '1. Il socio paga. 1-bis. Il gestore paga. 1-ter. Il comune paga.');
});
