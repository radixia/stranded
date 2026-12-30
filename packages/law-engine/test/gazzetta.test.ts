import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { readEdits } from '../src/directives.ts';
import { CutoffError } from '../src/fetcher.ts';
import { buildAct, classify, Gazzetta, parseArchive, parseIndex, parseIssue, parsePart, readPart, toNormattiva, type Entry } from '../src/gazzetta.ts';
import { flat } from '../src/model.ts';
import { readAct } from '../src/intake.ts';

// Every text here is invented.
const centre = (s: string) => ' '.repeat(Math.floor((69 - s.length) / 2)) + s;
const page = (text: string, annex = '') => `<div class="prima_atto"><span class="aggiornamenti">\n ${annex && `(${annex})`}\n</span></div>
<span class="dettaglio_atto_testo"><pre>${text}</pre></div><pre class="rosso">AVVISO SUCCESSIVO</pre></span></body></html>`;
const item = (code: string, heading: string, title: string, extra = '') => `<span class="risultato"><a href="/atto/x?atto.dataPubblicazioneGazzetta=2021-03-04&atto.codiceRedazionale=${code}&elenco30giorni=false"><span class="data">
  ${heading}
 </span></a><a href="/atto/x?atto.dataPubblicazioneGazzetta=2021-03-04&atto.codiceRedazionale=${code}&elenco30giorni=false">${title} (${code})<span class="riferimento">${extra}</span><span class="pagina">Pag. 1</span></a></span>`;
const ENTRY: Entry = { date: '2021-03-04', code: '21X1', heading: 'LEGGE 1 marzo 2021, n. 9', title: 'Prova', section: '', issuer: '', supplement: '',
  type: 'legge', urn: 'urn:nir:stato:legge:2021-03-01;9', priority: 'high' };

test('final accents become apostrophes, as Normattiva prints them', () => {
  assert.equal(toNormattiva('È vietata perché la società può; CITTÀ'), "E' vietata perche' la societa' puo'; CITTA'");
  assert.equal(toNormattiva('l’ufficio “unico”'), "l'ufficio \"unico\"");
  assert.equal(toNormattiva('e\u0300 cosi\u0300'), "e' cosi'");
});
test('foreign letters, inner accents and signs are left alone', () => {
  for (const s of ['Südtirol', 'Ibáñez', "1° marzo", 'n. 3ª', '«a» ≥ 5 €']) assert.equal(toNormattiva(s), s);
});
test('the converter changes nothing the second time', () => {
  const once = toNormattiva('Qualità è “più” dell’altra.');
  assert.equal(toNormattiva(once), once);
  assert.equal(toNormattiva("''abc'' e'"), "''abc'' e'");
});
test('finds the issue number of a date, once for each issue', () => {
  const a = (d: string, n: number) => `<a href="/gazzetta/serie_generale/caricaDettaglio?dataPubblicazioneGazzetta=${d}&numeroGazzetta=${n}" class="elenco_gazzette">x</a>`;
  assert.deepEqual(parseArchive(a('2021-03-04', 54) + a('2021-03-03', 53) + a('2021-03-04', 54)).map(i => `${i.date} ${i.number}`), ['2021-03-03 53', '2021-03-04 54']);
});
test('an issue keeps what can amend law, with supplements, and sets corrections apart', () => {
  const html = `<span class="rubrica"> LEGGI</span>${item('21X1', 'LEGGE 1 marzo 2021, n. 9', 'Norme sui pozzi.')}
   <span class="rubrica">DECRETI</span><span class="emettitore">MINISTERO DELLA GIUSTIZIA</span>${item('21X2', 'DECRETO 2 marzo 2021, n. 10', 'Regole.')}
   ${item('21X3', 'DECRETO 2 marzo 2021', 'Nomina.')}<span class="emettitore">AGENZIA DEI POZZI</span>${item('21X4', 'DETERMINA 2 marzo 2021', 'Altro.')}
   <span class="rubrica">RETTIFICHE</span>${item('21X5', 'AVVISO DI RETTIFICA', 'Correzione.')}
   <span class="rubrica">SUPPLEMENTI ORDINARI</span>${item('21X6', 'DECRETO LEGISLATIVO 3 marzo 2021, n. 11', 'Codice dei pozzi.', '(Suppl. Ordinario n. 12)')}</div>`;
  const i = parseIssue(html, { date: '2021-03-04', number: '54' });
  assert.deepEqual(i.acts.map(a => [a.urn, a.priority, a.supplement]), [
    ['urn:nir:stato:legge:2021-03-01;9', 'high', ''],
    ['urn:nir:ministero.giustizia:decreto:2021-03-02;10', 'low', ''],
    ['urn:nir:ministero.giustizia:decreto:2021-03-02', 'low', ''],
    ['urn:nir:stato:decreto.legislativo:2021-03-03;11', 'high', '12']]);
  assert.equal(i.skipped, 1);
  assert.equal(i.corrections.length, 1);
  assert.equal(i.acts[0]!.title, 'Norme sui pozzi. (21X1)');
});
test('types of act', () => {
  assert.equal(classify('DECRETO-LEGGE 5 marzo 2021, n. 12', '')!.type, 'decreto.legge');
  assert.equal(classify('LEGGE COSTITUZIONALE 5 marzo 2021, n. 1', '')!.type, 'legge.costituzionale');
  assert.equal(classify('DECRETO DEL PRESIDENTE DELLA REPUBBLICA 5 marzo 2021', '')!.priority, 'low');
  assert.equal(classify('DECRETO 5 marzo 2021', "UNIVERSITA' DEI POZZI"), undefined);
  assert.equal(classify('TESTO COORDINATO DEL DECRETO-LEGGE 5 marzo 2021, n. 12', ''), undefined);
});
test('refuses a page that is not the original text', () => {
  const a = (v: number) => `<a href="/atto/serie_generale/caricaArticolo?art.versione=${v}&art.flagTipoArticolo=0&art.idArticolo=1#art" target="mainFrame">1</a>`;
  assert.equal(parseIndex(a(1)).length, 1);
  assert.throws(() => parseIndex(a(2)), /not an original/);
});
test('undoes the printed page: heading, wrapped lines, letters, closing', () => {
  const text = [centre('IL PRESIDENTE'), '  Visto l\'articolo 7;', centre('Art. 2'), 'Regole   per   il   gestore   dei  pozzi  comunali  e  per  il  relativo', centre('registro'),
    '  1. Il gestore tiene  il  registro  dei  pozzi  di  cui  al  comma', '3 e lo pubblica: ', '    a) ogni mese;', '    b) su richiesta, ai sensi della lettera', 'a) della legge. ',
    '  2. Il registro è pubblico. ', '  Il presente decreto, munito del sigillo dello Stato, sara\' inserito.', '  Dato a Roma'].join('\n');
  const { annex, text: t } = parsePart(page(text));
  const r = readPart(annex, t);
  assert.equal(r.article!.id, '2');
  assert.deepEqual(r.article!.raw, ['Regole per il gestore dei pozzi comunali e per il relativo registro',
    '1. Il gestore tiene il registro dei pozzi di cui al comma 3 e lo pubblica:', 'a) ogni mese;', 'b) su richiesta, ai sensi della lettera a) della legge.', "2. Il registro e' pubblico."]);
  assert.match(r.closing, /^Il presente decreto, munito/);
  assert.doesNotMatch(flat(r.article!), /SUCCESSIVO/);
});
test('reading notes under an article are not law', () => {
  const r = readPart('', [centre('Art. 1'), '  1. Il pozzo e\' chiuso. ', '', '          N O T E', '          Note all\'art. 1:', '              - Si riporta il testo.'].join('\n'));
  assert.deepEqual(r.article!.raw, ["1. Il pozzo e' chiuso."]);
});
test('edits are read from the Gazzetta text, and annexes that amend are flagged', () => {
  const parts = [[centre('Art. 1'), '  1. All\'articolo 5 della legge 1 marzo 2010, n. 99, sono  apportate  le', 'seguenti modificazioni: ',
    '    a) al comma 1, le parole: «il  nome»  sono  sostituite  dalle', 'seguenti: «la società»; ', '    b) dopo il comma 1 è inserito il seguente: ',
    '  «1-bis. Il registro è pubblico. ', '  1-ter. Il registro è gratuito.». '].join('\n')].map(t => parsePart(page(t)));
  parts.push(parsePart(page([centre('Allegato'), "  All'articolo 1, le parole: «x» sono soppresse."].join('\n'), 'Allegato')));
  const { act, doubts } = buildAct(ENTRY, parts);
  assert.deepEqual(doubts, ['formula finale non trovata: il testo potrebbe essere incompleto']);
  const edits = readEdits(act);
  assert.equal(edits.length, 2);
  assert.deepEqual(edits.map(e => [e.target!.urn, e.article]), [['urn:nir:stato:legge:2010-03-01;99', '5'], ['urn:nir:stato:legge:2010-03-01;99', '5']]);
  assert.equal((edits[0]!.op as { text: string }).text, "la societa'");
  assert.equal((edits[1]!.op as { text: string }).text, "1-bis. Il registro e' pubblico.\n1-ter. Il registro e' gratuito.");
  const r = readAct(ENTRY, act, doubts);
  assert.equal(r.start!.date, '2021-03-19');
  assert.deepEqual(r.targets, [{ urn: 'urn:nir:stato:legge:2010-03-01;99', annex: '', articles: ['5'], edits: 2 }]);
  assert.match(r.doubts.join(), /allegato con possibili modifiche non lette/);
});
test('a drawn table is read cell by cell and flagged', () => {
  const text = [centre('Art. 1'), '  1. Le quote sono: ', ' +-----------+-------+', ' |Pozzo      |Quota  |', ' +===========+=======+', ' |Pozzo molto|10 per |', ' |grande     |cento  |', ' +-----------+-------+', '  2. Fine. ', '  Data a Roma, addi\' 1 marzo'].join('\n');
  const r = buildAct(ENTRY, [{ annex: '', text }]);
  assert.deepEqual(r.act.articles[0]!.raw, ['1. Le quote sono: Pozzo Quota Pozzo molto grande 10 per cento', '2. Fine.']);
  assert.deepEqual(r.doubts, ['tabella da controllare: articolo 1']);
});
test('an annex that quotes an article keeps what comes before it', () => {
  const r = readPart('Allegato', [centre('Allegato'), '  All\'articolo 1, le parole: «x» sono soppresse. ', '  Dopo l\'articolo 6 e\' inserito il seguente: ', '      Art. 7 (Pozzi). - 1. Testo. '].join('\n'));
  assert.match(flat(r.article!), /^Allegato All'articolo 1, .*Art\. 7 \(Pozzi\)\. - 1\. Testo\.$/);
  assert.equal(readPart('Allegato 1-art. 2', [centre('Articolo 2'), '1. Testo.'].join('\n')).article!.id, '2');
});
test('words on the line of the article number keep their place', () => {
  const art = (l: string, ...more: string[]) => readPart('Allegato', [centre(l), ...more].join('\n')).article!.raw;
  assert.deepEqual(art('Art. 7-bis (Norme sui', 'pozzi grandi). - 1. Il pozzo e\' chiuso. '), ["(Norme sui pozzi grandi). - 1. Il pozzo e' chiuso."]);
  assert.deepEqual(art('Articolo 3 - Pozzi', '  1. Il pozzo e\' chiuso. '), ['- Pozzi', "1. Il pozzo e' chiuso."]);
});
test('a part published only as an image is flagged', () => {
  assert.match(buildAct(ENTRY, [{ annex: 'Allegato 2', text: ' Parte di provvedimento in formato grafico ' }]).doubts.join(), /solo come immagine: Allegato 2/);
});
test('an empty page is a doubt, not a silent gap', () => {
  assert.match(buildAct(ENTRY, [{ annex: '', text: ' ' }]).doubts.join(), /testo vuoto.*nessun articolo/);
});
test('refuses dates after the cutoff before asking the site', async () => {
  const g = new Gazzetta({ dir: mkdtempSync(join(tmpdir(), 'gazzetta-')) });
  await assert.rejects(g.issuesOn('2024-01-02'), CutoffError);
  await assert.rejects(g.issue({ date: '2024-01-02', number: '1', path: '/x' }), CutoffError);
  await assert.rejects(g.act({ ...ENTRY, date: '2024-01-02' }), CutoffError);
  await assert.rejects(g.issuesOn('2023-02-30'), /bad date/);
});
