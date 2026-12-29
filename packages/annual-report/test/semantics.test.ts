import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseXml } from '../src/xml.ts';
import { Dts } from '../src/dts.ts';
import { applyBase, defaultMembers, type BaseTaxonomy } from '../src/base.ts';
import { bind, extract } from '../src/ixbrl.ts';
import { compileFormulas, evaluateFormulas, parse, vEqual } from '../src/formula.ts';
import { add, cmp, div, interval, num, round, text } from '../src/decimal.ts';
import { calculate, xbrlCalc } from '../src/rules/xbrl-calc.ts';
import { DimensionModel, dimsOf, xbrlDims } from '../src/rules/xbrl-dims.ts';
import type { Ctx } from '../src/engine.ts';
import { AR } from '../src/ns.ts';

// An invented company, one page, and a base taxonomy of a dozen concepts.
const XI = 'http://www.xbrl.org/2003/instance', XS = 'http://www.w3.org/2001/XMLSchema', B = 'http://demo.example/base', DOC = B + '/esef_cor.xsd';
const types = [`${XI}#monetaryItemType`, `${XI}#stringItemType`, `${XI}#pureItemType`], kinds = ['monetary', 'string', 'pure'];
const NAMES: [string, number, string, string][] = [['Total', 0, 'instant', 'item'], ['PartA', 0, 'instant', 'item'], ['PartB', 0, 'instant', 'item'], ['Equity', 0, 'instant', 'item'], ['Capital', 0, 'instant', 'item'], ['Name', 1, 'duration', 'item'], ['Change', 0, 'duration', 'item'], ['EquityTable', 1, 'duration', 'hypercube'], ['EquityAxis', 1, 'duration', 'dimension'], ['EquityDomain', 1, 'duration', 'item'], ['CapitalMember', 1, 'duration', 'item'], ['OtherMember', 1, 'duration', 'item'], ['Rate', 2, 'duration', 'item']];
const at = (n: string) => NAMES.findIndex(x => x[0] === n), key = (n: string) => `${B}#${n}`;
const base = (): BaseTaxonomy => ({ version: '2025-03-27', docs: [DOC], ns: [B], types, typeBases: [[`${XI}#monetaryItemType`, `${XI}#monetary`], [`${XI}#monetary`, `${XS}#decimal`], [`${XI}#stringItemType`, `${XS}#string`], [`${XI}#pureItemType`, `${XS}#decimal`]], roles: [], arcroles: [], defaults: [[at('EquityAxis'), at('EquityDomain')]], concepts: NAMES.map(([n, t, p, sg]) => [0, n, 'b_' + n, t, kinds[t] as 'monetary', p, '', 0, 1, sg, 0]) });
interface F { c: string; ctx?: string; v: string; x?: string }
const fact = (f: F, i: number) => `<ix:nonFraction id="f${i}" name="b:${f.c}" contextRef="${f.ctx ?? 'i'}" unitRef="EUR" ${/decimals|precision/.test(f.x ?? '') ? '' : 'decimals="0"'} ${f.v.startsWith('-') ? 'sign="-"' : ''} ${f.x ?? ''}>${f.v.replace('-', '')}</ix:nonFraction>`;
const member = (m: string) => `<xbrli:scenario><xbrldi:explicitMember dimension="b:EquityAxis">b:${m}</xbrldi:explicitMember></xbrli:scenario>`;
function report(facts: F[], more = '', contexts = '') {
  const who = '<xbrli:entity><xbrli:identifier scheme="http://demo.example">DEMO</xbrli:identifier></xbrli:entity>', c = (id: string, p: string, s = '') => `<xbrli:context id="${id}">${who}<xbrli:period>${p}</xbrli:period>${s}</xbrli:context>`; const now = '<xbrli:instant>2025-12-31</xbrli:instant>', old = '<xbrli:instant>2024-12-31</xbrli:instant>', year = '<xbrli:startDate>2025-01-01</xbrli:startDate><xbrli:endDate>2025-12-31</xbrli:endDate>';
  return extract([parseXml(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:xbrli="${XI}" xmlns:xbrldi="http://xbrl.org/2006/xbrldi" xmlns:iso4217="http://www.xbrl.org/2003/iso4217" xmlns:b="${B}">${c('i', now)}${c('p', old)}${c('d', year)}${c('cap', now, member('CapitalMember'))}${c('oth', now, member('OtherMember'))}${contexts.replaceAll('WHO', who)}<xbrli:unit id="EUR"><xbrli:measure>iso4217:EUR</xbrli:measure></xbrli:unit>${facts.map(fact).join('')}${more}</html>`, 'package:/demo.xhtml')]);
}
type Arc = [arcrole: string, from: string, to: string, x?: string];
function load(facts: F[], arcs: Arc[] = [], b = base(), more = '', contexts = '') {
  const lb = `<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xbrldt="http://xbrl.org/2005/xbrldt"><link:definitionLink xlink:type="extended" xlink:role="http://demo.example/role/A">${NAMES.map(([n]) => `<link:loc xlink:type="locator" xlink:href="${DOC}#b_${n}" xlink:label="${n}"/>`).join('')}${arcs.map(([ar, f, t, x], i) => `<link:arc xlink:type="arc" xlink:arcrole="${ar}" xlink:from="${f}" xlink:to="${t}" order="${i + 1}" ${x ?? ''}/>`).join('')}</link:definitionLink></link:linkbase>`;
  const dts = new Dts({ get: u => u === 'package:/lb.xml' ? lb : undefined }); applyBase(dts, b); dts.load('package:/lb.xml'); dts.imports.push({ from: 'package:/demo.xhtml', to: DOC, kind: 'schemaRef' }); const inst = report(facts, more, contexts); bind(inst, dts); return { inst, dts, base: b };
}
const found: { code: string; message: string; evidence: unknown[] }[] = []; const ctx = (l: ReturnType<typeof load>): Ctx => { found.length = 0; return { ...l, tagged: true, lang: 'en', version: '2025-03-27', add: (f: any) => { found.push({ evidence: [], ...f }); } } as unknown as Ctx; };

test('decimals are exact and round half to even', () => {
  assert.equal(text(add(num('0.1')!, num('0.2')!)), '0.3'); assert.equal(text(num('-1.50')!), '-1.5'); assert.equal(num('n/a'), undefined); assert.equal(num('1e3')!.n, 1000n);
  assert.equal(text(round(num('2500')!, -3)), '2000'); assert.equal(text(round(num('3500')!, -3)), '4000'); assert.equal(text(round(num('-2501')!, -3)), '-3000'); assert.equal(div(num('1')!, num('0')!), undefined); assert.equal(cmp(div(num('1')!, num('4')!)!, num('0.25')!), 0);
  const { lo, hi } = interval(num('1000')!, -3); assert.equal(text(lo), '500'); assert.equal(text(hi), '1500'); assert.equal(text(interval(num('2')!, 0).lo), '1.5');
});

const SUM: Arc[] = [[AR.summation11, 'Total', 'PartA', 'weight="1"'], [AR.summation11, 'Total', 'PartB', 'weight="1"']];
test('Calculations 1.1 accepts what rounding explains and nothing more', () => {
  const k = 'decimals="-3"', go = (t: string) => calculate(load([{ c: 'Total', v: t, x: k }, { c: 'PartA', v: '4000', x: k }, { c: 'PartB', v: '5000', x: k }], SUM)).map(b => b.ok);
  assert.deepEqual(go('9000'), [true]); assert.deepEqual(go('10000'), [true]); assert.deepEqual(go('11000'), [false]);
  assert.deepEqual(calculate(load([{ c: 'Total', v: '1' }], SUM)), [], 'nothing to add up'); assert.deepEqual(calculate(load([{ c: 'Total', v: '1' }, { c: 'PartA', v: '2', ctx: 'p' }], SUM)), [], 'another period');
});
test('XBRL 2.1 calculations round the sum to the accuracy of the total', () => {
  const old: Arc[] = SUM.map(([, ...r]) => [AR.summation, ...r]), k = 'decimals="-3"'; const go = (t: string) => calculate(load([{ c: 'Total', v: t, x: k }, { c: 'PartA', v: '4000', x: k }, { c: 'PartB', v: '5000', x: k }], old)).map(b => [b.version, b.ok]); assert.deepEqual(go('9000'), [['1.0', true]]); assert.deepEqual(go('10000'), [['1.0', false]]);
});
test('duplicates narrow the interval; contradictory ones say nothing', () => {
  const d = (a: string, b: string) => calculate(load([{ c: 'Total', v: '9000', x: 'decimals="-3"' }, { c: 'Total', v: a }, { c: 'PartA', v: b }], SUM)); assert.equal(d('9200', '9200')[0]!.ok, true); assert.equal(d('9200', '9100')[0]!.ok, false); assert.equal(d('7000', '9000').length, 0);
});
test('negative weights and the finding a reader gets', () => {
  const arcs: Arc[] = [SUM[0]!, [AR.summation11, 'Total', 'PartB', 'weight="-1"']]; assert.equal(calculate(load([{ c: 'Total', v: '3' }, { c: 'PartA', v: '10' }, { c: 'PartB', v: '7' }], arcs))[0]!.ok, true);
  xbrlCalc.run(ctx(load([{ c: 'Total', v: '100' }, { c: 'PartA', v: '10' }, { c: 'PartB', v: '-7' }], SUM))); assert.equal(found.length, 1); assert.match(found[0]!.message, /reported 100, the 2 reported components add up to 3, difference 97/); assert.equal(found[0]!.evidence.length, 3);
});

const CUBE: Arc[] = [[AR.all, 'Equity', 'EquityTable', 'xbrldt:closed="true" xbrldt:contextElement="scenario"'], [AR.domainMember, 'Equity', 'Capital'], [AR.hypercubeDimension, 'EquityTable', 'EquityAxis'], [AR.dimensionDomain, 'EquityAxis', 'EquityDomain'], [AR.domainMember, 'EquityDomain', 'CapitalMember']];
test('hypercubes: members, inheritance, defaults', () => {
  const l = load([{ c: 'Equity', v: '1' }, { c: 'Capital', v: '1', ctx: 'cap' }, { c: 'Capital', v: '1', ctx: 'oth' }, { c: 'Total', v: '1', ctx: 'oth' }], CUBE), m = new DimensionModel(l), r = l.inst.facts.map(f => m.check(f.key, dimsOf(f.ctx!)));
  assert.deepEqual([r[0], r[1], r[3]], [undefined, undefined, undefined]); assert.match(r[2]!, /OtherMember is not a member of EquityAxis/);
  const unusable = new DimensionModel(load([], CUBE.map(a => a[2] === 'CapitalMember' ? [...a.slice(0, 3), 'xbrldt:usable="false"'] as unknown as Arc : a))); assert.ok(unusable.check(key('Equity'), dimsOf(l.inst.facts[1]!.ctx!)));
  const none = base(); none.defaults = []; assert.match(new DimensionModel(load([], CUBE, none)).check(key('Equity'), dimsOf(l.inst.facts[0]!.ctx!))!, /required and has no default/);
});
test('line items the base taxonomy blocks need a hypercube of the extension', () => {
  const b = base(); b.blocked = [at('Total'), at('Equity')]; xbrlDims.run(ctx(load([{ c: 'Total', v: '1' }, { c: 'Equity', v: '1' }], CUBE, b))); assert.deepEqual(found.map(f => f.code), ['dimensionallyInvalid']); assert.match(found[0]!.message, /b:Total.*not linked to any hypercube/);
});
test('contexts: explicit default, undefined and repeated axes', () => {
  const c = (id: string, s: string) => `<xbrli:context id="${id}">WHO<xbrli:period><xbrli:instant>2025-12-31</xbrli:instant></xbrli:period><xbrli:scenario>${s}</xbrli:scenario></xbrli:context>`, e = (d: string, m: string) => `<xbrldi:explicitMember dimension="b:${d}">b:${m}</xbrldi:explicitMember>`; const go = (s: string, arcs: Arc[] = []) => { xbrlDims.run(ctx(load([], arcs, base(), '', c('x', s)))); return found.map(f => f.code); };
  assert.deepEqual(go(e('EquityAxis', 'EquityDomain')), ['defaultMemberUsed']); assert.deepEqual(go(e('Nothing', 'EquityDomain')), ['undefinedDimension']); assert.deepEqual(go(e('EquityAxis', 'Nothing')), ['undefinedMember']); assert.deepEqual(go(e('EquityAxis', 'CapitalMember') + e('EquityAxis', 'OtherMember')), ['repeatedDimension']); assert.deepEqual(go(e('Total', 'CapitalMember')), ['notADimension']);
  const cut: Arc[] = [[AR.dimensionDefault, 'EquityAxis', 'EquityDomain', 'use="prohibited" priority="9"']]; assert.equal(defaultMembers(base(), load([], cut).dts).size, 0); assert.deepEqual(go(e('EquityAxis', 'EquityDomain'), cut), []);
});

const FL = (body: string) => parseXml(`<link:linkbase xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:gen="http://xbrl.org/2008/generic" xmlns:va="http://xbrl.org/2008/assertion/value" xmlns:variable="http://xbrl.org/2008/variable" xmlns:cf="http://xbrl.org/2008/filter/concept" xmlns:df="http://xbrl.org/2008/filter/dimension" xmlns:pf="http://xbrl.org/2008/filter/period" xmlns:gf="http://xbrl.org/2008/filter/general" xmlns:xs="${XS}" xmlns:b="${B}"><gen:link xlink:type="extended" xlink:role="r">${body}</gen:link></link:linkbase>`, 'http://demo.example/esef_cor-for.xml');
let n = 0; const res = (tag: string, l: string, x: string, inside = '') => `<${tag} xlink:type="resource" xlink:label="${l}" ${x}>${inside}</${tag}>`, arc = (ar: string, f: string, t: string, x = '') => `<gen:arc xlink:type="arc" xlink:arcrole="http://xbrl.org/arcrole/${ar}" xlink:from="${f}" xlink:to="${t}" order="${++n}" ${x}/>`;
const name = (c: string) => (l: string) => res('cf:conceptName', l, '', `<cf:concept><cf:qname>b:${c}</cf:qname></cf:concept>`), dim = (m: string) => (l: string) => res('df:explicitDimension', l, '', `<df:dimension><df:qname>b:EquityAxis</df:qname></df:dimension><df:member><df:qname>b:${m}</df:qname></df:member>`), boundary = (e: string, v: string) => (l: string) => res('pf:instantDuration', l, `boundary="${e}" variable="${v}"`);
interface V { x?: string; f: (((l: string) => string) | [(l: string) => string, string])[] }
const assertion = (id: string, expr: string, vars: Record<string, V | string>, extra = '') => res('va:valueAssertion', id, `id="${id}" test="${expr}" aspectModel="dimensional" implicitFiltering="true"`) + extra + Object.entries(vars).map(([v, d]) => { const l = `${id}_${v}`; const set = arc('2008/variable-set', id, l, `name="${v}"`); return typeof d === 'string' ? res('variable:generalVariable', l, d) + set : res('variable:factVariable', l, d.x ?? 'bindAsSequence="false"') + set + d.f.map((f, i) => { const [g, x] = Array.isArray(f) ? f : [f, 'cover="true"']; return g(`${l}_${i}`) + arc('2008/variable-filter', l, `${l}_${i}`, x); }).join(''); }).join('');
function evaluate(body: string, facts: F[], more = '') { const b = base(), l = load(facts, [], b, more); b.formulas = compileFormulas(FL(body), [], b, l.dts); const r = evaluateFormulas(b, l.inst, l.dts, { use: () => true }); return { ...r, ids: r.failed.map(x => x.facts.map(f => f.id).join('+')) }; }

test('implicit filtering pairs facts of the same period and lets a covered axis differ', () => {
  const eq = assertion('eq', '$a eq $b', { a: { f: [name('Capital'), dim('EquityDomain')] }, b: { f: [name('Equity'), dim('CapitalMember')] } });
  assert.deepEqual(evaluate(eq, [{ c: 'Capital', v: '5' }, { c: 'Equity', v: '5', ctx: 'cap' }, { c: 'Capital', v: '9', ctx: 'p' }, { c: 'Equity', v: '7', ctx: 'oth' }]).ids, []); assert.deepEqual(evaluate(eq, [{ c: 'Capital', v: '5' }, { c: 'Equity', v: '6', ctx: 'cap' }]).ids, ['f0+f1']);
  assert.equal(evaluate(eq, [{ c: 'Capital', v: '5' }]).evaluated, 0, 'no partner, no evaluation');
});
test('complement, sequence, fallback and period boundaries', () => {
  const sum = assertion('sum', '$t eq sum($p)', { t: { f: [name('Equity'), dim('EquityDomain')] }, p: { x: 'bindAsSequence="true"', f: [name('Equity'), [dim('EquityDomain'), 'cover="true" complement="true"']] } }); assert.deepEqual(evaluate(sum, [{ c: 'Equity', v: '5' }, { c: 'Equity', v: '2', ctx: 'cap' }, { c: 'Equity', v: '3', ctx: 'oth' }]).ids, []); assert.deepEqual(evaluate(sum, [{ c: 'Equity', v: '5' }, { c: 'Equity', v: '2', ctx: 'cap' }]).ids, ['f0+f1']);
  const roll = assertion('roll', '$open + $adj + $change eq $close', { open: { f: [name('Equity'), boundary('start', 'change')] }, adj: { x: 'bindAsSequence="false" fallbackValue="0"', f: [name('Capital'), boundary('start', 'change')] }, change: { f: [name('Change')] }, close: { f: [name('Equity'), boundary('end', 'change')] } }); const f = (close: string): F[] => [{ c: 'Equity', v: '10', ctx: 'p' }, { c: 'Change', v: '4', ctx: 'd' }, { c: 'Equity', v: close }];
  assert.equal(evaluate(roll, f('14')).evaluated, 1); assert.deepEqual(evaluate(roll, f('14')).ids, []); assert.equal(evaluate(roll, f('15')).failed.length, 1); assert.deepEqual(evaluate(roll, [...f('15'), { c: 'Capital', v: '1', ctx: 'p' }]).ids, []);
});
test('general variables read contexts; nothing selected means nothing evaluated', () => {
  const t = assertion('dates', 'count(distinct-values($d)) ge 3', { d: 'select="//xbrli:instant" bindAsSequence="true"' }), u = assertion('role', 'empty($r)', { r: 'select="data(//link:footnote/@role)" bindAsSequence="false"' }); assert.equal(evaluate(t, []).failed.length, 1); assert.equal(evaluate(u, []).evaluated, 0);
});
test('duplicates are compared at the lower accuracy', () => {
  const dup = assertion('dup', 'xfi:v-equal($a,$b)', { a: { f: [] }, b: { f: [] } }), k = 'decimals="-3"'; assert.deepEqual(evaluate(dup, [{ c: 'Total', v: '9000', x: k }, { c: 'Total', v: '9200' }]).ids, []); assert.deepEqual(evaluate(dup, [{ c: 'Total', v: '9000', x: k }, { c: 'Total', v: '9700' }]).ids, ['f0+f1']); const [a, b] = load([{ c: 'Total', v: '1' }, { c: 'Total', v: '1' }]).inst.facts; assert.equal(vEqual(a!, b!), true);
});
test('expressions the engine cannot run fail when the taxonomy is built', () => {
  assert.throws(() => parse('fn:doc("x")')); assert.throws(() => parse('$a eq')); assert.doesNotThrow(() => parse("if (not(empty($a))) then ($a eq \"x\") else true()")); assert.throws(() => evaluate(assertion('x', '$a gt 0', { a: { f: [name('NotThere')] } }), []), /unknown concept/);
});
