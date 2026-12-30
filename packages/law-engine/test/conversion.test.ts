import assert from 'node:assert/strict';
import { test } from 'node:test';
import { canon } from '../src/compare.ts';
import { carry, conversionOf, convert, eve, readConversion, replay, turns } from '../src/conversion.ts';
import { entryIntoForce, lapseDay } from '../src/dates.ts';
import { readEdits } from '../src/directives.ts';
import { readAct } from '../src/intake.ts';
import type { Entry } from '../src/gazzetta.ts';
import { editorOnly } from '../src/editor.ts';
import { datesOf } from '../src/later.ts';
import type { Act, Article } from '../src/model.ts';
import { readNote, totals, type Unit } from '../src/score.ts';
import { buildTree } from '../src/structure.ts';

const art = (id: string, raw: string[], annex = ''): Article => ({ annex, id, label: '', nodes: buildTree(raw), raw, notes: [] });
const act = (type: string, articles: Article[]): Act => ({ urn: `urn:nir:stato:${type}:2021-02-01;9`, type, title: '', published: '2021-02-01', articles, closing: '' });
const URN = 'urn:nir:stato:decreto.legge:2021-02-01;9';
const DECREE = act('decreto.legge', [
  art('1', ['1. I fari sono accesi al tramonto.', '2. I guardiani tengono:', 'a) un registro;', 'b) una lampada.', '3. Restano ferme le altre norme.']),
  art('2', ["1. All'articolo 4 della legge 3 marzo 2010, n. 77, sono apportate le seguenti modificazioni:", 'a) al comma 1, le parole: «dieci navi» sono sostituite dalle seguenti: «venti navi»;', "b) dopo il comma 1 e' inserito il seguente:", '«1-bis. Il porto apre alle sei. Il molo chiude alle nove.».']),
  art('3', ["1. All'articolo 8 della legge 3 marzo 2010, n. 77, le parole: «un anno» sono sostituite dalle seguenti: «due anni»."]),
]);
const law = (...annex: string[]) => act('legge', [
  art('1', ["1. Il decreto-legge 1 febbraio 2021, n. 9, recante norme sui fari, e' convertito in legge con le modificazioni riportate in allegato alla presente legge.",
    "2. Il decreto-legge 5 febbraio 2021, n. 12, e' abrogato. Restano validi gli atti e i provvedimenti adottati."]),
  { annex: 'Allegato', id: '', label: '', nodes: [], raw: ['Allegato', 'MODIFICAZIONI APPORTATE IN SEDE DI CONVERSIONE AL DECRETO-LEGGE 1 FEBBRAIO 2021, N. 9', ...annex], notes: [] }]);
const run = (...annex: string[]) => { const r = convert(DECREE, readConversion(law(...annex), URN)); return { ...r, text: (id: string) => canon(r.act.articles.find(a => a.id === id)), doubts: r.log.flatMap(l => l.doubts) }; };

test('a conversion law names its decree-law and the decrees it drops', () => {
  assert.deepEqual(conversionOf(law()), { urn: URN, amended: true, dropped: [{ urn: 'urn:nir:stato:decreto.legge:2021-02-05;12' }] });
  assert.equal(entryIntoForce(law()).date, '2021-02-02');
  assert.equal(lapseDay('2021-02-01'), '2021-04-03');
});
test('a run-on annex keeps its place from one clause to the next', () => {
  const r = run("All'articolo 1: al comma 1, le parole: «al tramonto» sono sostituite dalle seguenti: «alle sette»; al comma 2: alla lettera a), dopo le parole: «un registro» sono inserite le seguenti: «numerato»; alla lettera b), la parola: «lampada» e' sostituita dalla seguente: «lanterna»; dopo il comma 2 e' inserito il seguente: «2-bis. Il registro e' pubblico». Dopo l'articolo 1 e' inserito il seguente: «Art. 1-bis (Moli). - 1. I moli sono puliti».");
  assert.deepEqual(r.doubts, []);
  assert.equal(r.text('1'), "1. I fari sono accesi alle sette. 2. I guardiani tengono: a) un registro numerato; b) una lanterna. 2-bis. Il registro e' pubblico. 3. Restano ferme le altre norme.");
  assert.equal(r.text('1-bis'), '(Moli) 1. I moli sono puliti.');
  assert.deepEqual(r.act.articles.map(a => a.id), ['1', '1-bis', '2', '3']);
});
test('the heading and a unit named after a comma are not mistaken for that comma', () => {
  const r = run("All'articolo 1: al comma 1, la parola: «fari» e' sostituita dalla seguente: «fuochi»; il comma 3 e' soppresso.");
  assert.match(r.text('1'), /^1\. I fuochi .*\[COMMA ABROGATO\]$/);
});
test('punctuation is removed, not the comma that holds it', () => {
  const r = run("All'articolo 1: al comma 1, dopo le parole: «al tramonto» il segno d'interpunzione: «.» e' soppresso; al comma 3, le parole: «altre norme» sono precedute dalle seguenti: «eventuali».");
  assert.match(r.text('1'), /^1\. I fari sono accesi al tramonto 2\./);
});
test('an edit "al capoverso" changes the quoted law only', () => {
  const r = run("All'articolo 2: al comma 1, lettera b), capoverso 1-bis, secondo periodo, la parola: «nove» e' sostituita dalla seguente: «dieci».");
  assert.deepEqual(r.doubts, []);
  assert.match(r.text('2'), /apre alle sei\. Il molo chiude alle dieci\./);
});
test('words that are not in the decree-law are flagged', () => {
  assert.match(run("All'articolo 1: al comma 1, le parole: «il sindaco» sono soppresse.").doubts.join(), /non trovate/);
});
test('only the articles whose edits the conversion changed are turned', () => {
  const c = run("All'articolo 2: al comma 1, lettera a), le parole: «venti navi» sono sostituite dalle seguenti: «trenta navi». L'articolo 3 e' soppresso.");
  const t = turns(DECREE, c);
  assert.deepEqual(t.map(x => [x.id, x.altered, x.was.length, x.now.length]), [['4', true, 2, 2], ['8', true, 1, 0]]);
  assert.equal(turns(DECREE, run()).some(x => x.altered), false);
});
test('another act\'s change is replayed on other commas and refused on the same one', () => {
  const own = art('4', ['1. Uno.', '2. Due.']), now = art('4', ['1. Uno.', '2. Due bis.', '3. Tre.']);
  assert.equal(canon(replay(own, now, art('4', ['1. Uno nuovo.', '2. Due.']))), '1. Uno nuovo. 2. Due bis. 3. Tre.');
  assert.equal(replay(own, now, art('4', ['1. Uno.', '2. Due nuovo.'])), undefined);
  // The editors dropped a full stop on the decree-law's day: it stays dropped.
  assert.equal(canon(replay(own, art('4', ['1. Uno', '2. Due']), art('4', ['1. Uno.', '2. Due nuovo.']))), '1. Uno 2. Due nuovo.');
});
test('new articles are placed when the annex speaks of chapters', () => {
  const r = run("Nel capo I, all'articolo 2 e' premesso il seguente: «Art. 1-bis (Moli). - 1. I moli sono puliti».", "Dopo il capo I sono inseriti i seguenti: «CAPO I-bis SCOGLI Art. 3-bis (Scogli). - 1. Gli scogli sono segnati».");
  assert.deepEqual(r.doubts, []);
  assert.deepEqual(r.act.articles.map(a => a.id), ['1', '1-bis', '2', '3', '3-bis']);
});
test('a new article that no instruction gives is flagged', () => {
  assert.match(run("Testo non chiaro. Art. 3-ter (Boe). - 1. Le boe sono rosse.").doubts.join(), /istruzione non letta/);
});
test('a comma after "capoverso Art." belongs to the quoted article', () => {
  const d = act('decreto.legge', [art('1', ["1. Alla legge 3 marzo 2010, n. 77, dopo l'articolo 5 e' inserito il seguente:", '«Art. 5-bis (Boe). - 1. Le boe sono rosse.', '2. Le reti sono blu.».'])]);
  const r = convert(d, readConversion(law("All'articolo 1: al comma 1, capoverso Art. 5-bis: al comma 1, la parola: «rosse» e' sostituita dalla seguente: «gialle»; al comma 2, la parola: «blu» e' sostituita dalla seguente: «nere»."), URN));
  assert.match(canon(r.act.articles[0]), /boe sono gialle\..*reti sono nere\./);
});
test('a change that could not be made leaves a doubt on the laws the article amends', () => {
  const t = turns(DECREE, run("All'articolo 3: al comma 1, le parole: «tre anni» sono sostituite dalle seguenti: «sei anni»."));
  assert.match(t.find(x => x.id === '8')!.doubts.join(), /testo convertito dell'art\. 3/);
  assert.deepEqual(t.find(x => x.id === '4')!.doubts, []);
});
test('editors\' notes are counted by what they order', () => {
  const n = readNote("ha disposto (con l'art. 1, comma 1, lettera a)) la modifica dell'art. 4, comma 1; (con l'art. 1, comma 3) che \"Le navi attraccano entro sera\".");
  assert.deepEqual([n.edits, n.provision, n.converted], [1, 1, false]);
  assert.equal(readNote(", convertito con modificazioni dalla L. 2 aprile 2021, n. 30 (in G.U. 02/04/2021, n. 79), ha disposto (con l'art. 2, comma 1) la modifica dell'art. 4.").converted, true);
  assert.equal(readNote("nel modificare l'art. 3 del D.L. 4 maggio 2019, n. 5, convertito con modificazioni dalla L. 2 luglio 2019, n. 6, ha conseguentemente disposto (con l'art. 2) la modifica dell'art. 4.").converted, false);
  assert.deepEqual([readNote("ha disposto (con l'art. 9, comma 1) l'abrogazione dell'intero provvedimento.")].map(x => [x.edits, x.whole]), [[0, true]]);
});
test('the repeal of a whole act weighs one, exact only if every article is', () => {
  const u = (article: string, status: Unit['status']): Unit => ({ act: 'a', target: 't', annex: '', article, date: '', kind: 'edit', ordered: 0, listed: 0, whole: true, status, flagged: status === 'wrong-flagged', reasons: [] });
  const t = (...units: Unit[]) => totals([{ act: 'a', start: { date: '', why: '', doubts: [] }, units, left: {} }]);
  assert.deepEqual([t(u('1', 'exact'), u('2', 'exact'))].map(x => [x.edits, x.exact]), [[1, 1]]);
  assert.deepEqual([t(u('1', 'exact'), u('2', 'wrong-flagged'))].map(x => [x.edits, x.exact, x.flagged]), [[1, 0, 1]]);
});
test('an editor\'s comma is told apart only where no edit was made', () => {
  assert.equal(editorOnly('La nave, parte. Il molo chiude.', 'La nave, parte. Il molo apre.', 'La nave parte. Il molo apre.'), true);
  assert.equal(editorOnly('La nave parte. Il molo chiude.', 'La nave parte. Il molo apre.', 'La nave parte. Il molo, apre.'), false);
  assert.equal(editorOnly('La nave parte.', 'La nave parte.', 'La nave arriva.'), false);
});

const decree = act('decreto.legge', [art('4', ['1. Le lampade sono verdi.', '2. I fari sono bianchi.'])]);
test('an edit from a comma that only the conversion added is told apart', () => {
  const n = readNote("ha disposto (con l'art. 4, comma 1) la modifica dell'art. 9; (con l'art. 4, comma 2-bis) la modifica dell'art. 9; (con l'art. 4-ter, comma 1) la modifica dell'art. 9; (con l'art. 4, comma 3) la modifica dell'art. 9.", decree);
  assert.deepEqual([n.edits, n.added], [4, 3]);
  assert.equal(readNote("ha disposto (con l'art. 4, comma 2-bis) la modifica dell'art. 9.").added, 0);
});
test('an edit that waits for the conversion law gets its day once that law is published', () => {
  const dl: Act = { ...act('decreto.legge', [
    art('1', ["1. A decorrere dalla data di entrata in vigore della legge di conversione del presente decreto, all'articolo 3 della legge 7 marzo 1987, n. 900, le parole: «lampade verdi» sono sostituite dalle seguenti: «lampade rosse»."]),
    art('2', ['1. Il presente decreto entra in vigore il giorno successivo a quello della sua pubblicazione nella Gazzetta Ufficiale.'])]), published: '2019-03-01' };
  const es = readEdits(dl).filter(e => e.op), before = datesOf(dl, es).dates[0]!, after = datesOf(dl, es, [], undefined, { published: '2019-04-20', inForce: '2019-04-21' }).dates[0]!;
  assert.equal(es.length, 1);
  assert.ok(before.pending); assert.equal(before.date, '2019-03-02');
  assert.equal(after.pending, undefined); assert.deepEqual([after.date, after.applies], ['2019-04-21', undefined]);
});
test('a conversion whose sentence was lost is known by its title; a mention of one is no conversion', () => {
  const last = art('1', ['2. La presente legge entra in vigore il giorno successivo a quello della sua pubblicazione.']);
  const lost: Act = { ...act('legge', [last]), title: 'LEGGE Conversione in legge, con modificazioni, del decreto-legge 3 marzo 2019, n. 900, recante misure sui fari.' };
  assert.deepEqual([conversionOf(lost)?.urn, conversionOf(lost)?.amended], ['urn:nir:stato:decreto.legge:2019-03-03;900', true]);
  const other: Act = { ...act('decreto.legislativo', [art('1', ["1. Restano fermi i fari di cui al decreto-legge 3 marzo 2019, n. 900, che e' convertito in legge."])]), type: 'decreto.legislativo', published: '2019-05-01' };
  assert.equal(entryIntoForce(other).date, '2019-05-16');
});

const one = (raw: string[], ...annex: string[]) => { const r = convert(act('decreto.legge', [art('1', raw)]), readConversion(law(...annex), URN)); return { text: canon(r.act.articles[0]), doubts: r.log.flatMap(l => l.doubts), ids: r.act.articles.map(a => a.id) }; };
const NEW = ["1. Alla legge 3 marzo 2010, n. 77, sono apportate le seguenti modificazioni:", "a) all'articolo 3, dopo il comma 2 e' inserito il seguente:", '«2-bis. Le boe sono rosse. Le reti sono blu.»;', 'b) l\'articolo 9 e\' abrogato.', '2. Le boe restano a mare.'];
test('a place named later in the annex may be inside the law quoted, or outside it', () => {
  const r = one(NEW, "All'articolo 1: al comma 1, lettera a), capoverso 2-bis, la parola: «rosse» e' sostituita dalla seguente: «gialle»; al secondo periodo, la parola: «blu» e' sostituita dalla seguente: «nere»; al comma 2, la parola: «mare» e' sostituita dalla seguente: «terra».");
  assert.match(r.text, /boe sono gialle\. Le reti sono nere\./); assert.match(r.text, /2\. Le boe restano a terra/); assert.deepEqual(r.doubts, []);
});
test('letters put before the first one, and the comma that is suppressed', () => {
  const r = one(NEW, "All'articolo 1: al comma 1, alla lettera a) e' premessa la seguente: «0a) all'articolo 2, la parola: "+'"molo" e\' soppressa'+"»; al comma 2, dopo le parole: «Le boe» e' inserito il seguente segno d'interpunzione: «,».");
  assert.match(r.text, /modificazioni: 0a\) all'articolo 2/); assert.match(r.text, /2\. Le boe, restano/);
  const c = one(['1. I fari, accesi, sono verdi, e alti.'], "All'articolo 1: al comma 1, dopo la parola: «verdi» e' soppressa la virgola.");
  assert.match(c.text, /1\. I fari, accesi, sono verdi e alti\./);
});
test('new articles printed after a mark closed too soon are not lost', () => {
  const r = one(['1. I fari sono accesi.'], "Dopo l'articolo 1 sono inseriti i seguenti: «Art. 1-bis (Boe). - 1. Le boe sono rosse». Art. 1-ter (Reti). - 1. Le reti sono blu».");
  assert.deepEqual(r.ids, ['1', '1-bis', '1-ter']); assert.match(r.doubts.join(), /posto sbagliato/);
  const p = one(['1. I fari sono accesi.'], "Dopo l'articolo 1 e' inserito il seguente: «Art. 1-bis (Boe). - 1. Le boe sono rosse, d'intesa con il porto». 2. Le reti sono blu».");
  assert.deepEqual(p.ids, ['1', '1-bis']); assert.match(p.doubts.join(), /posto sbagliato/);
});
test('a whole article quoted inside a new one is not an article of the decree-law', () => {
  const r = one(['1. I fari sono accesi.'], "Dopo l'articolo 1 e' inserito il seguente: «Art. 1-bis (Boe). - 1. Dopo l'articolo 5 della legge 3 marzo 2010, n. 77, e' inserito il seguente: "+'"Art. 5-bis (Reti). - 1. Le reti sono blu."'+"».");
  assert.deepEqual(r.ids, ['1', '1-bis']); assert.deepEqual(r.doubts, []);
});
test('a straight mark left alone in the new text stands for the decree-law\'s own mark', () => {
  const r = one(["1. All'articolo 3 della legge 3 marzo 2010, n. 77, le parole: «dieci navi» sono sostituite dalle seguenti: «venti navi»."], `All'articolo 1: al comma 1, le parole: «dieci navi" sono sostituite» sono sostituite dalle seguenti: «dieci grandi navi" sono sostituite».`);
  assert.match(r.text, /«dieci grandi navi» sono sostituite/); assert.match(r.doubts.join(), /scritte come quelle/);
});
test('a paragraph without a number is not the unit that holds it', () => {
  const r = one(["1. All'articolo 3 della legge 3 marzo 2010, n. 77, sono apportate le seguenti modificazioni:", "a) dopo il secondo comma sono aggiunti i seguenti:", '«Le boe sono rosse.', 'Le reti sono blu.»;', "b) il quarto comma e' abrogato."], "All'articolo 1: al comma 1, lettera a), il primo capoverso e' soppresso.");
  assert.match(r.text, /a\) dopo il secondo comma/); assert.match(r.text, /Le reti sono blu/); assert.doesNotMatch(r.text, /Le boe sono rosse/);
});
test('the first text stands in for paragraphs the later export has lost', () => {
  const first = act('decreto.legge', [art('1', ['1. Uno.', '2. Due.', '3. Tre.'])]), later = act('decreto.legge', [art('1', ['1. Uno.', '3. Tre.'])]);
  assert.match(canon(eve(later, first).articles[0]), /2\. Due\./);
  assert.equal(eve(undefined, first), first);
});
test('a change is carried into a paragraph that another act changed too, and a clash is told', () => {
  const own = art('4', ['1. Le navi sono dieci e pagano un euro.', '2. Due.']), now = art('4', ['1. Le navi grandi sono dieci e pagano un euro.', '2. Due.']);
  const a = carry(own, now, art('4', ['1. Le navi sono dieci e pagano due euro.', '2. Due.']));
  assert.deepEqual([canon(a.article), a.clash], ['1. Le navi grandi sono dieci e pagano due euro. 2. Due.', []]);
  const b = carry(own, art('4', ['1. Le navi sono dieci e pagano tre euro.', '2. Due.']), art('4', ['1. Le navi sono dieci e pagano due euro.', '2. Due.']));
  assert.match(b.clash.join(), /^comma 1/);
});
test('intake: a conversion law gives its changes to the decree-law, from an annex printed line by line', () => {
  const l = law("All'articolo 2:", 'al comma 1:', "alla lettera a), le parole: «venti navi» sono sostituite dalle seguenti: «trenta navi»;", "dopo l'articolo 2 e' inserito il seguente:", '«Art. 2-bis (Boe). - 1. Le boe sono rosse».');
  const g = l.articles[1]!; g.raw = [g.raw[0]!, 'MODIFICAZIONI APPORTATE IN SEDE DI CONVERSIONE AL DECRETO-LEGGE 1', 'FEBBRAIO 2021, N. 9', ...g.raw.slice(2)];
  const r = readAct({} as Entry, l, []);
  assert.equal(r.converts, URN); assert.deepEqual(r.edits.filter(e => e.at).map(e => e.article), ['2', '2-bis']);
  assert.match(r.doubts.join(), /da ricalcolare/); assert.doesNotMatch(r.doubts.join(), /non lette/);
});

test('words added after a quotation that ends the clause raise a doubt', () => {
  const r = one(["1. All'articolo 3 della legge 3 marzo 2010, n. 77, il comma 2 e' sostituito dal seguente: «2. Le boe sono rosse.»."], "All'articolo 1: al comma 1 sono aggiunte, in fine, le seguenti parole: «Le reti sono blu.».");
  assert.match(r.doubts.join(), /dopo una citazione/);
});
test('a doubt on one comma of the decree-law does not reach the laws changed by another', () => {
  const l = law("All'articolo 1: al comma 1, le parole: «rosa e» sono soppresse; al comma 2, le parole: «gialle» sono sostituite dalle seguenti: «nere».");
  const d = act('decreto.legge', [art('1', ["1. All'articolo 3 della legge 3 marzo 2010, n. 77, la parola: «rosse» e' sostituita dalla seguente: «verdi».", "2. All'articolo 4 della legge 3 marzo 2010, n. 77, la parola: «rosse» e' sostituita dalla seguente: «gialle»."])]);
  const t = turns(d, convert(d, readConversion(l, URN)));
  assert.deepEqual(t.map(x => [x.id, x.altered, x.doubts.length]), [['3', false, 1], ['4', true, 0]]);
});
