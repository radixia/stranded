import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { check, type BaseProvider } from '../src/engine.ts';
import type { BaseTaxonomy } from '../src/base.ts';
import { esefPackage, nameProblem } from '../src/rules/esef-package.ts';
import { displayRules, esefReport, interval, leiValid, sniff } from '../src/rules/esef-report.ts';
import { transform } from '../src/transforms.ts';

// An invented company on a base taxonomy of a few concepts.
const V = '2025-03-27', I = `https://xbrl.ifrs.org/taxonomy/${V}`, COR = `https://www.esma.europa.eu/taxonomy/${V}/esef_cor.xsd`, XI = 'http://www.xbrl.org/2003/instance', DTR = 'http://www.xbrl.org/dtr/type/2022-03-31';
const types = [`${XI}#monetaryItemType`, `${XI}#stringItemType`, `${DTR}#textBlockItemType`, `${DTR}#percentItemType`, `${XI}#dateItemType`], kinds = ['monetary', 'string', 'textBlock', 'percent', 'date'];
const C = (local: string, t: number, period = 'duration'): BaseTaxonomy['concepts'][number] => [0, local, `ifrs-full_${local}`, t, kinds[t]! as 'string', period, '', 0, 1, 'item', 0];
const base: BaseTaxonomy = { version: V, docs: [COR], ns: [`${I}/ifrs-full`], types, typeBases: types.map(t => [t, '']), roles: [], arcroles: [], defaults: [], concepts: [C('Assets', 0, 'instant'), C('Revenue', 0), C('NameOfReportingEntityOrOtherMeansOfIdentification', 1), C('Notes', 2), C('Share', 3), C('DateOfEnd', 4)] };
const bases: BaseProvider = { versions: [V], load: v => v === V ? base : undefined };
const lei = (() => { for (let i = 0; i < 100; i++) { const x = '0000DEMOCOMPANY000' + String(i).padStart(2, '0'); if (leiValid(x)) return x; } throw new Error('no LEI'); })();

const XSD = `<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" targetNamespace="http://demo.example"><xsd:import namespace="https://www.esma.europa.eu/taxonomy/${V}/esef_cor" schemaLocation="${COR}"/></xsd:schema>`;
// The extension of this company is empty, so these two always fire; one test is about them.
const ALWAYS = ['missingMandatoryMarkups', 'missingPrimaryFinancialStatement'];
interface M { body: string; hidden: string; head: string; notes: string; lang: string; entity: string; end: string; extraContexts: string; files: Record<string, string | Uint8Array>; name: string; ext: string; report: string }
const num = (id: string, text: string, more = '', concept = 'Assets', ctx = 'i') => `<ix:nonFraction id="${id}" name="ifrs-full:${concept}" contextRef="${ctx}" unitRef="EUR" decimals="0" format="ixt:num-dot-decimal" ${more}>${text}</ix:nonFraction>`;
const txt = (id: string, text: string, more = '', concept = 'NameOfReportingEntityOrOtherMeansOfIdentification') => `<ix:nonNumeric id="${id}" name="ifrs-full:${concept}" contextRef="d" ${more}>${text}</ix:nonNumeric>`;
function run(change: Partial<M> = {}, always = false) {
  const m: M = { body: '', hidden: '', head: '', notes: '', lang: 'en', entity: lei, end: '2025-12-31', extraContexts: '', files: {}, name: 'demo-2025-12-31-1-en', ext: 'xbri', report: 'demo/reports/demo-2025-12-31-1-en.xhtml', ...change };
  const who = `<xbrli:entity><xbrli:identifier scheme="http://standards.iso.org/iso/17442">${m.entity}</xbrli:identifier></xbrli:entity>`;
  const html = `<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${m.lang}" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:ixt="http://www.xbrl.org/inlineXBRL/transformation/2022-02-16" xmlns:xbrli="${XI}" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:ifrs-full="${I}/ifrs-full"><head><title>Demo</title>${m.head}</head><body><div style="display:none"><ix:header>${m.hidden ? `<ix:hidden>${m.hidden}</ix:hidden>` : ''}<ix:references><link:schemaRef xlink:type="simple" xlink:href="http://demo.example/demo.xsd"/></ix:references><ix:resources>${m.notes}<xbrli:context id="i">${who}<xbrli:period><xbrli:instant>${m.end}</xbrli:instant></xbrli:period></xbrli:context><xbrli:context id="d">${who}<xbrli:period><xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period></xbrli:context>${m.extraContexts.replaceAll('WHO', who)}<xbrli:unit id="EUR"><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unit></ix:resources></ix:header></div>${txt('name', 'Demo Company')}${m.body}</body></html>`;
  const f: Record<string, string | Uint8Array> = { 'demo/META-INF/taxonomyPackage.xml': '<tp:taxonomyPackage xmlns:tp="http://xbrl.org/2016/taxonomy-package"><tp:identifier>http://demo.example</tp:identifier></tp:taxonomyPackage>', 'demo/META-INF/reportPackage.json': '{"documentInfo":{"documentType":"https://xbrl.org/report-package/2023/xbri"}}', [m.report]: html, 'demo/demo.xsd': XSD, 'demo/META-INF/catalog.xml': '<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog"><rewriteURI uriStartString="http://demo.example/" rewritePrefix="../"/></catalog>', ...m.files };
  return raw(m, f).filter(c => always === ALWAYS.includes(c));
}
function raw(m: { name: string; ext: string }, f: Record<string, string | Uint8Array>) {
  return codes(`${m.name}.${m.ext}`, zipSync(Object.fromEntries(Object.entries(f).map(([k, v]) => [k, typeof v === 'string' ? strToU8(v) : v]))));
}
const codes = (name: string, bytes: Uint8Array) => [...new Set(check(name, bytes, bases, { ruleSets: [esefPackage, esefReport] }).findings.filter(x => x.severity !== 'info').map(x => x.code))].sort();
const alone = (body: string, head = '') => codes('demo-2025-12-31-0-en.xhtml', strToU8(`<html xmlns="http://www.w3.org/1999/xhtml"><head><title>x</title>${head}</head><body>${body}</body></html>`));
const png = 'iVBORw0KGgoAAAANSUhEUg==', NONE: string[] = [];

test('a clean report raises nothing', () => assert.deepEqual(run({ body: num('a', '1,234') }), NONE));
test('an empty extension lacks the statements, and the company data are not tagged', () => assert.deepEqual(run({}, true), ALWAYS));
test('LEI check digits and format', () => {
  assert.equal(leiValid(lei), true); const wrong = lei.slice(0, 18) + String((+lei.slice(18) + 1) % 100).padStart(2, '0'); assert.deepEqual(run({ entity: wrong }), ['invalidIdentifier']); assert.deepEqual(run({ entity: lei.toLowerCase() }), ['invalidIdentifierFormat']);
});
test('period dates', () => {
  assert.deepEqual(run({ end: '2025-12-31T00:00:00' }), ['periodWithTimeContent']); assert.deepEqual(run({ end: '2025-12-31Z' }), ['periodWithTimeZone']);
  assert.deepEqual(run({ end: '2025-01-01', body: num('a', '1') }), ['instantAtPeriodStart']);
  const day = '<xbrli:context id="day">WHO<xbrli:period><xbrli:startDate>2025-12-31</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate></xbrli:period></xbrli:context>'; assert.deepEqual(run({ extraContexts: day, body: num('a', '1') }), NONE, 'a one-day period opens nothing');
});
test('rounded duplicates agree when their ranges meet', () => {
  assert.deepEqual(interval({ num: 1000, decimals: '-3' }).map(Math.round), [500, 1500]);
  assert.deepEqual(run({ body: num('a', '1,234') + num('b', '1', 'scale="3"').replace('decimals="0"', 'decimals="-3"') }), NONE);
  assert.deepEqual(run({ body: num('a', '1,734') + num('b', '1', 'scale="3"').replace('decimals="0"', 'decimals="-3"') }), ['inconsistentDuplicateNumericFactInInlineXbrlDocument']);
  assert.deepEqual(run({ body: num('a', '5') + num('b', '6').replace('decimals="0"', 'decimals="INF"') }), ['inconsistentDuplicateNumericFactInInlineXbrlDocument']);
});
test('text duplicates ignore spacing, and translations are not duplicates', () => {
  assert.deepEqual(run({ body: txt('b', 'Demo\n  Company') }), NONE); assert.deepEqual(run({ body: txt('b', 'Other') }), ['inconsistentDuplicateNonnumericFactInInlineXbrlDocument']); assert.deepEqual(run({ body: txt('b', 'Azienda Demo', 'xml:lang="it"') }), NONE);
  assert.deepEqual(run({ lang: 'fr', body: '', hidden: '' }), NONE); assert.deepEqual(run({ body: txt('n', '<p>Note</p>', 'escape="true" xml:lang="it"', 'Notes') }), ['taggedTextFactOnlyInLanguagesOtherThanLanguageOfAReport']);
});
test('escape', () => {
  assert.deepEqual(run({ body: txt('n', 'Note', '', 'Notes') }), ['improperApplicationOfEscapeAttribute']); assert.deepEqual(run({ body: txt('n', '<p>Note</p>', 'escape="true"', 'Notes') }), NONE);
  assert.deepEqual(run({ body: txt('b', 'Demo Company &amp; Sons').replace('contextRef="d"', 'contextRef="i"') }), ['improperApplicationOfEscapeAttribute']);
});
test('ids', () => { assert.deepEqual(run({ body: num('name', '1') }), ['duplicatedIdAttribute']); assert.deepEqual(run({ body: num('a', '1').replace('id="a" ', '') }), ['missingFactID']); });
test('percentages above 100% are a warning, 100% is not', () => { assert.deepEqual(run({ body: num('p', '100', 'scale="-2"', 'Share', 'd') }), NONE); assert.deepEqual(run({ body: num('p', '51', '', 'Share', 'd') }), ['percentGreaterThan100']); });
test('hidden facts', () => {
  const h = (id: string) => txt(id, '2025-12-31', '', 'DateOfEnd'); assert.deepEqual(run({ hidden: h('h'), body: '<span style="-esef-ix-hidden:h">end of 2025</span>' }), ['transformableElementIncludedInHiddenSection']);
  assert.deepEqual(run({ hidden: h('h') }), ['factInHiddenSectionNotInReport', 'transformableElementIncludedInHiddenSection']); assert.deepEqual(run({ body: '<span style="-esef-ix-hidden:gone">x</span>' }), ['esefIxHiddenStyleNotLinkingFactInHiddenSection']);
});
test('display:none around facts, by style or class', () => {
  const D = ['displayNoneUsedToHideTaggedFacts'], css = '<style>.off{display:none} .on.off{display:block}</style>'; assert.deepEqual(run({ body: `<div style="display: none">${num('a', '1')}</div>` }), D); assert.deepEqual(run({ head: css, body: `<div class="off">${num('a', '1')}</div>` }), D); assert.deepEqual(run({ head: css, body: `<div class="off" style="display:block">${num('a', '1')}</div>` }), NONE);
  assert.deepEqual(run({ head: '<style>@media print{.off{display:none}} .menu .off{display:none}</style>', body: `<div class="off">${num('a', '1')}</div>` }), NONE, 'print rules and rules by position prove nothing');
  assert.equal(displayRules('/* .a{display:none} */ p.b, #c { color:red; display : none }').length, 2);
});
test('footnotes', () => {
  const note = (l: string) => `<p><ix:footnote id="f" xml:lang="${l}">Restated</ix:footnote></p>`, link = '<ix:relationship fromRefs="a" toRefs="f"/>'; assert.deepEqual(run({ body: num('a', '1') + note('en'), notes: link }), NONE); assert.deepEqual(run({ body: num('a', '1') + note('en') }), ['unusedFootnote']);
  assert.deepEqual(run({ body: num('a', '1') + note('it'), notes: link }), ['footnoteInLanguagesOtherThanLanguageOfContentOfAnyTextualFact', 'footnoteOnlyInLanguagesOtherThanLanguageOfAReport']);
});
test('code: scripts, handlers and scripts in images; data blocks and clickable links are fine', () => {
  const X = ['executableCodePresent']; assert.deepEqual(alone('<p onclick="x()">a</p>'), X); assert.deepEqual(alone('<a href="javascript:x()">a</a>'), X); assert.deepEqual(alone('', '<script>x()</script>'), X); assert.deepEqual(alone(`<img src="data:image/svg+xml;base64,${btoa('<svg xmlns="http://www.w3.org/2000/svg"><script>x()</script></svg>')}"/>`), X);
  assert.deepEqual(alone('<a href="https://demo.example/">a</a>', '<script type="application/json">{}</script>'), NONE);
});
test('images: declared type against content', () => {
  assert.equal(sniff('\xff\xd8\xff\xe0'), 'jpeg'); assert.deepEqual(alone(`<img src="data:image/png;base64,${png}"/>`), NONE); assert.deepEqual(alone(`<img src="data:image/jpeg;base64,${png}"/>`), ['incorrectMIMETypeSpecified']); assert.deepEqual(alone(`<img src="data:image;base64,${png}"/>`), ['MIMETypeNotSpecified']);
  assert.deepEqual(alone(`<img src="data:image/bmp;base64,${btoa('BM0000')}"/>`), ['imageFormatNotSupported']); assert.deepEqual(run({ body: '<img src="logo.jpg"/>', files: { 'demo/reports/logo.jpg': Uint8Array.from(atob(png), c => c.charCodeAt(0)) } }), ['imageDoesNotMatchItsFileExtension']);
});
test('files from outside', () => { assert.deepEqual(alone('<img src="https://demo.example/a.png"/>'), ['xHTMLDocumentContainsExternalReferences']); assert.deepEqual(run({ head: '<style>p{background:url(//demo.example/a.png)}</style>' }), ['inlineXbrlDocumentContainsExternalReferences']); });
test('package names and structure', () => {
  assert.equal(nameProblem('demo-2025-12-31-1-en', false), ''); assert.equal(nameProblem('demo-2025-12-31-0-en', true), ''); for (const bad of ['demo-2025-12-31-0-en', 'demo-2025-12-31-en', 'demo-2025-02-30-1-en', 'a-very-long-company-name-2025-12-31-1-en', 'demo-2025-12-31-1-eng', 'report']) assert.notEqual(nameProblem(bad, false), '', bad);
  assert.deepEqual(run({ ext: 'zip' }), ['rpe:documentTypeFileExtensionMismatch']); assert.deepEqual(run({ files: { 'other/readme.txt': 'x' } }), ['rpe:invalidDirectoryStructure']); assert.deepEqual(run({ files: { 'demo/META-INF/reportPackage.json': '{' } }), ['rpe:invalidJSON']); assert.deepEqual(codes('report.docx', strToU8('x')), ['InvalidSubmissionFormat']); assert.deepEqual(codes('report.zip', strToU8('x')), ['rpe:invalidArchiveFormat']);
});
test('two files in one sub-folder are one report', () => { const page = '<html xmlns="http://www.w3.org/1999/xhtml"><head><title>2</title></head><body/></html>'; assert.deepEqual(run({ report: 'demo/reports/set/demo-2025-12-31-1-en.xhtml', files: { 'demo/reports/set/statements.xhtml': page } }), NONE); assert.deepEqual(run({ files: { 'demo/reports/second-2025-12-31-1-en.xhtml': page } }).filter(c => c.startsWith('rpe:')), ['rpe:multipleReports']); });

const T5 = 'http://www.xbrl.org/inlineXBRL/transformation/2022-02-16', T4 = 'http://www.xbrl.org/inlineXBRL/transformation/2020-02-12';
test('numbers', () => { for (const [n, s, v] of [['num-comma-decimal', '1.234.567,80', '1234567.80'], ['num-comma-decimal', '0, 711', '0.711'], ['num-dot-decimal', ' 1 234\n', '1234'], ['num-dot-decimal', '.5', '0.5'], ['num-dot-decimal-apos', '1’234.5', '1234.5'], ['num-unit-decimal', '3 euro 5 cent', '3.05'], ['fixed-zero', '–', '0']] as const) assert.equal(transform(T5, n, s).value, v, `${n} ${s}`);
  for (const [n, s] of [['num-dot-decimal', '1.234,5'], ['num-dot-decimal', '-'], ['num-comma-decimal', '5,'], ['num-dot-decimal', '-5']] as const) assert.ok(transform(T5, n, s).error, `${n} ${s}`); });
test('dates in every kind of order and script', () => {
  for (const [n, s, v] of [['date-day-monthname-year-it', '31 dicembre 2025', '2025-12-31'], ['date-day-monthname-year-pl', '1 PAŹDZIERNIKA 25 r.', '2025-10-01'], ['date-day-monthname-year-el', '31 Δεκεμβρίου 2025', '2025-12-31'], ['date-day-monthname-year-cs', '30. června 2025', '2025-06-30'], ['date-day-monthname-year-cs', '30. července 2025', '2025-07-30'], ['date-year-monthname-day-hu', '2025. június 30.', undefined], ['date-year-monthname-day-hu', '2025. június 30', '2025-06-30'], ['date-year-day-monthname-lv', '2025. gada 31. decembris', '2025-12-31'], ['date-year-monthname-day-lt', '2025 m. gruodžio 31 d.', '2025-12-31'], ['date-monthname-day-en', 'December 31st', '--12-31'], ['date-monthname-year-de', 'März 2025', '2025-03'], ['date-day-monthroman-year', '1 XII 2025', '2025-12-01'], ['date-year-month-day', '2025年12月31日', '2025-12-31'], ['date-jpn-era-year-month-day', '令和元年5月1日', '2019-05-01'], ['date-day-month-year', '30.02.2025', undefined], ['date-ind-day-monthname-year-hi', '1 चैत्र 1947', '2025-03-22']] as const) assert.equal(transform(T5, n, s).value, v, `${n} ${s}`);
});
test('Welsh and apostrophe formats came with registry 5; unknown names fail', () => { assert.equal(transform(T5, 'date-day-monthname-year-cy', '31 Rhagfyr 2025').value, '2025-12-31'); assert.ok(transform(T4, 'date-day-monthname-year-cy', '31 Rhagfyr 2025').error); assert.ok(transform(T4, 'num-dot-decimal-apos', '1').error); assert.ok(transform(T5, 'numdotdecimal', '1').error); assert.ok(transform('http://demo.example/', 'x', '1').error); });
