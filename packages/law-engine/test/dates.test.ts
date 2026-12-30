import assert from 'node:assert/strict';
import { test } from 'node:test';
import { addMonths, dayAt, editDate, entryIntoForce, readWhen, timetable } from '../src/dates.ts';
import { readEdits } from '../src/directives.ts';
import { datesOf, lastDayWritten } from '../src/later.ts';
import type { Act, Article } from '../src/model.ts';
import { readRefs } from '../src/refs.ts';
import { buildTree } from '../src/structure.ts';

const art = (id: string, ...raw: string[]): Article => ({ annex: '', id, label: '', nodes: buildTree(raw), raw, notes: [] });
const act = (published: string, articles: Article[], urn = 'urn:nir:stato:legge:2021-03-01;900'): Act => ({ urn, type: 'legge', title: '', published, closing: '', articles });
const when = (a: Act) => { const t = timetable(a); return readEdits(a).map(e => ({ ...editDate(t, e), article: e.article })); };
const SWAP = (n: number) => `1. All'articolo ${n} della legge 1 marzo 2010, n. 99, le parole: «il nome» sono sostituite dalle seguenti: «il cognome».`;
const base = { published: '2021-03-10', inForce: '2021-03-25' };

test('entry into force: stated, default, and never from the title', () => {
  const at = (s: string) => entryIntoForce(act('2021-03-10', [art('1', '1. Norma.'), art('2', s)])).date;
  assert.equal(at('1. Il presente decreto entra in vigore il giorno successivo alla sua pubblicazione nella Gazzetta Ufficiale.'), '2021-03-11');
  assert.equal(at('1. La presente legge, salvo quanto diversamente previsto, entra in vigore il 1° aprile 2021.'), '2021-04-01');
  assert.equal(at('1. Il presente codice entra in vigore, con i relativi allegati, il 1° giugno 2021.'), '2021-06-01');
  assert.equal(at('1. Il registro entra in vigore il 1° giugno 2021.'), '2021-03-25');
  const a = act('2021-03-10', [art('1', '1. Norma.')]); a.title = 'Entrata in vigore del provvedimento: 01/01/2022';
  assert.equal(entryIntoForce(a).date, '2021-03-25');
});
test('one article may enter into force before the rest', () => {
  const s = entryIntoForce(act('2021-03-10', [art('9', "1. Il presente decreto entra in vigore il 1° settembre 2021, ad eccezione degli articoli 2 e 3, che entrano in vigore il giorno successivo a quello della pubblicazione.")]));
  assert.equal(s.date, '2021-09-01');
});
test('relative dates', () => {
  const d = (s: string) => readWhen(s, base)?.date;
  assert.equal(d('dal sessantesimo giorno successivo alla data di entrata in vigore del presente decreto'), '2021-05-24');
  assert.equal(d('dal primo giorno del mese successivo a quello di entrata in vigore della presente legge'), '2021-04-01');
  assert.equal(d('a decorrere dal primo giorno del secondo mese successivo alla data di pubblicazione del presente decreto'), '2021-05-01');
  assert.equal(d('decorsi sei mesi dalla data di entrata in vigore del presente decreto'), '2021-09-25');
  assert.equal(d('dal 1º gennaio 2022'), '2022-01-01');
  assert.equal(addMonths('2021-08-31', 6), '2022-02-28');
  const tax = readWhen("a decorrere dal periodo d'imposta successivo a quello in corso al 31 dicembre 2021", base)!;
  assert.deepEqual([tax.date, tax.tax], ['2022-01-01', true]);
});
test('a date that hangs on another event is not guessed', () => {
  for (const s of ['dalla data di entrata in vigore del decreto di cui al comma 3', "a decorrere dalla data dell'autorizzazione della Commissione europea",
    "dalla data di pubblicazione dell'avviso nel sito del Ministero", 'dalla data di entrata in vigore della legge di conversione del presente decreto']) {
    const w = readWhen(s, base)!;
    assert.equal(w.date, undefined, s); assert.ok(w.pending!.length > 20);
  }
});
test('references: ranges, lists and other acts', () => {
  const r = readRefs('Le disposizioni di cui agli articoli 3, comma 1, lettere da a) a d), 5 e 7-bis si applicano')[0]!;
  assert.deepEqual(r.scopes, [
    { article: { from: '3', to: '3' }, comma: { from: '1', to: '1' }, letter: { from: 'a', to: 'd' } },
    { article: { from: '5', to: '5' } }, { article: { from: '7-bis', to: '7-bis' } }]);
  assert.equal(readRefs("l'articolo 2 della legge 1 marzo 2010, n. 99, si applica")[0]!.foreign, 'urn:nir:stato:legge:2010-03-01;99');
});
test('words show from entry into force and apply later; a repeal shows on its own day', () => {
  const [a, b, c] = when(act('2021-03-10', [art('1', SWAP(5)), art('2', "1. L'articolo 7 della legge 1 marzo 2010, n. 99, e' abrogato."), art('3', SWAP(8)),
    art('4', '1. Le disposizioni di cui agli articoli 1 e 2 si applicano a decorrere dal 1° luglio 2021.')]));
  assert.deepEqual([a!.date, a!.applies], ['2021-03-25', '2021-07-01']);
  assert.equal(b!.date, '2021-07-01');
  assert.deepEqual([c!.date, c!.applies], ['2021-03-25', undefined]);
  assert.match(b!.why, /articoli 1 e 2 si applicano/);
});
test('a repeal list with its own date, and a date recalled', () => {
  const r = when(act('2021-03-10', [art('1', '1. A decorrere dal 1° gennaio 2022 sono abrogati:', "a) l'articolo 5 della legge 1 marzo 2010, n. 99;", "b) l'articolo 7 della legge 1 marzo 2010, n. 99.",
    "2. A decorrere dalla medesima data, l'articolo 9 della legge 1 marzo 2010, n. 99, e' abrogato.")]));
  assert.deepEqual(r.map(x => x.date), ['2022-01-01', '2022-01-01', '2022-01-01']);
});
test('a condition on an edit is quoted and marked', () => {
  const [a] = when(act('2021-03-10', [art('1', SWAP(5)), art('2', "1. Le disposizioni di cui all'articolo 1 si applicano dalla data di entrata in vigore del decreto di cui al comma 2.")]));
  assert.match(a!.pending!, /decreto di cui al comma 2/);
});
test('new law put into another act does not date this act', () => {
  const [a] = when(act('2021-03-10', [art('1', "1. All'articolo 5 della legge 1 marzo 2010, n. 99, e' aggiunto, in fine, il seguente periodo: «Le disposizioni del presente decreto si applicano a decorrere dal 1° luglio 2021.».")]));
  assert.equal(a!.applies, undefined);
});
test('a later act moves the date, only from the day it is published', () => {
  const a = act('2021-03-10', [art('1', "1. L'articolo 7 della legge 1 marzo 2010, n. 99, e' abrogato."), art('2', '1. Le disposizioni della presente legge hanno effetto a decorrere dal 30 giugno 2021.')]);
  const b = act('2021-05-20', [art('1', "1. All'articolo 2, comma 1, della legge 1 marzo 2021, n. 900, le parole: «30 giugno 2021» sono sostituite dalle seguenti: «31 dicembre 2021».")], 'urn:nir:stato:legge:2021-05-19;950');
  assert.equal(datesOf(a, readEdits(a)).dates[0]!.date, '2021-06-30');
  const d = datesOf(a, readEdits(a), [b]).dates[0]!;
  assert.equal(d.date, '2021-12-31'); assert.match(d.why, /legge 2021-05-19;950/);
  const late = { ...b, published: '2021-07-20' };
  assert.equal(datesOf(a, readEdits(a), [late]).dates[0]!.date, '2021-06-30');
});
test('a reference broken over two lines is read whole', () => {
  const [b] = when(act('2021-03-10', [art('1', SWAP(5)), art('2', '1. Le disposizioni di cui agli articoli 1 e 3, comma 1, lettere da', "a) a d), si applicano a decorrere dal 1° luglio 2021.")]));
  assert.equal(b!.applies, '2021-07-01');
});
test('a rule about another matter that only cites a comma does not date the act', () => {
  const [a] = when(act('2021-03-10', [art('1', SWAP(5)), art('2', "1. Per i gruppi che superano la soglia, il periodo di cinque anni di cui all'articolo 1, comma 1, decorre dal 31 dicembre 2021.")]));
  assert.equal(a!.applies, undefined);
});
test('the thirtieth day from publication', () => {
  const s = entryIntoForce(act('2021-03-10', [art('1', SWAP(5)), art('2', '1. La presente legge entra in vigore a decorrere dal trentesimo giorno dalla sua pubblicazione nella Gazzetta Ufficiale.')]));
  assert.equal(s.date, '2021-04-09');
});
test('a date fixed by another act is quoted, not guessed', () => {
  const s = entryIntoForce(act('2021-03-10', [art('1', SWAP(5)), art('2', "1. Il presente decreto entra in vigore alla data prevista dall'articolo 8, comma 1, della legge 1 marzo 2010, n. 99.")]));
  assert.match(s.doubts.join(), /data prevista dall'articolo 8/);
});
test('entry into force fixed by another act is looked up there', () => {
  const a = act('2021-03-10', [art('1', SWAP(5)), art('2', "1. Il presente decreto entra in vigore alla data prevista dall'articolo 8, comma 1, della legge 1 marzo 2010, n. 99.")]);
  const r = entryIntoForce(a).refers!;
  assert.deepEqual(r, { urn: 'urn:nir:stato:legge:2010-03-01;99', article: '8', comma: '1' });
  const other = act('2010-03-05', [art('8', '1. La presente legge entra in vigore il 15 maggio 2021.', '2. Le disposizioni di cui agli articoli 1 e 2 entrano in vigore il 1° giugno 2010.')], r.urn);
  const s = timetable(a, dayAt(other, r)).start;
  assert.equal(s.date, '2021-05-15'); assert.deepEqual(s.doubts, []); assert.match(s.why, /15 maggio 2021/);
});
test('without the text of the other act, the last date written there is used, with a doubt', () => {
  const r = { urn: 'urn:nir:stato:legge:2010-03-01;99', article: '8', comma: '1' };
  const mk = (to: string, n: number) => act(`2021-0${n}-01`, [art('4', `1. All'articolo 8, comma 1, della legge 1 marzo 2010, n. 99, le parole: «1° aprile 2021» sono sostituite dalle seguenti: «${to}».`)], `urn:nir:stato:legge:2021-0${n}-01;${n}`);
  const s = lastDayWritten(r, [mk('1° giugno 2021', 1), mk('15 luglio 2021', 2)])!;
  assert.equal(s.date, '2021-07-15'); assert.equal(s.doubts.length, 1);
  assert.equal(lastDayWritten(r, [mk('1° giugno 2021', 1), mk('data da fissare', 2)]), undefined); // the date was taken out
});
test('a repeal that opens with its own day is not dated by a rule on who benefits', () => {
  const [a] = when(act('2021-03-10', [art('1', "1. Dalla data di entrata in vigore del presente decreto e' abrogato l'articolo 7 della legge 1 marzo 2010, n. 99.", '2. Le disposizioni del presente articolo si applicano a partire dal periodo in cui e\' avvenuto il trasferimento.')]));
  assert.equal(a!.pending, undefined); assert.equal(a!.date, '2021-03-25');
});
test('a rule kept for the matters of the regions does not hold the whole act', () => {
  const [a] = when(act('2021-03-10', [art('1', "1. L'articolo 7 della legge 1 marzo 2010, n. 99, e' abrogato."), art('2', "1. Le disposizioni del presente decreto riguardanti ambiti di competenza delle regioni si applicano a decorrere dalla scadenza del termine per l'attuazione della direttiva.")]));
  assert.equal(a!.pending, undefined); assert.equal(a!.date, '2021-03-25');
  assert.equal(entryIntoForce(act('2021-03-10', [art('1', '1. Il presente decreto entra in vigore il giorno successivo alla sua pubblicazione in Gazzetta Ufficiale.')])).date, '2021-03-11');
});
test('the day on which the rules of this act take effect', () => {
  const list = art('1', '1. Dalla data in cui acquistano efficacia le norme del presente decreto sono abrogate le seguenti disposizioni:', "a) l'articolo 7 della legge 1 marzo 2010, n. 99.");
  assert.equal(when(act('2021-03-10', [list]))[0]!.date, '2021-03-25');
  assert.equal(when(act('2021-03-10', [list, art('2', '1. Le disposizioni del presente decreto hanno effetto a decorrere dal 1° luglio 2021.')]))[0]!.date, '2021-07-01');
});
