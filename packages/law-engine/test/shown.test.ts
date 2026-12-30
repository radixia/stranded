import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseAkn } from '../src/akn.ts';
import { applyAll } from '../src/apply.ts';
import { canon } from '../src/compare.ts';
import { readEdits } from '../src/directives.ts';
import type { Article } from '../src/model.ts';
import { asShown, type Quoted } from '../src/shown.ts';
import { article } from './amend.ts';

const ON = "All'articolo 5 della legge 1 marzo 2010, n. 99,";
const LAW = ['(Registro)', '1. Il gestore tiene il registro.', '2. Il registro contiene:', 'a) il nome del gestore;', 'b) la data;', '3. Restano ferme le altre norme.'];
function both(before: Article | undefined, instruction: string, article_ = '5') {
  const edits = readEdits({ urn: '', type: '', title: '', published: '2020-01-01', closing: '', articles: [article('1', [instruction])] }).filter(e => e.article === article_);
  const r = applyAll(before, edits);
  return { clean: canon(r.article), shown: canon(asShown(before, r.article, r.edits)), r, edits };
}
test('a new comma is shown with the full stop only if the act quotes it; the clean text always has it', () => {
  const out = both(article('5', LAW), `1. ${ON} dopo il comma 2 e' inserito il seguente: «2-bis. Il registro e' pubblico».`);
  assert.match(out.clean, /2-bis\. Il registro e' pubblico\. 3\./);
  assert.match(out.shown, /2-bis\. Il registro e' pubblico 3\. Restano ferme le altre norme\.$/);
  const held = both(article('5', LAW), `1. ${ON} dopo il comma 2 e' inserito il seguente: «2-bis. Il registro e' pubblico.».`);
  assert.equal(held.shown, held.clean);
});
test('words added at the end of a unit leave it its full stop', () => {
  const out = both(article('5', LAW), `1. ${ON} al comma 3 sono aggiunte, in fine, le seguenti parole: «di legge».`);
  assert.equal(out.shown, out.clean); assert.match(out.clean, /altre norme di legge\.$/);
});
test('the heading of a new article keeps the full stop of the quotation, in the shown text only', () => {
  const law = "Dopo l'articolo 5 della legge 1 marzo 2010, n. 99, e' inserito il seguente:";
  const out = both(undefined, `1. ${law} «Art. 5-bis (Sanzioni). - 1. Chi viola il registro e' punito».`, '5-bis');
  assert.equal(out.clean, "(Sanzioni) 1. Chi viola il registro e' punito."); assert.equal(out.shown, "(Sanzioni). 1. Chi viola il registro e' punito");
  assert.match(both(undefined, `1. ${law} «Art. 5-bis (Sanzioni) - 1. Chi viola il registro e' punito.».`, '5-bis').shown, /^\(Sanzioni\) 1\./);
});
const akn = (head: string, comma2: string) => parseAkn(`<akomaNtoso><act><body><article eId="art_5"><num>Art. 5.</num><heading>${head}</heading><paragraph eId="c1"><num>1.</num><content><p>Il gestore tiene il registro.</p></content></paragraph><paragraph eId="c2"><num/><content><p>${comma2}</p></content></paragraph></article></body></act></akomaNtoso>`).articles[0]!;
test('marks of an earlier act: gone with the next version when they mark new text, kept when they stand in old text', () => {
  const edit = `1. ${ON} al comma 1, la parola: «gestore» e' sostituita dalla seguente: «socio».`;
  assert.equal(both(akn('(( (Registro). ))', '((2. Testo nuovo))'), edit).shown, '(Registro) 1. Il socio tiene il registro. 2. Testo nuovo.');
  assert.equal(both(akn('(Registro).', '2. Testo nuovo.'), edit).shown, '(Registro). 1. Il socio tiene il registro. 2. Testo nuovo.');
  assert.equal(both(akn('Registro).', '2. Testo nuovo.'), edit).shown, 'Registro). 1. Il socio tiene il registro. 2. Testo nuovo.');
  assert.equal(both(akn('Registro).', '2. Testo nuovo.'), edit).clean, '(Registro) 1. Il socio tiene il registro. 2. Testo nuovo.');
});
test('a conversion that changes words inside a unit gives it back its full stop; one that ends it anew does not', () => {
  const was = article('5', ['(Registro)', "1. Il gestore tiene l'elenco pubblico dei beni e delle persone iscritte"]), e = both(article('5', ['(Registro)', '1. Vecchio.']), `1. ${ON} il comma 1 e' sostituito dal seguente: «1. Il socio tiene l'elenco pubblico dei beni e delle persone iscritte».`);
  const again = (before: Article): Quoted[] => e.r.edits.map(x => ({ ...x, again: true, before }));
  assert.match(canon(asShown(was, e.r.article, again(was))), /iscritte\.$/);
  assert.match(canon(asShown(article('5', ['(Registro)', "1. Il gestore tiene l'elenco"]), e.r.article, again(was))), /iscritte$/);
});
test('a paragraph without number gets its full stop', () => {
  const law = ['(Registro)', 'Chi tiene il registro ne risponde.'];
  const out = both(article('5', law), `1. ${ON} e' aggiunto, in fine, il seguente comma: «Il registro smarrito e' rifatto entro un mese dal gestore».`);
  assert.match(out.shown, /dal gestore\.$/); assert.equal(out.shown, out.clean);
});
test('codes hold a heading inside the text: its full stop outlives the marks', () => {
  const act = parseAkn('<akomaNtoso><act><body/><attachments><doc name="Codice di prova-art. 5"><mainBody><p>Art. 5.</p><p>(( (Registro). ))</p><p>((Il gestore tiene il registro.))</p></mainBody></doc></attachments></act></akomaNtoso>');
  const e = both(article('5', ['(Registro)', 'Il gestore tiene il registro.']), `1. ${ON} la parola: «gestore» e' sostituita dalla seguente: «socio».`).edits;
  const before = act.articles[0]!, r = applyAll(before, e);
  assert.equal(canon(r.article), '(Registro) Il socio tiene il registro.');
  assert.equal(canon(asShown(before, r.article, r.edits)), '(Registro). Il socio tiene il registro.');
});
