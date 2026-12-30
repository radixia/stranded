import assert from 'node:assert/strict';
import { test } from 'node:test';
import { merge } from '../src/merge.ts';

test('two changes to one text are both kept', () => {
  assert.deepEqual(merge('I fari sono accesi, al tramonto.', 'I fari rossi sono accesi, al tramonto.', 'I fari sono accesi, di notte.'), { text: 'I fari rossi sono accesi, di notte.', clash: [] });
  assert.deepEqual(merge('Uno.', 'Uno.', 'Due.'), { text: 'Due.', clash: [] });
});
test('on the same words the first text wins and what the other had is told', () => {
  assert.deepEqual(merge('Le navi sono dieci.', 'Le navi sono venti.', 'Le navi sono trenta.'), { text: 'Le navi sono venti.', clash: ['trenta'] });
});
test('words added at one place by both are all kept, and told', () => {
  assert.deepEqual(merge('a) boe; b) reti', 'a) boe; ami; b) reti', 'a) boe; remi; b) reti'), { text: 'a) boe; ami; remi; b) reti', clash: ['remi;'] });
  assert.equal(merge('Si paga un euro.', 'Si paga un euro a nave.', 'Si paga un euro al giorno.').text, 'Si paga un euro al giorno a nave.');
});
test('a mark typed differently is no clash', () => {
  assert.deepEqual(merge('Il porto apre.', 'Il porto apre alle sei.', 'Il porto apre'), { text: 'Il porto apre alle sei.', clash: [] });
});
test('spacing is that of the text in force, and full stops do not double', () => {
  assert.equal(merge('Il comma 1- bis vale.', 'Il comma 1- bis vale sempre.', 'Il comma 1-bis vale.').text, 'Il comma 1-bis vale sempre.');
  assert.equal(merge('Vale il decreto', 'Vale il decreto mio.', 'Vale il decreto.').text, 'Vale il decreto mio.');
});
