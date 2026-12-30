import assert from 'node:assert/strict';
import { test } from 'node:test';
import { joinQuoted, parseAkn, splitLabels, stripEditorial } from '../src/akn.ts';
import { periods, readArticles, sentences } from '../src/apply.ts';
import { unitLines } from '../src/structure.ts';
import { canon } from '../src/compare.ts';
import { flat } from '../src/model.ts';
import { mask } from '../src/quotes.ts';
import { amend, article } from './amend.ts';
import { settleDays, share, type Days } from '../src/same-day.ts';
import type { Unit } from '../src/score.ts';

const LAW = ['1. Il gestore tiene il registro.', '2. Il registro contiene:', 'a) il nome;', 'b) la data;', 'c) il luogo.', '3. Restano ferme le altre norme.'];
const ON = "All'articolo 5 della legge 1 marzo 2010, n. 99,";

test('the full stop lost after a closing mark comes back; a heading gets none', () => {
  assert.deepEqual(stripEditorial(['1. Testo.', '((1-bis. Altro testo))', '2. Fine.']).lines[1], '1-bis. Altro testo.');
  assert.deepEqual(stripEditorial(['1. Elenco:', '((a) uno))', 'b) due.']).lines[1], 'a) uno;');
  assert.deepEqual(stripEditorial(['((Titolo nuovo))'], true).lines, ['Titolo nuovo']);
  assert.deepEqual(stripEditorial(['1. Il nome (( . . . )) resta.']).lines, ['1. Il nome resta.']);
});
const akn = (body: string, inserted: string[]) => `<akomaNtoso><act><meta><analysis><passiveModifications>${inserted.map((t, i) =>
  `<textualMod eId="pmod_${i}" type="insertion"><source href="#"/><destination href="#ins_${i + 1}"/><new><nakn:text>${t}</nakn:text></new></textualMod>`).join('')}</passiveModifications></analysis></meta><body>${body}</body></act></akomaNtoso>`;
const point = (n: string, t: string) => `<point eId="p_${n}"><num>${n})</num><content><p>${t}</p></content></point>`;
test('a letter that stands only in the list of insertions is put back where its label fits', () => {
  const x = akn(`<article eId="art_1"><num>Art. 1.</num><paragraph eId="c1"><num>1.</num><list><intro><p>Il registro contiene:</p></intro>${point('a', 'il <ins eId="ins_1">((primo))</ins> nome;')}${point('b', 'la data;')}${point('c', 'il <ins eId="ins_3">((solo))</ins> luogo.')}</list></paragraph></article>`,
    ['((primo))', "((b-bis) l'ora;))", '((solo))']);
  const a = parseAkn(x).articles[0]!;
  assert.match(flat(a), /b\) la data; b-bis\) l'ora; c\) il solo luogo\./);
  assert.equal(a.lost, undefined);
});
test('an article left with its heading alone gets its first paragraph back', () => {
  const x = akn('<article eId="art_1"><num>Art. 1-bis.</num><heading><ins eId="ins_1">((Boe))</ins></heading><paragraph eId="c0"><content><p></p></content></paragraph></article>', ['((Boe))', '((1. Le boe sono rosse.))']);
  const a = parseAkn(x).articles[0]!;
  assert.match(flat(a), /1\. Le boe sono rosse\./); assert.equal(a.lost, undefined);
});
test('an article of which only the heading is left gets its paragraphs back', () => {
  const art = (n: string, h: string, body = '') => `<article eId="art_${n}"><num>Art. ${n}.</num><heading>${h}</heading>${body}</article>`;
  const x = akn(art('1', '<ins eId="ins_1">(( (Registro) ))</ins>') + art('2', 'Altro', '<paragraph eId="p1"><num>1.</num><content><p>Resta <ins eId="ins_3">((fermo))</ins>.</p></content></paragraph>'),
    ['(( (Registro) ))', "((1. Il registro contiene: \n a) il nome; \n b) la data. \n 2. E' pubblico.))", '((fermo))']);
  const a = parseAkn(x).articles[0]!;
  assert.match(flat(a), /1\. Il registro contiene: a\) il nome; b\) la data\. 2\. E' pubblico\./);
  assert.equal(a.lost, undefined);
});
test('sentences: abbreviations, named units and doubtful stops', () => {
  assert.equal(periods("Si applica l'art. 5 del d.lgs. n. 3. Il resto e' fermo.").length, 2);
  assert.equal(periods("Come nell'allegato I. Il resto e' fermo.").length, 2);
  assert.equal(sentences("Provvede la Alfa S.p.A. Fermo quanto sopra, decide.").unsure.length, 1);
  assert.deepEqual(unitLines('1. Vedi la legge n. 104. La stessa vale. 2. Altro.'), ['1. Vedi la legge n. 104. La stessa vale.', '2. Altro.']);
});
test('headings of new articles, as drafters print them', () => {
  for (const h of ['(Registro). - 1.', '(Registro) - 1.', '- (Registro) 1.', '(Registro). \u2212 1.']) {
    const a = readArticles(`Art. 5-bis ${h} Testo.`, '')[0]!;
    assert.equal(a.id, '5-bis'); assert.equal(canon(a), '(Registro) 1. Testo.');
  }
  assert.equal(canon(readArticles('Art. 5-bis. (Registro. - 1. Testo.', '')[0]), '(Registro 1. Testo.');
});
test('quotes of different kinds do not swallow each other', () => {
  assert.deepEqual(mask('il comma e\' sostituito: ‹‹uno››; la parola: «due»').quotes, ['uno', 'due']);
  assert.deepEqual(mask('le parole: "uno" sono sostituite da: \u00abdue "tre"\u00bb').quotes, ['uno', 'due "tre"']);
});
test('an item of a list keeps the mark of the item it replaces', () => {
  const r = amend(LAW, [`1. ${ON} comma 2, la lettera b) e' sostituita dalla seguente: \u00abb) la data certa\u00bb.`]);
  assert.match(r.text, /b\) la data certa; c\)/); assert.deepEqual(r.doubts, []);
  assert.match(amend(LAW, [`1. ${ON} comma 2, la lettera c) e' sostituita dalla seguente: \u00abc) la sede\u00bb.`]).text, /c\) la sede\. 3\./);
  assert.match(amend(LAW, [`1. ${ON} comma 2, dopo la lettera a) e' inserita la seguente: \u00aba-bis) il cognome\u00bb.`]).text, /a-bis\) il cognome; b\)/);
});
test('replaced punctuation leaves a space', () => {
  const law = ['1. Il gestore, il socio e il revisore, firmano.'];
  assert.match(amend(law, [`1. ${ON} comma 1, le parole: \u00ab, il socio\u00bb sono sostituite dalle seguenti: \u00abo il socio\u00bb.`]).text, /gestore o il socio e/);
  assert.match(amend(law, [`1. ${ON} comma 1, dopo le parole: \u00abil revisore\u00bb sono inserite le seguenti: \u00ab, anche esterno,\u00bb.`]).text, /revisore, anche esterno,, firmano/);
});
test('second opinions: each names what does not agree', () => {
  const doubts = (s: string) => amend(LAW, [`1. ${ON} ${s}`]).doubts.join(' / ');
  assert.match(doubts(`comma 2, dopo la lettera a) sono inserite le seguenti: \u00aba-bis) il cognome;\u00bb.`), /annuncia piu' unita'/);
  assert.match(doubts(`comma 2, dopo la lettera a) e' inserita la seguente: \u00abb) il cognome;\u00bb.`), /due volte/);
  assert.match(doubts(`il comma 1 e' sostituito dal seguente: \u00ab4. Il gestore decide.\u00bb.`), /altra etichetta/);
});
test('words that run over several items are replaced across them, with a doubt', () => {
  const r = amend(LAW, [`1. ${ON} comma 2, le parole da: \u00abil nome\u00bb a: \u00abla data;\u00bb sono sostituite dalle seguenti: \u00abil codice;\u00bb.`]);
  assert.match(r.text, /a\) il codice; c\) il luogo/); assert.match(r.doubts.join(), /a cavallo/);
});
test('a near miss is applied only where it is unique, and always with a doubt', () => {
  const r = amend(['1. Vale la legge 5 maggio 2001 n. 7. Il gestore decide.'], [`1. ${ON} comma 1, le parole: \u00ablegge 5 maggio 2001, n. 7\u00bb sono sostituite dalle seguenti: \u00ablegge nuova\u00bb.`]);
  assert.match(r.text, /Vale la legge nuova\. Il gestore/); assert.match(r.doubts.join(), /punteggiatura diversa/);
});
test('labels glued to the line before them become units of their own', () => {
  assert.deepEqual(splitLabels(['10. Testo. 10.1. Altro testo.', '10-bis. Fine.']), ['10. Testo.', '10.1. Altro testo.', '10-bis. Fine.']);
  assert.deepEqual(splitLabels(['3. Contiene: a) uno;', 'b) due.']), ['3. Contiene:', 'a) uno;', 'b) due.']);
  assert.deepEqual(splitLabels(['3. Vedi il punto: a) e basta.']), ['3. Vedi il punto: a) e basta.']);
  assert.deepEqual(splitLabels(['7. Le boe:', 'a) uno;', 'b) quelle del comma 9. 8. Le reti. 9. le navi.', '10. Fine.']), ['7. Le boe:', 'a) uno;', 'b) quelle del comma 9.', '8. Le reti.', '9. le navi.', '10. Fine.']);
  assert.deepEqual(splitLabels(['1. Le boe:', 'a) dopo l\'articolo 5 e\' inserito:', '«Art. 5-bis. 1. Uno.', '4. Quattro.', '5. Cinque.»;', 'b) la fine. 2. Le reti.']).slice(-2), ['b) la fine.', '2. Le reti.']);
  for (const l of ["7. Vedi l'art. 8. Resta fermo.", '7. Contiene: a) i dati: 1. uno. 8. due.', '8. 8. Due.', '7. Dopo il comma: «7. Uno. 8. Due.» resta.']) assert.deepEqual(splitLabels([l, '9. Altro.']), [l, '9. Altro.']);
  assert.deepEqual(splitLabels(['7. Uno. 8. Due.', '8. Tre.']), ['7. Uno. 8. Due.', '8. Tre.']);
});
test('units quoted by an amending law are its words, not its commas', () => {
  const law = ['1. Alla legge 3 marzo 2001, n. 7, sono apportate le seguenti modificazioni:', "a) l'articolo 2 e' sostituito dal seguente: «Art. 2. - 1. Uno.", '2. Due.»;', "b) l'articolo 3 e' abrogato.", '2. Nulla cambia.'];
  assert.deepEqual(joinQuoted(law).length, 4);
  const r = amend(law, [`1. ${ON} il comma 2 e' sostituito dal seguente: «2. Tutto cambia.».`]);
  assert.match(r.text, /2\. Due\.»; b\) .* 2\. Tutto cambia\.$/);
  assert.deepEqual(r.doubts, []);
});
test('comparing sets aside the wording of a repeal placeholder, never the words after it', () => {
  const c = (t: string) => canon(article('1', [t]));
  assert.equal(c('1. COMMA ABROGATO DAL D.L. 13 giugno 2011, N. 69.'), '1. [COMMA ABROGATO]');
  assert.equal(c('1. [COMMA ABROGATO]'), '1. [COMMA ABROGATO]');
  assert.notEqual(c("1. PERIODO ABROGATO DAL D.L. Il gestore applica la legge n. 5."), c('1. PERIODO ABROGATO DAL D.L. Il socio applica la legge n. 5.'));
});
test('the site drops a bracket or a stop from headings, and escapes "&" many times', () => {
  const read = (head: string) => canon(parseAkn(akn(`<article eId="art_1"><num>Art. 1.</num><heading>${head}</heading><paragraph eId="c1"><num>1.</num><content><p>Vedi a?b&amp;amp;amp;c.</p></content></paragraph></article>`, [])).articles[0]);
  assert.equal(read('<ins eId="ins_1">(( (Registro dei soci). ))</ins>'), '(Registro dei soci) 1. Vedi a?b&c.');
  assert.equal(read('Registro dei soci).'), '(Registro dei soci) 1. Vedi a?b&c.');
  assert.notEqual(read('Registro dei soci'), read('(Registro dei soci)'));
});
test('places and joins: opening words of a letter, sentences called words, headings, repealed commas', () => {
  const law = ['(Registro dei soci)', '1. Uno. Due. Tre.', '2. Il registro contiene:', 'a) il nome;', 'b) i dati seguenti:', '1) la data;', '2) il luogo.', '3. Ultimo.'];
  assert.match(amend(law, [`1. ${ON} al comma 2, lettera b), all'alinea, dopo la parola: «dati» e' inserita la seguente: «certi».`]).text, /b\) i dati certi seguenti:/);
  const one = amend(law, [`1. ${ON} al comma 1, secondo periodo, la parola: «Due» e' sostituita dalla seguente: «Dieci» ed e' aggiunto, in fine, il seguente periodo: «Quattro.».`]);
  assert.match(one.text, /1\. Uno\. Dieci\. Tre\. Quattro\. 2\./);
  assert.match(amend(law, [`1. ${ON} al comma 3, sono aggiunte, in fine, le seguenti parole: «Inoltre, vale altro.».`]).text, /3\. Ultimo\. Inoltre, vale altro\.$/);
  assert.match(amend(law, [`1. ${ON} alla rubrica sono aggiunte, in fine, le seguenti parole: «e degli amministratori».`]).text, /^\(Registro dei soci e degli amministratori\) 1\./);
  const old = ['Primo comma.', 'COMMA ABROGATO DAL D.L. 3 MAGGIO 2011, N. 9.', 'Terzo comma.', 'Quarto comma.'];
  assert.match(amend(old, [`1. ${ON} il terzo comma e' sostituito dal seguente: «Nuovo.».`]).doubts.join(), /conteggio dei commi incerto/);
  assert.deepEqual(amend(old, [`1. ${ON} il primo comma e' sostituito dal seguente: «Nuovo.».`]).doubts, []);
});
test('a range takes in the units nobody names, and passes over those long gone', () => {
  const law = ['1. Uno.', '2. Due.', '2-bis. Due bis.', '4. Quattro.', '5. Cinque.'];
  assert.equal(amend(law, ["1. I commi da 2 a 4 dell'articolo 5 della legge 1 marzo 2010, n. 99, sono abrogati."]).text.match(/ABROGATO/g)?.length, 3);
});
test('words changed throughout: the longer first, headings too', () => {
  const r = amend(['(Lista della sede)', '1. La lista della sede. La lista.'], [`1. ${ON} sono apportate le seguenti modificazioni:`,
    "a) la parola: «lista», ovunque ricorra, e' sostituita dalla seguente: «tavola»;", "b) le parole: «lista della sede», ovunque ricorrano, sono sostituite dalle seguenti: «elenco»."]);
  assert.equal(r.text, '(Lista della sede) 1. La elenco. La tavola.');
});
test('a word misquoted by a letter is found, with a doubt; another figure is not', () => {
  const law = ['1. Il gestore versa la somma annua di € 87 alla tesoreria provinciale.'];
  const r = amend(law, [`1. ${ON} comma 1, le parole: «la somma annue di euro 87 alla tesoreria provincial» sono soppresse.`]);
  assert.match(r.text, /^1\. Il gestore versa\.$/); assert.match(r.doubts.join(), /qualche differenza/);
  assert.match(amend(law, [`1. ${ON} comma 1, le parole: «la somma annua di euro 88 alla tesoreria provinciale» sono soppresse.`]).doubts.join(), /non trovate/);
});
test('the last sentence of a paragraph with a list stands after the list', () => {
  const law = ['1. Il registro contiene:', 'a) il nome;', 'b) la data.', "Il registro e' pubblico. La copia e' libera."];
  assert.match(amend(law, [`1. ${ON} comma 1, l'ultimo periodo e' sostituito dal seguente: «La copia si paga.».`]).text, /pubblico\. La copia si paga\.$/);
});
test('two acts that change one article on one day are judged together, in the order of publication', () => {
  const from = article('5', ['1. Il gestore tiene il registro.', '2. Resta fermo.']), after = (t: string) => article('5', ['1. Il socio tiene il registro.', t]);
  const run = (official: string) => {
    const days: Days = new Map(), units = [["a", `1. ${ON} comma 1, le parole: «Il gestore» sono sostituite dalle seguenti: «Il socio».`], ["b", `1. ${ON} il comma 2 e' sostituito dal seguente: «2. Tutto cambia.».`]].map(([act, t]) => {
      const unit: Unit = { act: act!, kind: 'edit', target: 'x', annex: '', article: '5', date: '2020-02-01', ordered: 1, listed: 1, status: 'wrong-silent', flagged: false, reasons: [] };
      share(days, { unit, order: act!, from, before: from, official: after(official), edits: amend(['1. Il gestore tiene il registro.', '2. Resta fermo.'], [t!]).edits }); return unit;
    });
    settleDays(days); return units.map(u => u.status);
  };
  assert.deepEqual(run('2. Tutto cambia.'), ['exact', 'exact']);
  assert.deepEqual(run('2. Tutto resta.'), ['wrong-silent', 'wrong-silent']);
});
