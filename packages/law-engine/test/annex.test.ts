import assert from 'node:assert/strict';
import { test } from 'node:test';
import { annexKey, annexNodes, findAnnex, findArticle } from '../src/annex.ts';
import { parseAkn } from '../src/akn.ts';
import { applyAll } from '../src/apply.ts';
import { canon } from '../src/compare.ts';
import { readEdits } from '../src/directives.ts';
import { buildTree } from '../src/structure.ts';
import type { Article } from '../src/model.ts';

const annex = (name: string, raw: string[]): Article => ({ annex: name, id: annexKey(name), label: '', nodes: annexNodes(raw), raw, notes: [] });
const article = (id: string, raw: string[], book = ''): Article => ({ annex: book, id, label: '', nodes: buildTree(raw), raw, notes: [] });
function amend(before: Article, instruction: string[], own: Article[] = []) {
  const edits = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [article('1', instruction), ...own] });
  const r = applyAll(before, edits);
  return { edits, text: canon(r.article), doubts: r.edits.flatMap(e => e.doubts) };
}
const LAW = 'della legge 1 marzo 2010, n. 99';
const A2 = annex('Parte II - Allegato IV', ['ALLEGATO IV', '7) Mulini:', 'a) ad acqua;', 'b) a vento.', '8) Forni:', 'a) a legna;', 'b) a gas.', '8-bis) Fornaci.', '9) Altro.']);

test('titles, the editors\' names and instructions give one name', () => {
  assert.equal(annexKey('Parte II - Allegato IV bis'), 'parte-ii/allegato-iv-bis');
  assert.equal(annexKey('parte-ii - allegato-iv-bis'), 'parte-ii/allegato-iv-bis');
  assert.equal(annexKey('Allegati-Allegato 3'), 'allegato-3');
  assert.equal(annexKey('Allegato n.1'), 'allegato-1');
  assert.equal(annexKey('Tariffa Parte I Atti da registrare'), 'parte-i/tariffa');
});
test('an annex is found under a looser name only when one alone fits', () => {
  const all = [annex('Allegato I', []), annex('Allegato II', []), annex('Parte II - Allegato III', []), annex('Parte III - Allegato III', [])];
  assert.equal(findAnnex(all, 'allegato-2').article?.annex, 'Allegato II');
  assert.match(findAnnex(all, 'allegato-iii').doubt!, /piu' allegati/);
  assert.match(findAnnex(all, 'allegato-ix').doubt!, /non trovato/);
});
test('an article number shared by an act and its code is not guessed', () => {
  const all = [article('2', ['Entra in vigore subito.']), article('2', ['Norma.'], 'CODICE DEI MULINI')];
  assert.equal(findArticle(all, 'codice dei mulini', '2').article, all[1]);
  assert.match(findArticle(all, '', '2').doubt!, /allegato/);
});
test('a code printed in an annex is found by its name', () => {
  const all = [article('2', ['Entra in vigore subito.']), article('2', ['Norma.'], 'Allegato 1 Codice dei mulini'), article('2', ['Altra.'], 'Allegato 2 Norme di attuazione')];
  assert.equal(findArticle(all, 'CODICE', '2').article, all[1]);
  assert.equal(findArticle(all, 'NORME', '2').article, all[2]);
  assert.equal(findArticle(all, 'allegato-1', '2').article, all[1]);
});
test('repealing some tables of an act leaves the rest of the act alone', () => {
  const [e] = amend(annex('Tabella C', ['TABELLA C', '1) pane.']), ["1. Al decreto legislativo 1 marzo 2010, n. 99, le tabelle C e D sono abrogate."]).edits;
  assert.equal(e!.article, 'tabella-c');
});
test('"allegato tecnico" is not an annex numbered "te"', () => assert.equal(annexKey('Allegato tecnico').includes('-te'), false));
test('an article of rules printed in an annex, named with the annex after it', () => {
  const r = amend(article('1', ['1. Norma vecchia.'], 'Allegato 2 Norme di attuazione'), ["1. All'articolo 1, comma 1, delle norme di attuazione, di cui all'allegato 2 del decreto legislativo 1 marzo 2010, n. 99, la parola «vecchia» e' sostituita dalla seguente: «nuova»."]);
  assert.equal(r.edits[0]!.article, '1'); assert.equal(r.edits[0]!.target?.annex, 'allegato-2');
  assert.match(r.text, /Norma nuova/);
});
test('a tariff filed as "Allegato A" is found by what it calls itself', () => {
  const all = [article('3', ['1. Norma.']), article('3', ['Articolo della tariffa 3', 'Pane: euro 1.'], 'Allegato A'), article('3', ['Atti esenti.'], 'Allegato B')];
  assert.equal(findArticle(all, 'tariffa', '3').article, all[1]);
  assert.match(findArticle(all, 'prospetto', '3').doubt!, /non trovato/);
});
test('a table to be worked out from quantities is handed to a person', () => {
  const r = amend(A2, ["1. La dotazione organica di cui alla tabella A allegata al decreto legislativo 1 marzo 2010, n. 99, e' incrementata di cinque unita'."]);
  assert.equal(r.edits[0]!.article, 'tabella-a');
  assert.match(r.edits[0]!.doubts.join(), /ricalcolare/);
});
test('an act repealed but still applied for a time is flagged', () => {
  const r = amend(article('1', ['1. Norma.']), ["1. La legge 1 marzo 2010, n. 99, e' abrogata.", '2. Gli uffici istituiti dalla legge 1 marzo 2010, n. 99, continuano ad operare fino al loro riordino.']);
  assert.match(r.doubts.join(), /transitoria/);
});
test('a point is added after the one named, not after its letters', () => {
  const r = amend(A2, [`1. All'allegato IV alla parte seconda ${LAW}, dopo il punto 8) e' inserito il seguente: «8.1) Forni elettrici.».`]);
  assert.equal(r.edits[0]!.article, 'parte-ii/allegato-iv');
  assert.match(r.text, /b\) a gas\. 8\.1\) Forni elettrici\. 8-bis\) Fornaci\./);
  assert.deepEqual(r.doubts, []);
});
test('letters are looked for inside the point that owns them', () => {
  const r = amend(A2, [`1. Alla parte seconda ${LAW}, sono apportate le seguenti modificazioni:`, "a) al punto 8 dell'Allegato IV, dopo la lettera a), e' inserita la seguente: «a-bis) a carbone;»;", "b) all'Allegato IV, il punto 7) e' soppresso."]);
  assert.match(r.text, /a\) a legna; a-bis\) a carbone; b\) a gas/);
  assert.match(r.text, /7\) \[PUNTO ABROGATO\] 8\)/);
});
test('a letter that several points have is flagged when no point is named', () => {
  const r = amend(A2, [`1. All'allegato IV alla parte seconda ${LAW}, la lettera b) e' soppressa.`]);
  assert.match(r.doubts.join(), /piu' volte/);
});
test('parts inside a table limit the search', () => {
  const t = annex('Tabella A', ['TABELLA A', 'PARTE I Beni', '1) pane;', '2) sale.', 'PARTE II Servizi', '1) trasporti;', '2) teatri.']);
  const r = amend(t, [`1. Alla tabella A, parte II, allegata alla legge 1 marzo 2010, n. 99, il numero 1) e' sostituito dal seguente: «1) trasporti urbani;».`]);
  assert.match(r.text, /1\) pane; 2\) sale\. PARTE II Servizi 1\) trasporti urbani; 2\) teatri/);
  assert.deepEqual(r.doubts, []);
});
test('words split by a printed table are flagged', () => {
  const t = annex('Tabella A', ['TABELLA A', '| Forni a | euro 10 | | legna | |']);
  const r = amend(t, [`1. Alla tabella A allegata alla legge 1 marzo 2010, n. 99, le parole: «Forni a legna» sono sostituite dalle seguenti: «Forni».`]);
  assert.match(r.doubts.join(), /tabella/);
});
test('a whole annex comes from the one the act prints', () => {
  const own = annex('Allegato 1', ['Allegato 1 (articolo 1)', '«Allegato IV-bis', '1) Dighe.', '»']);
  const r = amend(undefined as unknown as Article, [`1. Dopo l'allegato IV ${LAW} e' aggiunto l'allegato IV-bis, di cui all'allegato 1 al presente decreto.`], [own]);
  assert.equal(r.edits[0]!.article, 'allegato-iv-bis');
  assert.equal(r.text, 'Allegato IV-bis 1) Dighe.');
  assert.deepEqual(r.doubts, []);
});
test('an annex published as a picture is left to a person', () => {
  const own = annex('Allegato 1', ['Allegato 1', 'Parte di provvedimento in formato grafico']);
  const r = amend(annex('Tabella A', ['TABELLA A', '1) pane.']), ["1. La tabella A allegata alla legge 1 marzo 2010, n. 99, e' sostituita dalla tabella di cui all'allegato 1 al presente decreto."], [own]);
  assert.match(r.doubts.join(), /immagine/);
});
test('an act that drops its own annex later amends no other act', () => {
  const r = amend(A2, ["1. In sede di prima applicazione, l'allegato IV e' abrogato a decorrere dalla data di entrata in vigore di un regolamento adottato ai sensi della legge 1 marzo 2010, n. 99."]);
  assert.deepEqual(r.edits.filter(e => e.target), []);
});
test('the editors\' placeholder for a repealed annex or part is not law', () => {
  const said = (...ls: string[]) => canon(annex('Tabella C', ls));
  assert.equal(said('Tabella C', '[TABELLA ABROGATA DALLA L. 1 MARZO 2010, N. 99]'), said('Tabella C', '[TABELLA ABROGATA]'));
  assert.equal(said('Tabella C', '1) VOCE SOPPRESSA DALLA L. 1 MARZO 2010, N. 99', '2) sale.'), said('Tabella C', '1) VOCE SOPPRESSA', '2) sale.'));
  // Words of the law about something repealed stay.
  assert.notEqual(said('Tabella C', 'la tabella abrogata dalla legge resta'), said('Tabella C', 'la tabella resta'));
});
test('an annex repealed with its act is flagged when its printed heading differs from its name', () => {
  const order = ["1. La legge 1 marzo 2010, n. 99, e' abrogata."];
  const gone = (first: string) => { const [e] = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [article('1', order)] });
    return applyAll(annex('Allegato I', [first, '1) Dighe.']), [{ ...e!, article: 'allegato-i' }]).edits.flatMap(x => x.doubts).join(); };
  assert.equal(gone('Allegato I'), '');
  assert.match(gone('ALLEGATO I'), /intestazione/);
});
test('an article of an approved text is known by its document name, spaced or not', () => {
  const doc = (name: string) => `<akomaNtoso><act><meta/><body/><attachments><attachment><doc name="${name}"><mainBody><paragraph><content><p> Art. 2. \n Organi del registro \n ((1. Il gestore nomina: \n a) il custode; \n b) il revisore.)) </p></content></paragraph></mainBody></doc></attachment></attachments></act></akomaNtoso>`;
  for (const name of ['Regolamento del registro-art. 2', 'Regolamento del registro - Art. 2']) {
    const [a] = parseAkn(doc(name)).articles;
    assert.deepEqual([a!.id, a!.nodes.map(n => n.kind)], ['2', ['rubric', 'comma']]);
  }
});
