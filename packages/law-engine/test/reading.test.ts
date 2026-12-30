import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readEdits, type Edit } from '../src/directives.ts';
import { applyAll } from '../src/apply.ts';
import { mask } from '../src/quotes.ts';
import { buildTree } from '../src/structure.ts';

/** Every text below is invented. */
const edits = (...raw: string[]) => readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '',
  articles: [{ annex: '', id: '1', label: '', nodes: buildTree(raw), raw, notes: [] }] });
/** "99 art. 5 comma 2: A > B" */
const short = (e: Edit): string => {
  const o = e.op, u = (x: { kind: string; num: string }) => `${x.kind} ${x.num}`.trim();
  const what = !o ? '?' : o.t === 'replaceWords' ? `${o.old}${o.to !== undefined ? `..${o.to}` : o.toEnd ? `..fine ${o.toEnd}` : ''} > ${o.text}${o.every ? ' (sempre)' : ''}`
    : o.t === 'insertWords' ? `${o.where} ${o.anchor} + ${o.text}` : o.t === 'append' || o.t === 'prepend' ? `${o.t} ${o.what} ${o.text}`
      : o.t === 'replaceUnit' ? `${o.units.map(u).join('+')} = ${o.text}` : o.t === 'insertUnit' ? `${o.where}${o.anchor ? ` ${u(o.anchor)}` : ''} + ${o.kind}`
        : o.t === 'repealUnit' ? `via ${o.units.map(u).join('+')}` : o.t;
  return [e.target?.urn.split(';')[1] ?? '-', e.article ? `art. ${e.article}` : '', ...e.path.map(u)].filter(Boolean).join(' ') + `: ${what}`;
};
const L = 'della legge 1 marzo 2010, n. 99';
/** Reads the lines, compares, and wants no doubt. */
const reads = (name: string, lines: string[], want: string[]) => test(name, () => {
  const es = edits(...lines);
  assert.deepEqual(es.map(short), want);
  assert.deepEqual(es.flatMap(e => e.doubts), []);
});
const doubts = (name: string, lines: string[], re: RegExp, article?: string) => test(name, () => {
  const es = edits(...lines);
  assert.ok(es.length, 'nothing read');
  for (const e of es) assert.match(e.doubts.join('; '), re);
  if (article) assert.equal(es[0]!.article, article);
});

// Units, in every order of naming
reads('units named from the top or from the bottom', [
  `1. All'articolo 5, comma 2, lettera b), numero 3), ${L}, la parola: «A» e' sostituita dalla seguente: «B».`,
  `2. Alla lettera b) del comma 2 dell'articolo 5 ${L}, la parola: «A» e' soppressa.`,
], ['99 art. 5 comma 2 letter b number 3: A > B', '99 art. 5 comma 2 letter b: A > ']);
reads('ordinal commas, periods and "capoversi"', [
  `1. All'articolo 5, secondo comma, quarto periodo, ${L}, la parola: «A» e' soppressa.`,
], ['99 art. 5 comma #2 period #4: A > ']);
reads('a letter that restarts below a number, all on one line', [
  `1. Alla legge 1 marzo 2010, n. 99:`,
  "a) all'articolo 5: 1) al comma 1: a) alla lettera d), la parola: «A» e' soppressa; b) alla lettera h), la parola: «B» e' soppressa; 2) il comma 4 e' abrogato;",
  "b) l'articolo 6 e' abrogato.",
], ['99 art. 5 comma 1 letter d: A > ', '99 art. 5 comma 1 letter h: B > ', '99 art. 5: via comma 4', '99 art. 6: via article 6']);
reads('tripled letters', [`1. All'articolo 5, comma 1, ${L}, la lettera rrr) e' abrogata.`], ['99 art. 5 comma 1: via letter rrr']);
reads('"l\'articolo 5, il comma 3" is one place', [`1. Alla legge 1 marzo 2010, n. 99, l'articolo 5, il comma 3 e' abrogato.`], ['99 art. 5: via comma 3']);
reads('"l\'articolo 5 e il comma 3 dell\'articolo 6" are two', [`1. L'articolo 5 e il comma 3 dell'articolo 6 ${L} sono abrogati.`], ['99 art. 5: via article 5', '99 art. 6: via comma 3']);

// Lists of units
reads('bare numbers go back to the articles', [`1. Sono abrogati gli articoli 1, commi 2 e 3, 4, 5, commi 1 e 2, 11, commi 1, 3, lettera a), 4 e 5, 12, e 14, ${L}.`],
  ['99 art. 1: via comma 2+comma 3', '99 art. 4: via article 4', '99 art. 5: via comma 1+comma 2', '99 art. 11: via comma 1+comma 4+comma 5', '99 art. 11 comma 3: via letter a', '99 art. 12: via article 12', '99 art. 14: via article 14']);
reads('a list of labels broken by a line end', [`1. All'articolo 5, comma 1, ${L}, le lettere a),`, 'b) ed e) sono abrogate.'], ['99 art. 5 comma 1: via letter a+letter b+letter e']);
reads('a range of units', [`1. I commi da 7 a 9 dell'articolo 5 ${L} sono abrogati.`], ['99 art. 5: via comma 7+comma 8+comma 9']);
doubts('a range of articles is flagged: 7-bis may stand in it', [`1. Gli articoli da 7 a 9 ${L} sono abrogati.`], /intervallo/, '7');

// Words
reads('words from A to B, and to the end', [
  `1. All'articolo 5, comma 1, ${L}, le parole da: «A» a: «B» sono sostituite dalle seguenti: «C».`,
  `2. All'articolo 5, comma 2, ${L}, le parole da: «A» fino alla fine del periodo sono soppresse.`,
], ['99 art. 5 comma 1: A..B > C', '99 art. 5 comma 2: A..fine period > ']);
reads('one verb, several pairs', [
  `1. All'articolo 5, comma 1, ${L}, le parole: «A» sono sostituite dalle seguenti: «B» e le parole: «C» sono sostituite dalle seguenti: «D».`,
  `2. All'articolo 6, comma 1, ${L}, le parole: «A» e «B» sono sostituite, rispettivamente, dalle seguenti: «C» e «D».`,
], ['99 art. 5 comma 1: A > B', '99 art. 5 comma 1: C > D', '99 art. 6 comma 1: A > C', '99 art. 6 comma 1: B > D']);
reads('a verb that is not said again', [`1. All'articolo 5, comma 1, ${L}, dopo le parole: «A» sono inserite le seguenti: «B» e dopo le parole: «C» le seguenti: «D».`],
  ['99 art. 5 comma 1: after A + B', '99 art. 5 comma 1: after C + D']);
reads('words in front of other words', [`1. All'articolo 5, comma 1, ${L}, dopo la cifra: «12», le parole: «, comma 2» sono soppresse.`], ['99 art. 5 comma 1: 12, comma 2 > 12']);
reads('wherever the word stands', [`1. All'articolo 5 ${L}, la parola: «A», ovunque ricorra, e' sostituita dalla seguente: «B».`], ['99 art. 5: A > B (sempre)']);
test('words changed throughout an act', () => {
  const [e] = edits(`1. Le parole: «A», ovunque ricorrano nella legge 1 marzo 2010, n. 99, sono sostituite dalle seguenti: «B».`);
  assert.equal(e!.everywhere, true); assert.deepEqual(e!.doubts, []); assert.equal(e!.target!.urn.split(';')[1], '99');
});
reads('a quoted title is not among the words', [`1. All'articolo 5, comma 1, ${L}, recante «Norme sui registri», le parole: «A» sono soppresse.`], ['99 art. 5 comma 1: A > ']);

// New units
reads('new articles in a new chapter, without its heading', [`1. Dopo l'articolo 5 ${L}, e' inserito il seguente Capo: «Capo II-bis Dei registri Art. 5-bis (Registro). - 1. Testo. Art. 5-ter (Tenuta). - 1. Testo.».`],
  ['99 art. 5-bis: after + article', '99 art. 5-ter: after + article']);
reads('"anteposto"', [`1. All'articolo 5 ${L}, e' anteposto il seguente: «Art. 4-bis (Registro). - 1. Testo.».`], ['99 art. 4-bis: after + article']);
reads('a comma put before an unnumbered comma', [`1. All'articolo 5 ${L}, al primo comma e' premesso il seguente: «Il registro e' pubblico.».`], ['99 art. 5: before comma #1 + comma']);
test('a whole chapter replaced: its articles are read, the ones it may drop are flagged', () => {
  const es = edits(`1. Il capo II ${L} e' sostituito dal seguente: «Capo II Registri Art. 5 (Registro). - 1. Testo.».`);
  assert.equal(es[0]!.article, '5'); assert.deepEqual(es[0]!.doubts, []);
  assert.match(es[1]!.doubts.join(), /altri articoli dello stesso gruppo/);
});

// Acts
reads('several acts under one noun', [`1. I decreti legislativi 3 febbraio 2007, n. 41, e 4 dicembre 2008, n. 42, sono abrogati.`], ['41: repealAct', '42: repealAct']);
reads('the act of the preamble gives way', [`1. A decorrere dalla data di entrata in vigore del presente decreto sono abrogati i commi 3 e 4 dell'articolo 5 ${L}, e l'articolo 6 della legge 2 aprile 2011, n. 100.`],
  ['99 art. 5: via comma 3+comma 4', '100 art. 6: via article 6']);
reads('the act named in the heading', [`Modifiche alla legge 1 marzo 2010, n. 99`, `1. All'articolo 5 il comma 2 e' abrogato.`], ['99 art. 5: via comma 2']);
reads('"del medesimo articolo 5"', [`1. Ai fini di cui all'articolo 5 ${L}, al comma 2 del medesimo articolo 5, la parola: «A» e' soppressa.`], ['99 art. 5 comma 2: A > ']);
reads('the title of a repealed act names no place', ['1. Sono abrogati:', `a) la legge 1 marzo 2010, n. 99, recante norme di cui all'allegato A, sezione I, della direttiva 90/1/CEE;`], ['99: repealAct']);
test('a minister\'s decree', () => {
  const [e] = edits(`1. All'articolo 5 del decreto del Ministro dell'istruzione, dell'universita' e della ricerca 1° marzo 2010, n. 99, il comma 2 e' abrogato.`);
  assert.equal(e!.target!.urn, 'urn:nir:ministero.istruzione.universita.e.ricerca:decreto:2010-03-01;99');
});
test('the act of the comma before is only a guess', () => {
  const es = edits(`1. All'articolo 5 ${L}, il comma 2 e' abrogato.`, "2. All'articolo 6 il comma 3 e' abrogato.");
  assert.deepEqual(es.map(short), ['99 art. 5: via comma 2', '99 art. 6: via comma 3']);
  assert.deepEqual(es.map(e => e.doubts), [[], ['atto dedotto dal comma precedente']]);
});

reads('articles and whole acts in one list', [`1. Sono abrogati, dalla data di entrata in vigore del presente decreto, l'articolo 5 ${L}, nonche' la legge 2 aprile 2011, n. 100.`], ['100: repealAct', '99 art. 5: via article 5']);
reads('"le disposizioni dell\'articolo 5", "previste dall\'articolo 5"', [`1. Sono abrogate le disposizioni dell'articolo 5, commi 2 e 3, ${L}.`, `2. Le disposizioni previste dall'articolo 3 e dall'articolo 4 ${L}, sono abrogate.`],
  ['99 art. 5: via comma 2+comma 3', '99 art. 3: via article 3', '99 art. 4: via article 4']);
reads('an act named through the text it holds', [`1. Il regolamento di cui al decreto del Presidente della Repubblica 1° marzo 2010, n. 99, e' abrogato.`], ['99: repealAct']);

// Starting dates
test('a starting date after the verb holds for the list below it', () => {
  const es = edits('1. Sono abrogati dal 1° luglio 2021:', `a) l'articolo 5 ${L};`);
  assert.equal(es[0]!.effective, '2021-07-01'); assert.deepEqual(es[0]!.doubts, []);
});
doubts('a start that gives no date', ['1. Dalla data in cui il codice acquista efficacia, alla legge 1 marzo 2010, n. 99, sono apportate le seguenti modificazioni:', "a) l'articolo 5 e' abrogato."], /decorrenza non determinata/, '5');

// What is not read is said
doubts('an instruction that is not understood names its article', [`1. All'articolo 5, comma 1, ${L}, le parole «A» si leggono come aggiunte alle parole «B» sostituite in «C».`], /./, '5');
doubts('an amount changed outside the text', [`1. In attuazione dell'articolo 2 della legge 2 aprile 2011, n. 100, il fondo di cui all'articolo 5 ${L}, e' incrementato di 10 milioni di euro.`], /senza modificare il testo/, '5');
test('an annex is not an article', () => {
  const [e, ...more] = edits(`1. All'allegato II ${L}, la parola: «A» e' soppressa.`);
  assert.equal(more.length, 0); assert.equal(e!.article, 'allegato-ii'); assert.deepEqual(e!.place, []);
});

// Quotation marks
test('mixed and missing quotation marks', () => {
  const m = mask('la parola: «A" e\' sostituita dalla seguente: “B”;');
  assert.deepEqual(m.quotes, ['A', 'B']);
});

reads('a paragraph and the heading named together', [`1. All'articolo 5, al comma 1 e nella rubrica, ${L}, le parole «e B» sono soppresse.`],
  ['99 art. 5 comma 1: e B > ', '99 art. 5 rubric: e B > ']);
reads('a list printed without a space', [`1. Gli articoli 4, 5,6-bis, commi 2 e 3, e 7 ${L}, sono abrogati.`],
  ['99 art. 4: via article 4', '99 art. 5: via article 5', '99 art. 6-bis: via comma 2+comma 3', '99 art. 7: via article 7']);
test('a full stop printed for a bracket does not end the list', () => {
  const t = buildTree(['Il ricorso contiene:', '1) le parti;', '2) i motivi;', '3. le prove.', 'Il ricorso si deposita.']);
  assert.deepEqual(t.map(n => n.kids.length), [3, 0]);
});

// Whole acts
test('a whole act repealed save some places, or only as far as some places', () => {
  const keep = (t: string) => { const e = edits(`1. E' abrogata la legge 1 marzo 2010, n. 99, ${t}.`); return e.map(x => [short(x), x.op?.t === 'repealAct' && x.op.keep?.map(k => k.article + k.path.map(s => ` ${s.kind} ${s.num}`).join('')), x.doubts.length]); };
  assert.deepEqual(keep("ad eccezione dell'articolo 5, commi 1 e 2, e dell'articolo 7"), [['99: repealAct', ['5 comma 1', '5 comma 2', '7'], 0]]);
  assert.deepEqual(edits('1. Sono abrogati:', "a) la legge 1 marzo 2010, n. 99, recante norme sul registro, limitatamente all'articolo 5;").map(short), ['99 art. 5: via article 5']);
  assert.equal(keep("fatte salve le disposizioni piu' favorevoli")[0]![2], 1);
});
test('a decree without its minister is one of the same ministry', () => {
  const act = { urn: 'urn:nir:ministero.prova:decreto:2021-06-01;50', type: '', title: '', published: '2021-06-02', closing: '',
    articles: [{ annex: '', id: '1', label: '', nodes: buildTree(["1. All'articolo 2 del decreto 3 marzo 2010, n. 33, il comma 1 e' abrogato."]), raw: ["1. All'articolo 2 del decreto 3 marzo 2010, n. 33, il comma 1 e' abrogato."], notes: [] }] };
  assert.equal(readEdits(act)[0]!.target?.urn, 'urn:nir:ministero.prova:decreto:2010-03-03;33');
});
reads('the new words named first', [`1. Alla legge 1 marzo 2010, n. 99, all'articolo 5, le denominazioni «A» e «B» sostituiscono, ovunque ricorrano, le seguenti: «C» e «D».`],
  ['99 art. 5: C > A (sempre)', '99 art. 5: D > B (sempre)']);
test('"wherever they stand" said above the list, and of several places', () => {
  const es = edits(`1. Alla legge 1 marzo 2010, n. 99, ovunque ricorrano negli articoli 5 e 6:`, "a) la parola: «A» e' sostituita dalla seguente: «B»;");
  assert.deepEqual(es.map(short), ['99 art. 5: A > B (sempre)', '99 art. 6: A > B (sempre)']);
});
reads('new units each in its own quotation', [`1. All'articolo 5 ${L}, dopo il comma 1 sono aggiunti i seguenti: «1-bis. A.». «1-ter. B.».`], ['99 art. 5: after comma 1 + comma']);
test('a quotation never closed ends where an item of the act goes on', () => {
  const m = mask("l'articolo 5 e' sostituito dal seguente: «Art. 5. 1. Dura dieci anni; aaa) gli articoli 13 e 14 sono abrogati;");
  assert.match(m.text, /aaa\) gli articoli 13 e 14 sono abrogati/); assert.deepEqual([...m.bad], [0]);
});
test('provisions repealed by a list in an annex are read row by row, and a row not understood is doubted', () => {
  const part = (annex: string, id: string, raw: string[]) => ({ annex, id, label: '', nodes: buildTree(raw), raw, notes: [] });
  const es = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [
    part('', '1', ["1. Le disposizioni di cui all'allegato 1 al presente decreto sono abrogate."]),
    part('Allegato 1', 'allegato-1', ['ALLEGATO 1', '1', 'Articolo 5, comma 2, della legge 1 marzo 2010, n. 99.', '2', 'Quanto resta della legge 2 marzo 2011, n. 98, in materia di cavalli.'])] });
  assert.deepEqual(es.map(short), ['99 art. 5: via comma 2', '98: ?']);
  assert.equal(es[0]!.doubts.length, 0); assert.match(es[1]!.doubts[0]!, /non letta/);
});
test('a range takes what stands inside it, not what stands between it and the units named before', () => {
  const law = { annex: '', id: '5', label: '', raw: [], notes: [], nodes: buildTree(['1. Sono:', 'a) uno;', 'b) due;', 'c) tre;', 'd) quattro;', 'd-bis) altro;', 'e) cinque;', 'f) sei.']) };
  const left = (t: string) => applyAll(law, edits(`1. All'articolo 5, comma 1, ${L}, ${t}.`)).article!.nodes[0]!.kids.filter(k => !/ABROGAT/.test(k.text)).map(k => k.num);
  assert.deepEqual(left("le lettere a) e b), nonche' le lettere da d) a e) sono soppresse"), ['c', 'f']);
  assert.deepEqual(left('le lettere a) e d) sono soppresse'), ['b', 'c', 'd-bis', 'e', 'f']);
});
reads('"ovunque ricorrano" said once in front of two names', ["1. Alla legge 1 marzo 2010, n. 99, sono apportate le seguenti modificazioni:", "a) ovunque ricorrano, la denominazione «Ente A» e' sostituita dalla seguente: «Ente B» e l'acronimo «EA» e' sostituito dal seguente: «EB»."], ['99: Ente A > Ente B (sempre)', '99: EA > EB (sempre)']);
test('a name changed only for some functions is left to a person', () => {
  const [e] = edits(`1. Con riguardo alle funzioni di cui all'articolo 3 ${L}, la denominazione «Ente A» sostituisce, ovunque presente, la denominazione «Ente B».`);
  assert.equal(e!.op, undefined); assert.ok(e!.doubts.includes('istruzione con eccezioni o condizioni'));
});
