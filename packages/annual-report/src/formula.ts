/**
 * XBRL Formula 1.0 as the ESEF taxonomy uses it: value and existence assertions, fact/general variables, filters, implicit filtering.
 * compileFormulas() runs at build time and turns a formula linkbase into compact JSON; evaluateFormulas() runs in the browser.
 */
import type { XDoc, XEl } from './xml.ts';
import type { Dts } from './dts.ts';
import type { BaseTaxonomy } from './base.ts';
import { baseKey, defaultMembers } from './base.ts';
import { serialize, unitKey, type Context, type Fact, type Instance, type Unit } from './ixbrl.ts';
import { AR, K, NS } from './ns.ts';
import { add, cmp, div, eqRounded, mul, neg, num, text as decText, ZERO, type Dec } from './decimal.ts';

// ---------- compiled form ----------
export type Filter = { /** complement */ n?: 1; /** does not cover its aspect */ nc?: 1 } & (
  | { t: 'concept'; q: number[] } | { t: 'type'; q: string } | { t: 'group'; q: string }
  | { t: 'dim'; d: number; /** members; absent = any value */ m?: number[] } | { t: 'dimOf'; d: number; v: string; /** member → related members */ r: Record<number, number[]> }
  | { t: 'expr'; e: string } | { t: 'boundary'; b: 'start' | 'end'; v: string } | { t: 'measure'; e: string } | { t: 'or' | 'and'; f: Filter[] });
export interface Variable { n: string; /** fact variable, general variable (expression) or parameter */ k: 'fact' | 'general' | 'param'; seq?: 1; nils?: 1; matches?: 1; f?: Filter[]; e?: string; fb?: string }
export interface Assertion { id: string; k: 'value' | 'exists'; test: string; sev: 'ERROR' | 'WARNING' | 'OK'; vars: Variable[]; group?: Filter[]; pre?: string[]; msg?: string; /** linkbase file name: esef_cor-for.xml, or esef_all-for.xml which only counts when the report uses esef_all.xsd */ src: string }

const AF = 'http://xbrl.org/arcrole/';
/** Compiles one formula linkbase. `messages` are the generic-message linkbases in the wanted language. */
export function compileFormulas(doc: XDoc, messages: XDoc[], b: BaseTaxonomy, dts: Dts): Assertion[] {
  const index = new Map(b.concepts.map((_, i) => [baseKey(b, i), i])); const src = doc.uri.split('/').pop()!; const out: Assertion[] = [], msgs = new Map<string, string>();
  const X = NS.xlink, qn = (e: XEl | undefined): string => { const q = e && e.qname(e.text()); return q ? K(q[0], q[1]) : ''; };
  const concept = (e: XEl | undefined): number => { const i = index.get(qn(e)); if (i === undefined) throw new Error(`${src}: unknown concept ${e?.text()}`); return i; };
  for (const m of [doc, ...messages]) for (const l of m.root.elements()) { if (l.attr('type', X) !== 'extended') continue; const res = new Map<string, XEl[]>(), locs = new Map<string, string>();
    for (const e of l.elements()) { const lab = e.attr('label', X) ?? ''; if (e.attr('type', X) === 'resource') { const a = res.get(lab); if (a) a.push(e); else res.set(lab, [e]); } else if (e.attr('type', X) === 'locator') locs.set(lab, (e.attr('href', X) ?? '').split('#').pop()!); }
    for (const a of l.elements()) if (a.attr('arcrole', X) === AF + '2010/assertion-unsatisfied-message') { const id = locs.get(a.attr('from', X)!) ?? res.get(a.attr('from', X)!)?.[0]?.attr('id'); const r = res.get(a.attr('to', X)!)?.[0]; if (id && r && !msgs.has(id)) msgs.set(id, r.text().replace(/\s+/g, ' ').trim()); } }
  for (const l of doc.root.elements()) { if (l.attr('type', X) !== 'extended') continue; const res = new Map<string, XEl[]>(), arcs = new Map<string, XEl[]>(), locs = new Map<string, string>();
    const put = (m: Map<string, XEl[]>, k: string, e: XEl) => { const a = m.get(k); if (a) a.push(e); else m.set(k, [e]); };
    for (const e of l.elements()) { const ty = e.attr('type', X), lab = e.attr('label', X) ?? ''; if (ty === 'resource') put(res, lab, e); else if (ty === 'arc') put(arcs, e.attr('from', X) ?? '', e); else if (ty === 'locator') locs.set(lab, e.attr('href', X) ?? ''); }
    const arcsOf = (e: XEl, role: string) => (arcs.get(e.attr('label', X) ?? '') ?? []).filter(a => a.attr('arcrole', X) === AF + role).sort((x, y) => +(x.attr('order') ?? 1) - +(y.attr('order') ?? 1));
    const filters = (e: XEl, role: string): Filter[] => arcsOf(e, role).flatMap(a => (res.get(a.attr('to', X)!) ?? []).map(r => { const f = filter(r); if (a.attr('complement') === 'true') f.n = 1; if (a.attr('cover') !== 'true') f.nc = 1; return f; }));
    const filter = (e: XEl): Filter => { switch (e.local) {
      case 'conceptName': return { t: 'concept', q: [...e.find('qname')].map(concept) };
      case 'conceptDataType': return { t: 'type', q: [...e.find('qname')].map(qn)[0] ?? exprQName([...e.find('qnameExpression')][0]!.text()) };
      case 'conceptSubstitutionGroup': return { t: 'group', q: qn([...e.find('qname')][0]) };
      case 'explicitDimension': { const d = concept(e.child('dimension')?.child('qname')), ms = [...e.elements()].filter(x => x.local === 'member'); const rel = ms.find(m => m.child('variable'));
        if (rel) { const r: Record<number, number[]> = {}, role = rel.child('linkrole')!.text().trim(), arc = rel.child('arcrole')!.text().trim(), axis = rel.child('axis')!.text().trim(); if (axis !== 'child') throw new Error(`${src}: axis ${axis}`); for (const a of dts.rels(arc, role)) { const f = index.get(a.from), t = index.get(a.to); if (f !== undefined && t !== undefined) (r[f] ??= []).push(t); } return { t: 'dimOf', d, v: rel.child('variable')!.text().trim(), r }; }
        return ms.length ? { t: 'dim', d, m: ms.map(m => concept(m.child('qname'))) } : { t: 'dim', d }; }
      case 'general': return { t: 'expr', e: e.attr('test') ?? 'true()' };
      case 'instantDuration': return { t: 'boundary', b: e.attr('boundary') as 'start' | 'end', v: e.attr('variable') ?? '' };
      case 'singleMeasure': return { t: 'measure', e: [...e.find('qnameExpression')][0]!.text().trim() };
      case 'orFilter': case 'andFilter': { const f = filters(e, '2008/boolean-filter'); // thousands of names in one "or" become one set
        if (e.local === 'orFilter' && f.every(x => x.t === 'concept' && !x.n && !x.nc)) return { t: 'concept', q: f.flatMap(x => x.t === 'concept' ? x.q : []) }; return { t: e.local === 'orFilter' ? 'or' : 'and', f }; }
      default: throw new Error(`${src}: filter ${e.name} is not supported`); } };
    for (const v of [...l.elements()].filter(e => (e.local === 'valueAssertion' || e.local === 'existenceAssertion') && e.attr('type', X) === 'resource')) {
      if (v.attr('aspectModel') !== 'dimensional' || v.attr('implicitFiltering') !== 'true') throw new Error(`${src}: ${v.attr('id')} uses another aspect model`);
      const vars = arcsOf(v, '2008/variable-set').map((a): Variable => { const r = res.get(a.attr('to', X)!)![0]!, n = a.attr('name')!, seq = r.attr('bindAsSequence') === 'true' ? { seq: 1 as const } : {};
        if (r.local === 'parameter') return { n, k: 'param', e: r.attr('name'), ...(r.attr('select') ? { fb: r.attr('select')! } : {}) }; if (r.local === 'generalVariable') return { n, k: 'general', e: r.attr('select')!, ...seq };
        const f = filters(r, '2008/variable-filter'); return { n, k: 'fact', ...seq, ...(f.length ? { f } : {}), ...(r.attr('nils') === 'true' ? { nils: 1 as const } : {}), ...(r.attr('matches') === 'true' ? { matches: 1 as const } : {}), ...(r.attr('fallbackValue') ? { fb: r.attr('fallbackValue')! } : {}) }; });
      const sev = (arcs.get(v.attr('label', X)!) ?? []).filter(a => a.attr('arcrole', X) === AF + '2016/assertion-unsatisfied-severity').map(a => (locs.get(a.attr('to', X)!) ?? '').split('#')[1])[0] as Assertion['sev'] | undefined;
      const group = filters(v, '2008/variable-set-filter').map(f => { delete f.nc; return f; }), pre = arcsOf(v, '2008/variable-set-precondition').flatMap(a => (res.get(a.attr('to', X)!) ?? []).map(r => r.attr('test')!)); const id = v.attr('id')!, msg = msgs.get(id);
      const a: Assertion = { id, k: v.local === 'valueAssertion' ? 'value' : 'exists', test: v.attr('test') ?? '. gt 0', sev: sev ?? 'ERROR', vars, ...(group.length ? { group } : {}), ...(pre.length ? { pre } : {}), ...(msg ? { msg } : {}), src };
      for (const e of [a.test, ...(a.pre ?? []), ...vars.filter(x => x.k === 'general').map(x => x.e!)]) parse(e); // an expression the browser cannot run must fail the build
      out.push(a); } }
  return out;
}
const exprQName = (s: string): string => { const m = /^\s*QName\s*\(\s*'([^']*)'\s*,\s*'(?:[^':]*:)?([^']*)'\s*\)\s*$/.exec(s); if (!m) throw new Error('QName expression ' + s); return K(m[1]!, m[2]!); };

// ---------- XPath 2.0 subset ----------
type Ast = { o: 'num'; v: Dec } | { o: 'str'; v: string } | { o: 'var'; n: string } | { o: 'dot' } | { o: 'attr'; p: string; n: string } | { o: 'path'; s: string[]; a?: string } | { o: 'call'; f: string; a: Ast[] } | { o: 'if'; c: Ast; t: Ast; e: Ast } | { o: 'neg'; a: Ast } | { o: 'bin'; f: string; a: Ast; b: Ast };
const memo = new Map<string, Ast>();
export function parse(src: string): Ast {
  const hit = memo.get(src); if (hit) return hit; const T = [...src.matchAll(/\s*(?:(\d+(?:\.\d+)?)|"([^"]*)"|'([^']*)'|\$([\w][\w.-]*)|(\/\/?|@|,|\(|\)|\+|-|\*|<=|>=|!=|=|<|>|\.)|([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?))/gy)]; const len = T.reduce((n, t) => n + t[0].length, 0); if (src.slice(len).trim()) throw new Error(`Cannot parse "${src}" at "${src.slice(len, len + 20)}"`);
  let i = 0; const pk = (k = 0) => T[i + k], sym = (s: string) => pk()?.[5] === s, word = (s: string) => pk()?.[6] === s, need = (s: string) => { if (!sym(s) && !word(s)) throw new Error(`Expected ${s} in "${src}"`); i++; };
  const bin = (sub: () => Ast, ops: string[]) => () => { let a = sub(); for (;;) { const t = pk(), o = t?.[5] ?? t?.[6]; if (!o || !ops.includes(o)) return a; i++; a = { o: 'bin', f: o, a, b: sub() }; } };
  const prim = (): Ast => { const t = pk(); if (!t) throw new Error(`Unexpected end of "${src}"`); i++; if (t[1] !== undefined) return { o: 'num', v: num(t[1])! }; if (t[2] !== undefined || t[3] !== undefined) return { o: 'str', v: (t[2] ?? t[3])! }; if (t[4]) return { o: 'var', n: t[4] };
    if (t[5] === '(') { if (sym(')')) { i++; return { o: 'call', f: '()', a: [] }; } const e = expr(); need(')'); return e; } if (t[5] === '.') return { o: 'dot' }; if (t[5] === '@') { const n = pk()![6]!.split(':'); i++; return { o: 'attr', p: n.length > 1 ? n[0]! : '', n: n.at(-1)! }; }
    if (t[5] === '//') { const s: string[] = []; let a: string | undefined; const step = () => { if (sym('@')) { i++; a = pk()![6]!; } else s.push(pk()![6]!); i++; }; step(); while (sym('/')) { i++; step(); } return { o: 'path', s, ...(a ? { a } : {}) }; }
    if (t[6]) { if (t[6] === 'if') { need('('); const c = expr(); need(')'); need('then'); const x = expr(); need('else'); return { o: 'if', c, t: x, e: expr() }; } need('('); const a: Ast[] = []; while (!sym(')')) { a.push(expr()); if (sym(',')) i++; } i++; const f = t[6].replace(/^fn:/, ''); if (!FN.has(f)) throw new Error(`Function ${f} is not supported`); return { o: 'call', f, a }; } throw new Error(`Unexpected "${t[0]}" in "${src}"`); };
  const unary = (): Ast => { if (sym('-')) { i++; return { o: 'neg', a: unary() }; } if (sym('+')) i++; return prim(); };
  const expr: () => Ast = bin(bin(bin(bin(bin(unary, ['*', 'div']), ['+', '-']), ['eq', 'ne', 'lt', 'le', 'gt', 'ge', '=', '!=', '<', '<=', '>', '>=']), ['and']), ['or']);
  const a = expr(); if (i !== T.length) throw new Error(`Trailing text in "${src}"`); memo.set(src, a); return a;
}
const FN = new Set(['()', 'not', 'empty', 'exists', 'count', 'distinct-values', 'sum', 'abs', 'matches', 'string', 'true', 'false', 'data', 'QName', 'node-name', 'xfi:identifier-scheme', 'xfi:v-equal', 'xfi:unit', 'xfi:unit-numerator', 'xfi:unit-denominator', 'xfi:measure-name', 'xff:has-fallback-value']);
const isEl = (x: unknown): x is XEl => typeof x === 'object' && x !== null && 'children' in x; const isDec = (x: unknown): x is Dec => typeof x === 'object' && x !== null && 'n' in x && 's' in x; const isFact = (x: unknown): x is Fact => typeof x === 'object' && x !== null && 'idx' in x;
type Item = Dec | string | boolean | Fact | XEl | { u: Unit };
interface Env { get(n: string): Item[]; fallback(n: string): boolean; dot?: Item; path(steps: string[], attr?: string): Item[] }
const atom = (x: Item): Dec | string | boolean => isFact(x) ? x.concept?.numeric ? num(x.value) ?? x.value : x.value : isEl(x) ? x.text() : typeof x === 'object' && 'u' in x ? '' : x;
const show = (v: Dec | string | boolean) => isDec(v) ? decText(v) : String(v);
const bool = (s: Item[]): boolean => { if (!s.length) return false; const x = s[0]!; if (isFact(x) || isEl(x)) return true; return typeof x === 'boolean' ? x : isDec(x) ? x.n !== 0n : x !== ''; };
const compare = (f: string, a: Dec | string | boolean, b: Dec | string | boolean): boolean => { const x = typeof a === 'string' && isDec(b) ? num(a) ?? a : a, y = typeof b === 'string' && isDec(a) ? num(b) ?? b : b; const c = isDec(x) && isDec(y) ? cmp(x, y) : show(x) < show(y) ? -1 : show(x) > show(y) ? 1 : 0;
  switch (f) { case 'eq': case '=': return c === 0; case 'ne': case '!=': return c !== 0; case 'lt': case '<': return c < 0; case 'le': case '<=': return c <= 0; case 'gt': case '>': return c > 0; default: return c >= 0; } };
function run(a: Ast, v: Env): Item[] {
  switch (a.o) { case 'num': case 'str': return [a.v]; case 'var': return v.get(a.n); case 'dot': return v.dot === undefined ? [] : [v.dot]; case 'path': return v.path(a.s, a.a);
    case 'attr': { const f = v.dot; if (!f || !isFact(f)) return []; const x = a.p === 'xml' && a.n === 'lang' ? f.lang : a.n === 'precision' ? f.precision : a.n === 'decimals' ? f.decimals : a.n === 'id' ? f.id : undefined; return x === undefined ? [] : [x]; }
    case 'if': return run(bool(run(a.c, v)) ? a.t : a.e, v); case 'neg': { const x = run(a.a, v); if (!x.length) return []; const n = atom(x[0]!); return isDec(n) ? [neg(n)] : []; }
    case 'bin': { if (a.f === 'and') return [bool(run(a.a, v)) && bool(run(a.b, v))]; if (a.f === 'or') return [bool(run(a.a, v)) || bool(run(a.b, v))]; const x = run(a.a, v).map(atom), y = run(a.b, v).map(atom);
      if (['=', '!=', '<', '<=', '>', '>='].includes(a.f)) return [x.some(p => y.some(q => compare(a.f, p, q)))]; if (!x.length || !y.length) return []; if (/^[a-z]/.test(a.f) && a.f !== 'div') return [compare(a.f, x[0]!, y[0]!)]; const p = x[0]!, q = y[0]!; if (!isDec(p) || !isDec(q)) return []; if (a.f === 'div') { const r = div(p, q); return r ? [r] : []; } return [a.f === '+' ? add(p, q) : a.f === '-' ? add(p, neg(q)) : mul(p, q)]; }
    case 'call': { const g = (i: number) => run(a.a[i]!, v), s = (i: number) => { const x = g(i)[0]; return x === undefined ? '' : show(atom(x)); }; switch (a.f) {
      case '()': return []; case 'true': return [true]; case 'false': return [false]; case 'not': return [!bool(g(0))]; case 'empty': return [!g(0).length]; case 'exists': return [!!g(0).length]; case 'count': return [num(String(g(0).length))!]; case 'string': return [s(0)]; case 'data': return g(0).map(atom); case 'matches': return [new RegExp(s(1)).test(s(0))];
      case 'distinct-values': return [...new Map(g(0).map(atom).map(x => [show(x), x])).values()]; case 'sum': return [g(0).map(atom).reduce<Dec>((t, x) => isDec(x) ? add(t, x) : t, ZERO)]; case 'abs': { const x = g(0)[0]; if (x === undefined) return []; const n = atom(x); return isDec(n) ? [n.n < 0n ? neg(n) : n] : []; }
      case 'QName': return [s(0) ? K(s(0), s(1)) : s(1)]; case 'node-name': { const x = g(0)[0]; return x && isFact(x) ? [x.name] : []; } case 'xfi:identifier-scheme': { const x = g(0)[0]; return x && isEl(x) ? [x.attr('scheme') ?? ''] : []; }
      case 'xfi:v-equal': { const x = g(0)[0], y = g(1)[0]; return [!!x && !!y && isFact(x) && isFact(y) && vEqual(x, y)]; } case 'xfi:unit': { const x = g(0)[0]; return x && isFact(x) && x.unit ? [{ u: x.unit }] : []; }
      case 'xfi:unit-numerator': case 'xfi:unit-denominator': { const x = g(0)[0]; return x && typeof x === 'object' && 'u' in x ? a.f.endsWith('numerator') ? x.u.num : x.u.den : []; } case 'xfi:measure-name': return g(0).slice(0, 1); default: return [v.fallback(s(0))]; } } }
}
/** XBRL 2.1 v-equality: numbers are compared at the lower of the two accuracies. */
export const vEqual = (a: Fact, b: Fact): boolean => { if (a === b) return true; if (a.nil || b.nil) return a.nil === b.nil; if (!a.concept?.numeric) return a.value.replace(/\s+/g, ' ').trim() === b.value.replace(/\s+/g, ' ').trim(); const x = num(a.value), y = num(b.value); if (!x || !y) return a.value === b.value; const d = (f: Fact) => f.decimals === undefined || f.decimals === 'INF' ? Infinity : +f.decimals; return eqRounded(x, y, Math.min(d(a), d(b))); };

// ---------- evaluation ----------
export interface Evaluation { assertion: Assertion; facts: Fact[]; elements: XEl[]; message: string }
export interface FormulaRun { failed: Evaluation[]; evaluated: number; skipped: { id: string; reason: string }[] }
interface Aspects { f: Fact; e: string; p: string; u: string; d: Map<string, string> }
type Bound = { items: Item[]; facts: Aspects[]; cover?: Cover; fallback?: boolean };
interface Cover { id: string; set: Set<string> }
export function evaluateFormulas(b: BaseTaxonomy, inst: Instance, dts: Dts, opt: { use(a: Assertion): boolean; params?: Record<string, string>; max?: number }): FormulaRun {
  const out: FormulaRun = { failed: [], evaluated: 0, skipped: [] }; const key = (i: number) => baseKey(b, i), defaults = defaultMembers(b, dts);
  const period = (c: Context) => c.instant !== undefined ? c.instant : `${c.start}/${c.end}`;
  const all: Aspects[] = inst.facts.filter(f => f.concept && (f.ctx || f.kind === 'tuple') && f.target === undefined && !f.transformError).map(f => !f.ctx ? { f, e: '', p: '', u: '', d: new Map<string, string>() } : ({ f, e: `${f.ctx.scheme}|${f.ctx.entity.trim()}|${otherContent(f.ctx)}`, p: period(f.ctx), u: unitKey(f.unit), d: new Map([...Object.entries(f.ctx.dims).filter(([k, m]) => defaults.get(k) !== m), ...Object.entries(f.ctx.typed)].sort((x, y) => x[0] < y[0] ? -1 : 1)) }));
  /** Everything about a fact except the covered aspects. Two facts match when these are equal. */
  const rest = (x: Aspects, c: Set<string>) => [c.has('concept') ? '' : x.f.key, c.has('entity') ? '' : x.e, c.has('period') ? '' : x.p, c.has('unit') ? '' : x.u, ...[...x.d].filter(([k]) => !c.has(k)).map(([k, v]) => k + '=' + v)].join('\u0001');
  const derives = new Map<string, boolean>(); const isType = (t: string, q: string) => { const k = t + '|' + q; let r = derives.get(k); if (r === undefined) { r = false; for (let x: string | undefined = t, n = 0; x && n < 15; x = dts.types.get(x)?.base, n++) if (x === q) { r = true; break; } if (!r && q === K(NS.xsd, 'decimal')) r = /Integer$|#(integer|long|int|short|byte|unsigned\w+)$/.test(rootType(dts, t)); if (!r && q === K(NS.xsd, 'string')) r = /#(normalizedString|token|language|Name|NCName|NMTOKEN)$/.test(rootType(dts, t)); derives.set(k, r); } return r; };
  const sets = new WeakMap<Filter, Set<string>>(); const setOf = (f: Filter & { t: 'concept' }) => { let s = sets.get(f); if (!s) sets.set(f, s = new Set(f.q.map(key))); return s; };
  const path = (steps: string[], attr?: string): Item[] => target(inst, steps, attr);
  for (const a of b.formulas ?? []) {
    if (!opt.use(a)) continue; const bound = new Map<string, Bound>(); const env = (dot?: Item): Env => ({ get: n => bound.get(n)?.items ?? [], fallback: n => !!bound.get(n)?.fallback, dot, path });
    const missing = a.vars.find(v => v.k === 'param' && v.fb === undefined && opt.params?.[v.e!] === undefined); if (missing) { out.skipped.push({ id: a.id, reason: `needs the parameter ${missing.e}` }); continue; }
    const test = (f: Filter, x: Aspects): boolean => { let r: boolean; switch (f.t) { case 'concept': r = setOf(f).has(x.f.key); break; case 'type': r = isType(x.f.concept!.type, f.q); break; case 'group': r = x.f.concept!.sg === f.q.split('#')[1]; break;
      case 'dim': { const m = x.d.get(key(f.d)) ?? defaults.get(key(f.d)); r = m !== undefined && (!f.m || f.m.some(i => key(i) === m)); break; } case 'dimOf': { const p = bound.get(f.v)?.facts[0]; const pm = p && (p.d.get(key(f.d)) ?? defaults.get(key(f.d))), m = x.d.get(key(f.d)) ?? defaults.get(key(f.d)); r = pm !== undefined && Object.entries(f.r).some(([k, c]) => key(+k) === pm && c.some(i => key(i) === m)); break; }
      case 'expr': r = bool(run(parse(f.e), env(x.f))); break; case 'measure': { const m = run(parse(f.e), env(x.f))[0]; r = !!x.f.unit && !x.f.unit.den.length && x.f.unit.num.length === 1 && x.f.unit.num[0] === m; break; }
      case 'boundary': { const c = bound.get(f.v)?.facts[0]?.f.ctx; const i = x.f.ctx?.instant; r = !!c && !!i && !!c.start && !!c.end && (f.b === 'end' ? i === c.end : i === dayBefore(c.start)); break; } default: r = f.t === 'or' ? f.f.some(y => test(y, x)) : f.f.every(y => test(y, x)); } return f.n ? !r : r; };
    const covers = (fs: Filter[], s = new Set<string>()): Set<string> => { for (const f of fs) { if (f.nc) continue; if (f.t === 'concept' || f.t === 'type' || f.t === 'group') s.add('concept'); else if (f.t === 'dim' || f.t === 'dimOf') s.add(key(f.d)); else if (f.t === 'boundary') s.add('period'); else if (f.t === 'measure') s.add('unit'); else if (f.t === 'or' || f.t === 'and') covers(f.f, s); } return s; };
    const uses = (f: Filter): string[] => f.t === 'dimOf' || f.t === 'boundary' ? [f.v] : f.t === 'expr' || f.t === 'measure' ? [...f.e.matchAll(/\$([\w.-]+)/g)].map(m => m[1]!) : f.t === 'or' || f.t === 'and' ? f.f.flatMap(uses) : [];
    const plan = a.vars.map(v => { const f = [...(v.f ?? []), ...(a.group ?? [])], set = covers(v.f ?? []), dep = v.k === 'fact' ? f.flatMap(uses) : v.k === 'general' ? [...v.e!.matchAll(/\$([\w.-]+)/g)].map(m => m[1]!) : []; const fixed = f.filter(x => !uses(x).length), loose = f.filter(x => uses(x).length); return { v, dep, loose, cover: { id: [...set].sort().join(' '), set }, source: v.k === 'fact' ? all.filter(x => (v.nils || !x.f.nil) && fixed.every(y => test(y, x))) : [], index: new Map<string, Map<string, Aspects[]>>() }; });
    if (plan.some(p => p.v.k === 'fact' && !p.source.length && p.v.fb === undefined)) continue; // nothing to bind: the assertion does not evaluate
    const order: typeof plan = []; const left = plan.slice().sort((x, y) => +(x.v.fb !== undefined && x.v.k === 'fact') - +(y.v.fb !== undefined && y.v.k === 'fact')); while (left.length) { const i = left.findIndex(p => p.dep.every(d => order.some(o => o.v.n === d) || !a.vars.some(v => v.n === d))); if (i < 0) throw new Error(`${a.id}: variables depend on each other`); order.push(...left.splice(i, 1)); }
    const seen = new Set<string>(); let hits = 0;
    const leaf = () => { const e = env(); for (const p of a.pre ?? []) if (!bool(run(parse(p), e))) return; hits++; if (a.k === 'exists') return; out.evaluated++; const r = run(parse(a.test), e); if (bool(r)) return;
      const facts = [...new Set([...bound.values()].flatMap(x => x.facts.map(y => y.f)))], elements = [...new Set([...bound.values()].flatMap(x => x.items.filter(isEl)))]; const id = facts.map(f => f.idx).sort((x, y) => x - y).join(',') + '|' + elements.map(x => x.pos).join(','); if (seen.has(id)) return; seen.add(id); if (seen.size > (opt.max ?? 200)) return;
      out.failed.push({ assertion: a, facts, elements, message: (a.msg ?? a.test).replace(/\{([^}]+)\}/g, (m, x: string) => { try { return run(parse(x), e).map(atom).map(show).join(' ').slice(0, 120); } catch { return m; } }) }); };
    const bind = (i: number): void => { if (i === order.length) return leaf(); const p = order[i]!, v = p.v, go = (x: Bound) => { bound.set(v.n, x); bind(i + 1); bound.delete(v.n); };
      if (v.k === 'param') return go({ items: [num(opt.params?.[v.e!] ?? v.fb!) ?? opt.params?.[v.e!] ?? v.fb!], facts: [] });
      if (v.k === 'general') { const r = run(parse(v.e!), env()); if (v.seq) return go({ items: r, facts: [] }); /* one evaluation per item: none when nothing is selected */ const uniq = new Set<string>(); for (const x of r) { const t = isEl(x) ? `${x.attr('scheme') ?? ''}|${x.text()}` : ''; if (t && uniq.has(t)) continue; uniq.add(t); go({ items: [x], facts: [] }); } return; }
      // implicit filtering: agree with every fact already bound on each aspect that neither variable covers
      const prior = [...bound.values()].filter(x => x.facts.length); let c = p.source; prior.forEach((x, n) => { const u = new Set([...p.cover.set, ...x.cover!.set]), want = rest(x.facts[0]!, u); if (n) c = c.filter(y => rest(y, u) === want); else { const id = [...u].sort().join(' '); let m = p.index.get(id); if (!m) { m = new Map(); for (const y of p.source) { const k = rest(y, u), l = m.get(k); if (l) l.push(y); else m.set(k, [y]); } p.index.set(id, m); } c = m.get(want) ?? []; } });
      if (p.loose.length) c = c.filter(x => p.loose.every(f => test(f, x)));
      if (!c.length) { if (v.fb !== undefined) go({ items: [num(v.fb) ?? v.fb], facts: [], fallback: true }); return; }
      if (!v.seq) { for (const x of c) go({ items: [x.f], facts: [x], cover: p.cover }); return; }
      const groups = new Map<string, Aspects[]>(); for (const x of c) { const k = rest(x, p.cover.set), l = groups.get(k); if (l) l.push(x); else groups.set(k, [x]); }
      for (const g of groups.values()) for (const s of v.matches ? [g] : pickOne(g)) go({ items: s.map(x => x.f), facts: s, cover: p.cover }); };
    /** A sequence may not hold two facts for the same data point, so repeated facts give one sequence each. */
    const none = new Set<string>(); const pickOne = (g: Aspects[]): Aspects[][] => { const m = new Map<string, Aspects[]>(); for (const x of g) { const k = rest(x, none), l = m.get(k); if (!l) m.set(k, [x]); else if (!l.some(y => y.f.value === x.f.value)) l.push(x); } let r: Aspects[][] = [[]]; for (const l of m.values()) r = r.length * l.length > 64 ? r.map(s => [...s, l[0]!]) : r.flatMap(s => l.map(x => [...s, x])); return r; };
    bind(0);
    if (a.k === 'exists') { out.evaluated++; const e = env(num(String(hits))!); if (!bool(run(parse(a.test), e))) out.failed.push({ assertion: a, facts: [], elements: [], message: a.msg ?? a.test }); }
  }
  return out;
}
/** Segment or scenario content other than dimensions: contexts that differ in it describe different things. */
const other = new WeakMap<Context, string>(); export const otherContent = (c: Context): string => { let s = other.get(c); if (s === undefined) { s = ''; if (c.hasSegment || c.hasScenario) for (const h of c.el.walk()) if ((h.local === 'segment' || h.local === 'scenario') && h.ns === NS.xbrli) for (const e of h.elements()) if (e.ns !== NS.xbrldi) s += serialize(e); other.set(c, s); } return s; };
const rootType = (dts: Dts, t: string): string => { let x = t; for (let n = 0; n < 15; n++) { const y = dts.types.get(x)?.base; if (!y) return x; x = y; } return x; };
const dayBefore = (d: string) => { const t = new Date(d.slice(0, 10) + 'T00:00:00Z'); if (Number.isNaN(+t)) return ''; t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); };
/** The nodes of the XBRL document an Inline XBRL processor would produce, for the few paths the assertions use. */
function target(inst: Instance, steps: string[], attr?: string): Item[] {
  const linked = inst.relationships.filter(r => r.arcrole === AR.footnote || r.to.some(x => inst.footnotes.has(x))); const [first, second] = steps;
  if (!steps.length) return []; // @xml:base is applied by the Inline XBRL processor, never copied
  if (first!.startsWith('xbrli:')) { if (first === 'xbrli:xbrl') return []; const l = first!.slice(6); const els: XEl[] = []; for (const c of inst.contexts.values()) for (const e of c.el.walk()) if (e.local === l && e.ns === NS.xbrli) els.push(e); return attr ? els.map(e => e.attr(attr)).filter(x => x !== undefined) : els; }
  if (attr) return []; // the linkbase asks for unprefixed @role and @arcrole, which link:* elements never have
  if (first === 'link:footnoteLink') return second === 'link:footnoteArc' ? linked.map(r => r.el) : []; if (first === 'link:footnote') return [...inst.footnotes.values()].map(f => f.el);
  return [];
}
