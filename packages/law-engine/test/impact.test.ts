import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { ApprovalError, append, approve, reject, sendable, statusOf } from '../src/impact/approval.ts';
import { readClient } from '../src/impact/basis.ts';
import { changesOf, substanceOf, touchesOf } from '../src/impact/changes.ts';
import { readDocument, splitClauses } from '../src/impact/clauses.ts';
import type { ClientDocument, LawEvent } from '../src/impact/domain.ts';
import { runImpact } from '../src/impact/run.ts';
import { TOPICS } from '../src/impact/topics.ts';
import type { Act, Article } from '../src/model.ts';
import { buildTree } from '../src/structure.ts';

// Every law and document here is invented, except the numbers of the acts cited.
const doc = (text: string, more: Partial<ClientDocument> = {}): ClientDocument => ({ id: 'd', client: 'Prova S.r.l.', kind: 'contratto', title: 'Prova', invented: true, text, ...more });
const article = (id: string, raw: string[]): Article => ({ annex: '', id, label: '', nodes: buildTree(raw), raw, notes: [] });
const cited = (text: string) => readClient(doc(text)).flatMap(c => c.bases.filter(b => b.source === 'citata')).map(b => `${b.act.split(':').slice(-2).join(':').replace(/(\d{4})-\d\d-\d\d/, '$1')} ${b.article}${b.path.map(p => `/${p.num}`).join('')}`);
const D231 = 'decreto.legislativo:2001;231', CC = 'regio.decreto:1942;262';

test('reads the citations lawyers write', () => {
  const cases: [string, string[]][] = [
    ['ai sensi dell\'art. 6, co. 2-bis, D.Lgs. n. 231/2001', [`${D231} 6/2-bis`]],
    ['di cui al comma 2-ter dell’art. 6 del d. lgs. 8 giugno 2001 n. 231', [`${D231} 6/2-ter`]],
    ['D.Lgs. 231/01, art. 25-octies', [`${D231} 25-octies`]],
    ['artt. 1341 e 1342 c.c.', [`${CC} 1341`, `${CC} 1342`]],
    ['l\'art. 2103 del codice civile e l\'art. 7 dello Statuto dei lavoratori', [`${CC} 2103`, 'legge:1970;300 7']],
    ['art. 18, comma 1, lettere a) e b), T.U. sicurezza', ['decreto.legislativo:2008;81 18/1/a', 'decreto.legislativo:2008;81 18/1/b']],
    ['la lettera f) del comma 1 dell\'art. 2-undecies del Codice Privacy', ['decreto.legislativo:2003;196 2-undecies/1/f']],
    ['art. 13 GDPR', ['regolamento:2016;679 13']],
    ['artt. 15-17 del Regolamento (UE) 2016/679', ['regolamento:2016;679 15', 'regolamento:2016;679 16', 'regolamento:2016;679 17']],
    ['il D.Lgs. 24/2023; ai sensi dell\'art. 5 del medesimo decreto', ['decreto.legislativo:2023;24 5']],
    ['artt. 27 e 28 della legge 27 luglio 1978, n. 392', ['legge:1978;392 27', 'legge:1978;392 28']],
    ['art. 7 St. lav.', ['legge:1970;300 7']],
  ];
  for (const [text, want] of cases) assert.deepEqual(cited(text), want, text);
});
test('a name defined by the document stands for its act', () => {
  const t = '1. Premessa\nIl modello è adottato ai sensi del decreto legislativo 8 giugno 2001, n. 231 (di seguito, il "Decreto").\n2. Sanzioni\nSi applica l\'art. 9 del Decreto.';
  assert.ok(cited(t).includes(`${D231} 9`));
});
test('references to the contract itself are not law', () => {
  assert.deepEqual(cited('La violazione dell\'art. 5 del presente contratto e degli articoli che precedono.'), []);
  assert.deepEqual(cited('Ai sensi degli artt. 1341 e 1342 c.c. si approvano specificamente gli articoli 3, 5.1 e 9.'), [`${CC} 1341`, `${CC} 1342`]);
});
test('an article cited with no act is reported, not dropped', () => {
  assert.equal(readClient(doc('Resta fermo quanto previsto dall\'art. 72, comma 2.'))[0]!.unresolved.length, 1);
});

test('clause ids follow printed numbers and survive edits elsewhere', () => {
  const a = '1. Oggetto\n1.1 Il Fornitore vende.\n2. Durata\n2.1 Il contratto dura\n30 giorni e si rinnova.', ids = (t: string) => splitClauses(doc(t)).map(c => c.id);
  assert.deepEqual(ids(a), ['d#1', 'd#1.1', 'd#2', 'd#2.1']);
  assert.deepEqual(ids(a.replace('1.1 Il Fornitore vende.', '1.1 Il Fornitore vende e consegna.\n1.2 Consegna in sede.')), ['d#1', 'd#1.1', 'd#1.2', 'd#2', 'd#2.1']);
  for (const c of splitClauses(doc(a))) assert.equal(a.slice(c.start, c.end), c.text);
});

test('tells a change of substance from one of form', () => {
  assert.equal(substanceOf("Ministero dello sviluppo economico", "Ministero delle imprese e del made in Italy"), 'formale');
  assert.equal(substanceOf("L'attivita' e' libera", "L’attività è libera"), 'formale');
  assert.equal(substanceOf("ai sensi dell'articolo 5 della legge 1 marzo 2010, n. 99", "ai sensi dell'articolo 8 della legge 2 aprile 2015, n. 12"), 'rinvio');
  assert.equal(substanceOf('entro 30 giorni', 'entro 60 giorni'), 'sostanziale');
  assert.equal(substanceOf('si applica', 'non si applica'), 'sostanziale');
});
test('sees a renumbered comma as moved, not as repealed and added', () => {
  const same = 'Il gestore conserva il registro per dieci anni.';
  const t = touchesOf(article('5', ['1. Primo.', `2. ${same}`]), article('5', ['1. Primo.', `3. ${same}`]));
  assert.deepEqual(t.map(x => [x.kind, x.after]), [['rinumerato', 'ora comma 3']]);
});

test('a sentence cut after "n." goes back to the comma it came from', () => {
  const after = article('5', ['1. Vale la legge 5 marzo 2010, n.', '2. Secondo comma.']);
  after.nodes.push(...buildTree(['104. La stessa regola vale per gli altri.']));
  const t = touchesOf(article('5', ['1. Primo.', '2. Secondo comma.']), after);
  assert.deepEqual(t.map(x => [x.label, x.after]), [['comma 1', 'Vale la legge 5 marzo 2010, n. 104. La stessa regola vale per gli altri.']]);
});

const LAW = ['1. Il gestore tiene il registro.', '2. Il registro contiene:', 'a) il nome;', 'b) la data.'];
const act = (lines: string[], published = '2022-03-01'): Act => ({ urn: 'urn:nir:stato:legge:2022-02-20;11', type: 'legge', title: 'Prova', published, closing: '', articles: [article('1', lines)] });
const change = (lines: string[]) => changesOf(act(lines), async () => article('5', LAW));
const ON = "All'articolo 5 della legge 1 marzo 2010, n. 99,", LETTER_A = `1. ${ON} comma 2, lettera a), le parole: «il nome» sono sostituite dalle seguenti: «il nome e il cognome».`;
const run = async (lines: string[], d: ClientDocument) => runImpact([d], [await change(lines)], '2022-03-01T10:00:00Z');
const kinds = (es: readonly LawEvent[]) => es.map(e => e.type);

test('only the letter a clause relies on counts, and the rest is set aside with a reason', async () => {
  const text = '1. Il registro riporta il nome (art. 5, comma 2, lett. a), L. 99/2010).\n2. Il registro riporta la data (art. 5, comma 2, lett. b), L. 99/2010).\n3. Le parti rispettano la L. 99/2010.';
  const { events } = await run([LETTER_A], doc(text));
  assert.deepEqual(events.flatMap(e => e.type === 'ClauseImpacted' ? [e.impact.clauseId] : []), ['d#1']);
  assert.deepEqual(events.flatMap(e => e.type === 'ImpactSuppressed' ? [[e.suppressed.clauseId, e.suppressed.rule, !!e.suppressed.why]] : []), [['d#2', 'unita-non-toccata', true], ['d#3', 'solo-atto', true]]);
});
test('a document later than the change is set aside', async () => {
  const { events } = await run([LETTER_A], doc('1. Si applica l\'art. 5 della legge n. 99/2010.', { date: '2022-06-01' }));
  assert.deepEqual(kinds(events), ['ActPublished', 'LawChanged', 'ImpactSuppressed']);
});
test('an instruction the engine cannot apply still raises an alert, with its doubt', async () => {
  const { events } = await run([`1. ${ON} comma 2, lettera a), le parole: «il prefetto» sono soppresse.`], doc('1. Si applica l\'art. 5, comma 2, della legge n. 99/2010.'));
  const a = events.flatMap(e => e.type === 'AlertProposed' ? [e.alert] : [])[0]!;
  assert.match(a.text, /modifica non applicata dal motore/);
  assert.match(a.doubts.join(), /parole non trovate/);
});
test('many changed articles make one alert for each document', async () => {
  const { events } = await run([LETTER_A, `2. ${ON.replace('5', '6')} comma 1 e' abrogato.`], doc('1. Si applicano gli artt. 5 e 6 della legge n. 99/2010.'));
  const as = events.flatMap(e => e.type === 'AlertProposed' ? [e.alert] : []);
  assert.equal(as.length, 1); assert.equal(as[0]!.items.length, 2);
  for (const w of ['Testo non ufficiale', 'Prima: «il nome;»', 'Dopo: «il nome e il cognome;»', 'in vigore dal 16/03/2022', 'art. 1, 1.', 'Perché:']) assert.ok(as[0]!.text.includes(w), w);
});
test('every inferred link says so and gives its reason', () => {
  const bases = readClient(doc('1. Il pagamento avviene entro 60 giorni dalla fattura.\n2. Il rapporto prevede un periodo di prova di tre mesi.')).flatMap(c => c.bases);
  assert.deepEqual([...new Set(bases.map(b => b.topic))], ['termini-pagamento', 'periodo-di-prova']);
  for (const b of bases) { assert.equal(b.source, 'dedotta'); assert.match(b.reason, /senza citare/); assert.ok(b.doubts.length); }
});
test('topic ids are unique and no topic is without articles', () => {
  assert.equal(new Set(TOPICS.map(t => t.id)).size, TOPICS.length);
  for (const t of TOPICS) assert.ok(t.governs.length && t.words.length, t.id);
});

const at = '2022-03-02T09:00:00Z';
const proposed = async () => {
  const { events } = await run([LETTER_A], doc('1. Si applica l\'art. 5, comma 2, della legge n. 99/2010.'));
  return { events, alert: events.flatMap(e => e.type === 'AlertProposed' ? [e.alert] : [])[0]! };
};
test('nothing is sendable until a named person approves', async () => {
  const { events, alert } = await proposed(), d = { alertId: alert.id, content: alert.content, at };
  assert.deepEqual(sendable(events), []);
  for (const by of ['', '  ', 'Giulia', 'Sistema Automatico', 'Law Engine', 'Ufficio Legale', 'admin']) assert.throws(() => approve(events, { ...d, by }), ApprovalError, by);
  const done = approve(events, { ...d, by: 'Prova Collaudo' });
  assert.deepEqual(sendable(done).map(a => a.approvedBy), ['Prova Collaudo']);
  assert.deepEqual(sendable(events), [], 'the old list is unchanged');
  assert.throws(() => reject(done, { ...d, by: 'Prova Collaudo', reason: 'tardi' }), /già approvato/);
});
test('an approval covers only the text that was read', async () => {
  const { events, alert } = await proposed();
  assert.throws(() => approve(events, { alertId: alert.id, content: 'altro', by: 'Prova Collaudo', at }), /cambiato/);
  const done = approve(events, { alertId: alert.id, content: alert.content, by: 'Prova Collaudo', at });
  assert.deepEqual(sendable(append(done, { type: 'AlertProposed', at, alert: { ...alert, content: 'nuovo' } })), []);
  assert.equal(sendable(append(done, { type: 'AlertProposed', at, alert })).length, 1);
});
test('a forged approval event in the list does not count', async () => {
  const { events, alert } = await proposed();
  const forged = (by: string, content = alert.content): LawEvent => ({ type: 'AlertApproved', at, alertId: alert.id, content, by });
  assert.deepEqual(sendable([...events, forged('Motore Automatico')]), []);
  assert.deepEqual(sendable([...events, forged('Prova Collaudo', 'altro')]), []);
  assert.deepEqual(sendable([forged('Prova Collaudo'), ...events]), [], 'before the proposal');
});
test('a rejection needs a reason, and closes the alert', async () => {
  const { events, alert } = await proposed(), d = { alertId: alert.id, content: alert.content, at, by: 'Prova Collaudo' };
  assert.throws(() => reject(events, { ...d, reason: ' ' }), ApprovalError);
  const done = reject(events, { ...d, reason: 'clausola già aggiornata' });
  assert.equal(statusOf(done).get(alert.id)!.status, 'respinto');
  assert.deepEqual(sendable(done), []);
  assert.throws(() => approve(done, d), ApprovalError);
});
test('events cannot be altered once written', async () => {
  const { events } = await proposed();
  assert.throws(() => (events as LawEvent[]).push(events[0]!), TypeError);
  assert.throws(() => { (events[0] as { at: string }).at = 'x'; }, TypeError);
});

test('the demo documents are marked as invented and read without loss', () => {
  const dir = new URL('../fixtures/clients/', import.meta.url), files = readdirSync(dir).filter(f => f.endsWith('.txt'));
  assert.ok(files.length >= 12);
  for (const f of files) {
    const d = readDocument(readFileSync(new URL(f, dir), 'utf8')), cs = splitClauses(d);
    assert.ok(d.invented && /inventat/.test(d.client) && d.text.startsWith('\n') === false && /DOCUMENTO INVENTATO/.test(d.text), f);
    assert.equal(cs.map(c => c.text).join('').replace(/\s/g, ''), d.text.replace(/\s/g, ''), f);
    assert.equal(new Set(cs.map(c => c.id)).size, cs.length, f);
  }
});
