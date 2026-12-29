import { test } from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { check, type BaseProvider } from '../src/engine.ts';
import type { BaseTaxonomy } from '../src/base.ts';
import { esefTaxonomy } from '../src/rules/esef-taxonomy.ts';
import { AR, LR } from '../src/ns.ts';

// An invented company on a miniature base taxonomy: enough to exercise each rule without the published files.
const V = '2025-03-27', E = `https://www.esma.europa.eu/taxonomy/${V}`, I = `https://xbrl.ifrs.org/taxonomy/${V}/full_ifrs`, COR = `${E}/esef_cor.xsd`, IFRS = `${I}/full_ifrs-cor_${V}.xsd`;
const XI = 'http://www.xbrl.org/2003/instance', DTR = 'http://www.xbrl.org/dtr/type/2022-03-31', MON = `${XI}#monetaryItemType`, DOM = `${DTR}#domainItemType`, STR = `${XI}#stringItemType`;
const types = [MON, DOM, STR];
const C = (local: string, t = 0, period = 'instant', bal = 'debit', abs: 0 | 1 = 0, sg = 'item', ns = 0): BaseTaxonomy['concepts'][number] => [ns, local, `${ns ? 'esef_cor' : 'ifrs-full'}_${local}`, t, t === 0 ? 'monetary' : t === 1 ? 'domain' : 'string', period, bal, abs, 1, sg, ns];
const base: BaseTaxonomy = { version: V, docs: [IFRS, COR], ns: [`https://xbrl.ifrs.org/taxonomy/${V}/ifrs-full`, `${E}/esef_cor`], types, typeBases: [[MON, ''], [DOM, STR], [STR, '']], roles: [], arcroles: [], defaults: [[6, 7]],
  concepts: [C('Assets'), C('Liabilities', 0, 'instant', 'credit'), C('Inventories'), C('RawMaterials'), C('BalanceAbstract', 2, 'duration', '', 1), C('EquityTable', 2, 'duration', '', 1, 'hypercube'), C('EquityAxis', 2, 'duration', '', 1, 'dimension'), C('EquityMember', 1, 'duration', '', 1), C('ReservesMember', 1, 'duration', '', 1), C('NetCash', 0, 'duration', ''), C('LineItemsNotDimensionallyQualifiedPlaceholder', 2, 'duration', '', 1, 'item', 1)] };
const bases: BaseProvider = { versions: [V], load: v => v === V ? base : undefined };

const DEFAULTS = 'https://www.esma.europa.eu/xbrl/role/cor/ifrs-dim_role-990000', FLAT = 'https://www.esma.europa.eu/xbrl/role/cor/esef_role-999999', BS = 'http://demo.example/role/BalanceSheet', ANCHOR = 'http://demo.example/role/Anchoring';
interface A { role: string; ar: string; from: string; to: string; x?: string }
const a = (role: string, ar: string, from: string, to: string, x = ''): A => ({ role, ar, from, to, x });
const S = 'demo-2025-12-31.xsd';
const href = (k: string) => k.startsWith('demo_') ? `${S}#${k}` : k === 'PH' ? `${COR}#esef_cor_LineItemsNotDimensionallyQualifiedPlaceholder` : `${IFRS}#ifrs-full_${k}`;
const LB = (body: string) => `<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xbrldt="http://xbrl.org/2005/xbrldt">${body}</link:linkbase>`;
const links = (kind: string, arcs: A[]) => [...new Set(arcs.map(x => x.role))].map(r => { const l = arcs.filter(x => x.role === r); return `<link:${kind}Link xlink:type="extended" xlink:role="${r}">${l.map((x, i) => `<link:loc xlink:type="locator" xlink:href="${href(x.from)}" xlink:label="f${i}"/><link:loc xlink:type="locator" xlink:href="${href(x.to)}" xlink:label="t${i}"/><link:${kind}Arc xlink:type="arc" xlink:arcrole="${x.ar}" xlink:from="f${i}" xlink:to="t${i}" order="${i + 1}" ${x.x}/>`).join('')}</link:${kind}Link>`; }).join('');
interface L { c: string; role?: string; lang?: string; text?: string }
const labelLink = (ls: L[], extra = '') => `<link:labelLink xlink:type="extended" xlink:role="http://www.xbrl.org/2003/role/link">${ls.map((l, i) => `<link:loc xlink:type="locator" xlink:href="${href(l.c)}" xlink:label="c${i}"/><link:label xlink:type="resource" xlink:label="l${i}" xlink:role="${l.role ?? LR.std}" xml:lang="${l.lang ?? 'en'}">${l.text ?? l.c}</link:label><link:labelArc xlink:type="arc" xlink:arcrole="${AR.conceptLabel}" xlink:from="c${i}" xlink:to="l${i}"/>`).join('')}${extra}</link:labelLink>`;
const item = (n: string, x = 'type="xbrli:monetaryItemType" xbrli:balance="debit" xbrli:periodType="instant"', sg = 'xbrli:item') => `<xsd:element name="${n}" id="demo_${n}" substitutionGroup="${sg}" nillable="true" ${x}/>`;

const model = () => ({
  elements: item('Cars'), refs: '', imports: `<xsd:import namespace="${E}/esef_cor" schemaLocation="${COR}"/>`, files: {} as Record<string, string>, lang: 'en', start: '2025-01-01', end: '2025-12-31',
  pre: [a(BS, AR.parentChild, 'BalanceAbstract', 'Assets'), a(BS, AR.parentChild, 'BalanceAbstract', 'Liabilities'), a(BS, AR.parentChild, 'BalanceAbstract', 'demo_Cars')], cal: [a(BS, AR.summation11, 'Assets', 'demo_Cars', 'weight="1"')],
  def: [a(FLAT, AR.domainMember, 'PH', 'Assets'), a(FLAT, AR.domainMember, 'PH', 'Liabilities'), a(FLAT, AR.domainMember, 'PH', 'demo_Cars'), a(ANCHOR, AR.widerNarrower, 'Inventories', 'demo_Cars')],
  labels: [{ c: 'demo_Cars', text: 'Cars in stock' }] as L[], labelExtra: '', facts: ['ifrs-full:Assets', 'ifrs-full:Liabilities', 'demo:Cars'], drop: [] as string[] });
type M = ReturnType<typeof model>;
function run(change: (m: M) => void = () => {}) {
  const m = model(); change(m); const dir = 'demo/www.demo.example/';
  const f: Record<string, string> = { 'demo-2025-12-31_pre.xml': LB(links('presentation', m.pre)), 'demo-2025-12-31_cal.xml': LB(links('calculation', m.cal)), 'demo-2025-12-31_def.xml': LB(links('definition', m.def)), 'demo-2025-12-31_lab-en.xml': LB(labelLink(m.labels, m.labelExtra)), ...m.files }; for (const d of m.drop) delete f[d];
  const xsd = `<xsd:schema xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xbrli="${XI}" xmlns:xbrldt="http://xbrl.org/2005/xbrldt" xmlns:dtr="${DTR}" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:demo="http://demo.example/2025" targetNamespace="http://demo.example/2025"><xsd:annotation><xsd:appinfo>${Object.keys(f).map(n => `<link:linkbaseRef xlink:type="simple" xlink:href="${n}"/>`).join('')}${m.refs}</xsd:appinfo></xsd:annotation>${m.imports}${m.elements}</xsd:schema>`;
  const html = `<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="${m.lang}" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="${XI}" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:ifrs-full="${base.ns[0]}" xmlns:demo="http://demo.example/2025"><body><ix:header><ix:references><link:schemaRef xlink:type="simple" xlink:href="../www.demo.example/${S}"/></ix:references><ix:resources><xbrli:context id="i"><xbrli:entity><xbrli:identifier scheme="s">x</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:instant>${m.end}</xbrli:instant></xbrli:period></xbrli:context><xbrli:context id="d"><xbrli:entity><xbrli:identifier scheme="s">x</xbrli:identifier></xbrli:entity><xbrli:period><xbrli:startDate>${m.start}</xbrli:startDate><xbrli:endDate>${m.end}</xbrli:endDate></xbrli:period></xbrli:context></ix:resources></ix:header>${m.facts.map(n => `<ix:nonFraction name="${n}" contextRef="${/NetCash/.test(n) ? 'd' : 'i'}" unitRef="EUR" decimals="0">1</ix:nonFraction>`).join('')}<ix:nonNumeric name="ifrs-full:Period" contextRef="d">y</ix:nonNumeric></body></html>`;
  const files: Record<string, Uint8Array> = { 'demo/META-INF/taxonomyPackage.xml': strToU8('<tp/>'), 'demo/reports/r.xhtml': strToU8(html), [dir + S]: strToU8(xsd) }; for (const [k, v] of Object.entries(f)) files[dir + k] = strToU8(v);
  const r = check('demo.xbri', zipSync(files), bases, { ruleSets: [esefTaxonomy] }); for (const e of r.log.events) if (e.type === 'RuleFailed') throw new Error(JSON.stringify(e));
  return r.findings;
}
const codes = (change?: (m: M) => void) => [...new Set(run(change).filter(f => f.severity !== 'info').map(f => f.code))].sort();
const AXIS = item('ChannelAxis', 'type="xbrli:stringItemType" abstract="true" xbrli:periodType="duration"', 'xbrldt:dimensionItem'), MEMBER = item('OnlineMember', 'type="dtr:domainItemType" abstract="true" xbrli:periodType="duration"');
const axis = (m: M) => { m.elements += AXIS + MEMBER; m.labels.push({ c: 'demo_ChannelAxis' }, { c: 'demo_OnlineMember' }); };

test('a sound extension taxonomy raises nothing', () => assert.deepEqual(codes(), []));

test('anchoring: missing, only to another extension, subtotals and notes exempt', () => {
  const unanchor = (m: M) => { m.def = m.def.filter(x => x.ar !== AR.widerNarrower); };
  assert.deepEqual(codes(unanchor), ['extensionConceptsNotAnchored']);
  assert.deepEqual(codes(m => { unanchor(m); m.pre[2]!.role = 'http://demo.example/role/Notes'; }), []);
  const second = (m: M) => { m.elements += item('Parts'); m.labels.push({ c: 'demo_Parts' }); m.facts.push('demo:Parts'); m.pre.push(a(BS, AR.parentChild, 'BalanceAbstract', 'demo_Parts')); m.def.push(a(FLAT, AR.domainMember, 'PH', 'demo_Parts')); };
  assert.deepEqual(codes(m => { second(m); m.def.push(a(ANCHOR, AR.widerNarrower, 'demo_Cars', 'demo_Parts')); }), ['extensionConceptsNotAnchored']);
  assert.deepEqual(codes(m => { unanchor(m); second(m); m.def.push(a(ANCHOR, AR.widerNarrower, 'RawMaterials', 'demo_Parts')); m.cal.push(a(BS, AR.summation11, 'demo_Cars', 'demo_Parts', 'weight="1"')); }), []);
});

test('anchoring: own section, right arcrole, line items only', () => {
  assert.deepEqual(codes(m => { m.def[3]!.role = FLAT; }), ['anchoringRelationshipsForConceptsDefinedInElrContainingDimensionalRelationships']);
  assert.deepEqual(codes(m => { m.def[3]!.ar = 'http://www.xbrl.org/2003/arcrole/general-special'; }), ['anchoringWrongArcrole', 'disallowedDefinitionArcrole']);
  assert.deepEqual(codes(m => m.def.push(a(ANCHOR, AR.widerNarrower, 'EquityMember', 'ReservesMember'))), ['anchoringRelationshipsForDomainMembersDefinedUsingWiderNarrowerArcrole']);
  assert.deepEqual(codes(m => m.def.push(a(ANCHOR, AR.widerNarrower, 'EquityTable', 'EquityAxis'))), ['anchoringRelationshipsForDimensionsDefinedUsingWiderNarrowerArcrole']);
});

test('dimension defaults: dedicated section for own axes, ESEF axes untouched', () => {
  assert.deepEqual(codes(axis), ['extensionTaxonomyDimensionNotAssignedDefaultMemberInDedicatedPlaceholder']);
  assert.deepEqual(codes(m => { axis(m); m.def.push(a(BS, AR.dimensionDefault, 'demo_ChannelAxis', 'demo_OnlineMember')); }), ['extensionTaxonomyDimensionNotAssignedDefaultMemberInDedicatedPlaceholder']);
  assert.deepEqual(codes(m => { axis(m); m.def.push(a(DEFAULTS, AR.dimensionDefault, 'demo_ChannelAxis', 'demo_OnlineMember')); }), []);
  assert.deepEqual(codes(m => m.def.push(a(DEFAULTS, AR.dimensionDefault, 'EquityAxis', 'EquityMember'))), []);
  assert.deepEqual(codes(m => m.def.push(a(DEFAULTS, AR.dimensionDefault, 'EquityAxis', 'EquityMember', 'use="prohibited" priority="1"'))), ['extensionTaxonomyOverridesDefaultMembers']);
  assert.deepEqual(codes(m => m.def.push(a(DEFAULTS, AR.dimensionDefault, 'EquityAxis', 'ReservesMember'))), ['extensionTaxonomyOverridesDefaultMembers']);
});

test('hypercubes: open, negative, and line items no table covers', () => {
  const t = (ar: string, closed: string) => (m: M) => { m.def.push(a(BS, ar, 'BalanceAbstract', 'EquityTable', `xbrldt:closed="${closed}"`)); };
  assert.deepEqual(codes(t(AR.all, 'true')), []); assert.deepEqual(codes(t(AR.all, 'false')), ['openPositiveHypercubeInDefinitionLinkbase']);
  assert.deepEqual(codes(t(AR.notAll, 'false')), ['notAllArcroleUsedInDefinitionLinkbase']); assert.deepEqual(codes(t(AR.notAll, 'true')), ['closedNegativeHypercubeInDefinitionLinkbase', 'notAllArcroleUsedInDefinitionLinkbase']);
  assert.deepEqual(codes(m => { m.def[2]!.from = 'BalanceAbstract'; }), ['extensionTaxonomyLineItemNotLinkedToAnyHypercube']);
  assert.deepEqual(codes(m => { t(AR.all, 'true')(m); m.def[2] = a(BS, AR.domainMember, 'BalanceAbstract', 'demo_Cars'); }), []);
  assert.deepEqual(codes(m => { m.def.splice(2, 1); }), ['UsableConceptsNotIncludedInDefinitionLink', 'extensionTaxonomyLineItemNotLinkedToAnyHypercube']);
});

test('labels: language, role, duplicates, core labels', () => {
  assert.deepEqual(codes(m => { m.lang = 'pl'; }), ['missingLabelForRoleInReportLanguage']); assert.deepEqual(codes(m => { m.lang = 'EN-gb'; }), []);
  assert.deepEqual(codes(m => { m.labels[0]!.role = LR.doc; }), ['extensionConceptNoStandardLabel', 'missingLabelForRoleInReportLanguage']);
  assert.deepEqual(codes(m => m.labels.push({ c: 'demo_Cars', text: 'Vehicles' })), ['taxonomyElementDuplicateLabels']); assert.deepEqual(codes(m => m.labels.push({ c: 'demo_Cars', lang: 'it' })), []);
  assert.deepEqual(codes(m => m.labels.push({ c: 'demo_Cars', role: 'http://demo.example/role/x' })), ['taxonomyElementLabelCustomRole']);
  assert.deepEqual(codes(m => m.labels.push({ c: 'Assets', role: 'http://www.xbrl.org/2003/role/verboseLabel' })), []);
  const dup = (lang: string, change?: (m: M) => void) => run(m => { m.labels.push({ c: 'Assets', lang }); change?.(m); }).map(f => `${f.severity} ${f.code}`);
  assert.deepEqual(dup('en'), ['error taxonomyElementDuplicateLabels']); assert.deepEqual(dup('it'), ['warning taxonomyElementDuplicateLabels']);
  assert.deepEqual(dup('it', m => { m.refs = `<link:linkbaseRef xlink:type="simple" xlink:href="${E}/esef_cor-lab-it.xml"/>`; }), ['error taxonomyElementDuplicateLabels']);
  const off = `<link:loc xlink:type="locator" xlink:href="${href('Assets')}" xlink:label="o"/><link:loc xlink:type="locator" xlink:href="${I}/labels/lab_full_ifrs-en_${V}.xml#x" xlink:label="r"/><link:labelArc xlink:type="arc" xlink:arcrole="${AR.conceptLabel}" xlink:from="o" xlink:to="r" use="prohibited" priority="1"/>`;
  assert.deepEqual(codes(m => { m.labelExtra = off; m.labels.push({ c: 'Assets' }); }), ['coreTaxonomyLabelModification']);
});

test('accented element names in percent-encoded locators resolve', () => assert.deepEqual(codes(m => { const swap = (k: string) => k === 'demo_Cars' ? 'demo_Attivit%C3%A0' : k; m.elements = item('Attività'); m.facts[2] = 'demo:Attività'; m.labels[0]!.c = swap('demo_Cars'); for (const l of [m.pre, m.cal, m.def]) for (const x of l) { x.from = swap(x.from); x.to = swap(x.to); } }), []));

test('elements: core duplicates, balance, data types', () => {
  assert.deepEqual(codes(m => { m.elements += item('RawMaterials'); m.labels.push({ c: 'demo_RawMaterials' }); }), ['extensionElementDuplicatesCoreElement']);
  assert.deepEqual(codes(m => { m.elements += item('RawMaterials', 'type="xbrli:monetaryItemType" xbrli:periodType="duration" xbrli:balance="credit"'); m.labels.push({ c: 'demo_RawMaterials' }); }), []);
  const flow = (m: M) => { m.elements += item('Flow', 'type="xbrli:monetaryItemType" xbrli:periodType="duration"'); m.labels.push({ c: 'demo_Flow' }); };
  assert.deepEqual(codes(flow), ['monetaryConceptWithoutBalance']); assert.deepEqual(codes(m => { flow(m); m.def.push(a(ANCHOR, AR.widerNarrower, 'NetCash', 'demo_Flow')); }), []);
  const type = (facet: string) => (m: M) => { m.elements += `<xsd:complexType name="stockType"><xsd:simpleContent><xsd:restriction base="xbrli:monetaryItemType">${facet}</xsd:restriction></xsd:simpleContent></xsd:complexType>`; };
  assert.deepEqual(codes(type('<xsd:attributeGroup ref="xbrli:numericItemAttrs"/>')), ['customDataTypeDuplicatingXbrlOrDtrEntry']); assert.deepEqual(codes(type('<xsd:maxInclusive value="5"/>')), []);
  assert.deepEqual(codes(m => { m.elements += item('XMember', 'type="xbrli:stringItemType" abstract="true" xbrli:periodType="duration"'); m.labels.push({ c: 'demo_XMember' }); m.def.push(a(BS, AR.dimensionDomain, 'EquityAxis', 'EquityMember'), a(BS, AR.domainMember, 'EquityMember', 'demo_XMember')); }), ['domainMemberWrongDataType']);
});

test('presentation: repeated line items and unused elements', () => {
  const twice = (x: string, y: string) => (m: M) => { m.pre[0]!.x = x; m.pre.push(a(BS, AR.parentChild, 'BalanceAbstract', 'Assets', y)); }, p = (r: string) => `preferredLabel="http://www.xbrl.org/2003/role/${r}"`;
  assert.deepEqual(codes(twice('', '')), ['missingPreferredLabelRole']); assert.deepEqual(codes(twice(p('periodStartLabel'), p('periodEndLabel'))), []);
  assert.deepEqual(codes(m => m.cal.push(a(BS, AR.summation11, 'Assets', 'Inventories', 'weight="1"'))), ['UsableConceptsNotAppliedByTaggedFacts']);
  assert.deepEqual(codes(m => { m.pre.splice(2, 1); }), ['UsableConceptsNotIncludedInPresentationLink']);
  assert.deepEqual(codes(m => { m.cal[0]!.ar = AR.summation; }), ['IncorrectSummationItemArcroleUsed']);
});

test('files: missing, combined, misnamed', () => {
  assert.deepEqual(codes(m => { m.drop = ['demo-2025-12-31_cal.xml']; }), ['extensionTaxonomyWrongFilesStructure']);
  assert.deepEqual(codes(m => { m.drop = ['demo-2025-12-31_cal.xml']; m.files['demo-2025-12-31_pre.xml'] = LB(links('presentation', m.pre) + links('calculation', m.cal)); }), ['linkbasesNotSeparateFiles']);
  assert.deepEqual(codes(m => { m.drop = ['demo-2025-12-31_cal.xml']; m.files['demo-20251231_cal.xml'] = LB(links('calculation', m.cal)); }), ['extensionTaxonomyDocumentNameDoesNotFollowNamingConvention']);
  assert.deepEqual(codes(m => { m.drop = ['demo-2025-12-31_cal.xml']; m.files['a-very-long-company-name-2025-12-31_cal.xml'] = LB(links('calculation', m.cal)); }), ['baseComponentInNameOfTaxonomyFileExceedsTwentyCharacters']);
});

test('entry points: version by financial year, browsing files, IAS 1 with IFRS 18', () => {
  const old = (m: M) => { m.imports += '<xsd:import namespace="o" schemaLocation="https://www.esma.europa.eu/taxonomy/2022-03-24/esef_cor.xsd"/>'; };
  assert.deepEqual(codes(old), ['incorrectEsefTaxonomyVersionUsed']); assert.deepEqual(codes(m => { old(m); m.start = '2024-07-01'; m.end = '2025-06-30'; }), []);
  assert.deepEqual(codes(m => { m.imports = `<xsd:import namespace="o" schemaLocation="${IFRS}"/>`; }), ['requiredEntryPointNotImported']);
  const ref = (...u: string[]) => (m: M) => { m.refs = u.map(x => `<link:linkbaseRef xlink:type="simple" xlink:href="${x}"/>`).join(''); };
  assert.deepEqual(codes(ref(`${I}/labels/lab_ias_1-en_${V}.xml`, `${E}/esef_cor-lab-it.xml`, `${E}/esef_ias_1_cor-lab-it.xml`)), []);
  assert.deepEqual(codes(ref(`${E}/esef_ias_1-gen-en.xml`)), ['relationshipsEntryPointReferenced']);
  assert.deepEqual(codes(ref(`${I}/labels/lab_ias_1-en_${V}.xml`, `${I}/labels-ea/lab_ifrs_18-en_${V}.xml`)), ['ias1AndIfrs18TaxonomyFilesMixed']);
});
