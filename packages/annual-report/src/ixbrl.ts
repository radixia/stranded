/** Extracts the XBRL facts from an Inline XBRL document set. */
import type { XDoc, XEl } from './xml.ts';
import type { Dts, Concept } from './dts.ts';
import { K, NS } from './ns.ts';
import { transform } from './transforms.ts';

export interface Context { id: string; scheme: string; entity: string; instant?: string; start?: string; end?: string; forever?: boolean; dims: Record<string, string>; typed: Record<string, string>; el: XEl; hasSegment: boolean; hasScenario: boolean }
export interface Unit { id: string; num: string[]; den: string[]; el: XEl }
export interface Fact {
  idx: number; id?: string; key: string; name: string; concept?: Concept; ctx?: Context; contextRef?: string; unit?: Unit; unitRef?: string; el: XEl; file: number;
  kind: 'nonFraction' | 'nonNumeric' | 'fraction' | 'tuple'; /** Text as displayed, continuations joined. */ shown: string; /** Canonical XBRL value. */ value: string; num?: number; nil: boolean;
  format?: string; scale: number; negated: boolean; decimals?: string; precision?: string; escape: boolean; hidden: boolean; lang?: string; order?: string; parts: XEl[]; footnotes: string[]; target?: string; transformError?: string;
}
export interface Footnote { id: string; lang?: string; text: string; el: XEl; parts: XEl[]; role?: string }
export interface Relationship { from: string[]; to: string[]; arcrole: string; linkRole: string; order: number; el: XEl }
export interface Instance { docs: XDoc[]; facts: Fact[]; contexts: Map<string, Context>; units: Map<string, Unit>; footnotes: Map<string, Footnote>; relationships: Relationship[]; schemaRefs: { href: string; el: XEl; file: number }[]; linkbaseRefs: { href: string; el: XEl; file: number }[]; references: XEl[]; byId: Map<string, XEl>; duplicateIds: XEl[]; problems: { code: string; message: string; el: XEl }[] }

export function shiftDecimal(v: string, scale: number): string {
  if (!scale) return v; const m = /^([+-]?)(\d*)\.?(\d*)$/.exec(v); if (!m) return v; const ip = m[2]!, fp = m[3]!; let digits = ip + fp, pt = ip.length + scale;
  if (pt <= 0) { digits = '0'.repeat(1 - pt) + digits; pt = 1; } if (pt > digits.length) digits += '0'.repeat(pt - digits.length);
  const a = digits.slice(0, pt).replace(/^0+(?=\d)/, '') || '0', b = digits.slice(pt).replace(/0+$/, ''); return (m[1] === '-' ? '-' : '') + a + (b ? '.' + b : '');
}
export function extract(docs: XDoc[]): Instance {
  const I: Instance = { docs, facts: [], contexts: new Map(), units: new Map(), footnotes: new Map(), relationships: [], schemaRefs: [], linkbaseRefs: [], references: [], byId: new Map(), duplicateIds: [], problems: [] };
  const conts = new Map<string, XEl>(), pending: { el: XEl; file: number }[] = []; const bad = (code: string, message: string, el: XEl) => I.problems.push({ code, message, el });
  docs.forEach((d, file) => { const seen = new Set<string>(); for (const e of d.root.walk()) {
    const id = e.attr('id'); if (id !== undefined) { if (seen.has(id)) I.duplicateIds.push(e); seen.add(id); I.byId.set(id, e); }
    if (e.ns === NS.xbrli && e.local === 'context') context(e); else if (e.ns === NS.xbrli && e.local === 'unit') unit(e);
    else if (e.ns === NS.link && e.local === 'schemaRef') I.schemaRefs.push({ href: e.attr('href', NS.xlink) ?? '', el: e, file }); else if (e.ns === NS.link && e.local === 'linkbaseRef') I.linkbaseRefs.push({ href: e.attr('href', NS.xlink) ?? '', el: e, file });
    else if (e.ns === NS.ix) { if (e.local === 'continuation') { if (id) conts.set(id, e); } else if (e.local === 'references') I.references.push(e); else if (e.local === 'relationship') I.relationships.push({ from: ids(e.attr('fromRefs')), to: ids(e.attr('toRefs')), arcrole: e.attr('arcrole') ?? 'http://www.xbrl.org/2003/arcrole/fact-footnote', linkRole: e.attr('linkRole') ?? 'http://www.xbrl.org/2003/role/link', order: +(e.attr('order') ?? 1), el: e });
      else if (['nonFraction', 'nonNumeric', 'fraction', 'tuple', 'footnote'].includes(e.local)) pending.push({ el: e, file }); } } });
  function context(e: XEl) { const id = e.attr('id') ?? ''; const p = e.child('period', NS.xbrli), ent = e.child('entity', NS.xbrli), idn = ent?.child('identifier', NS.xbrli), seg = ent?.child('segment', NS.xbrli), sc = e.child('scenario', NS.xbrli); const dims: Record<string, string> = {}, typed: Record<string, string> = {};
    for (const h of [seg, sc]) if (h) for (const m of h.elements()) { if (m.ns !== NS.xbrldi) continue; const d = m.qname(m.attr('dimension') ?? ''), dk = d ? K(d[0], d[1]) : m.attr('dimension') ?? ''; if (m.local === 'explicitMember') { const v = m.qname(m.text()); dims[dk] = v ? K(v[0], v[1]) : m.text().trim(); } else if (m.local === 'typedMember') typed[dk] = m.text().trim(); }
    if (I.contexts.has(id)) bad('duplicateContextId', `Context id ${id} is used twice`, e);
    I.contexts.set(id, { id, scheme: idn?.attr('scheme') ?? '', entity: idn?.text() ?? '', instant: p?.child('instant')?.text().trim(), start: p?.child('startDate')?.text().trim(), end: p?.child('endDate')?.text().trim(), forever: !!p?.child('forever'), dims, typed, el: e, hasSegment: !!seg, hasScenario: !!sc }); }
  function unit(e: XEl) { const ms = (x?: XEl) => x ? [...x.elements()].filter(m => m.local === 'measure').map(m => { const q = m.qname(m.text()); return q ? K(q[0], q[1]) : m.text().trim(); }).sort() : []; const d = e.child('divide'); const id = e.attr('id') ?? ''; I.units.set(id, { id, num: d ? ms(d.child('unitNumerator')) : ms(e), den: ms(d?.child('unitDenominator')), el: e }); }
  const chain = (e: XEl): XEl[] => { const out = [e]; const seen = new Set<XEl>(out); for (let c = e.attr('continuedAt'); c; ) { const n = conts.get(c); if (!n) { bad('continuationMissing', `continuedAt="${c}" points to nothing`, e); break; } if (seen.has(n)) { bad('continuationLoop', `Continuation ${c} loops`, e); break; } seen.add(n); out.push(n); c = n.attr('continuedAt') ?? ''; } return out; };
  for (const { el: e, file } of pending) {
    const parts = chain(e); if (e.local === 'footnote') { const id = e.attr('id') ?? ''; I.footnotes.set(id, { id, lang: e.lang(), text: parts.map(inner).join(''), el: e, parts, role: e.attr('footnoteRole') }); continue; }
    const name = e.attr('name') ?? '', q = e.qname(name, false); if (!q && name) bad('unboundFactPrefix', `Prefix of ${name} is not declared`, e);
    const nil = /^(true|1)$/.test(e.attr('nil', NS.xsi) ?? ''), escape = /^(true|1)$/.test(e.attr('escape') ?? ''), shown = parts.map(inner).join(''); const f: Fact = { idx: I.facts.length, id: e.attr('id'), key: q ? K(q[0], q[1]) : name, name, contextRef: e.attr('contextRef'), ctx: I.contexts.get(e.attr('contextRef') ?? ''), unitRef: e.attr('unitRef'), unit: I.units.get(e.attr('unitRef') ?? ''), el: e, file, kind: e.local as Fact['kind'], shown, value: '', nil, format: e.attr('format'), scale: +(e.attr('scale') ?? 0), negated: e.attr('sign') === '-', decimals: e.attr('decimals'), precision: e.attr('precision'), escape, hidden: e.hasAncestor(a => a.ns === NS.ix && a.local === 'hidden'), lang: e.lang(), order: e.attr('order'), parts, footnotes: [], target: e.attr('target') };
    if (!nil) { let v = shown; if (f.format) { const fq = e.qname(f.format, false); const r = fq ? transform(fq[0], fq[1], shown) : { error: `Prefix of format ${f.format} is not declared` }; if (r.error !== undefined) { f.transformError = r.error; v = ''; } else v = r.value!; }
      if (f.kind === 'nonFraction') { const t = v.trim(); if (f.transformError === undefined && !/^\d*\.?\d+$|^\d+\.$/.test(t)) { f.transformError = `"${t.slice(0, 40)}" is not a number and has no format`; } else if (f.transformError === undefined) { v = shiftDecimal(t, f.scale); if (f.negated && Number(v) !== 0) v = '-' + v; f.num = Number(v); } }
      else if (f.escape && f.kind === 'nonNumeric') v = parts.map(p => p.children.map(serialize).join('')).join(''); f.value = v; }
    I.facts.push(f);
  }
  const fid = new Map(I.facts.filter(f => f.id).map(f => [f.id!, f])); for (const r of I.relationships) for (const x of r.from) for (const y of r.to) if (I.footnotes.has(y)) fid.get(x)?.footnotes.push(y); return I;
}
/** Text content without ix:exclude. Nested facts keep their text. */
export function inner(e: XEl): string { let s = ''; for (const c of e.children) s += typeof c === 'string' ? c : c.ns === NS.ix && c.local === 'exclude' ? '' : inner(c); return s; }
const esc = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export function serialize(n: XEl | string): string { if (typeof n === 'string') return esc(n); if (n.ns === NS.ix && n.local === 'exclude') return ''; const c = n.children.map(serialize).join(''); if (n.ns === NS.ix) return c; return `<${n.local}${n.attrs.map(a => ` ${a.name}="${esc(a.value).replace(/"/g, '&quot;')}"`).join('')}>${c}</${n.local}>`; }
export function bind(I: Instance, dts: Dts) { for (const f of I.facts) f.concept = dts.concepts.get(f.key); }
const ids = (s?: string) => (s ?? '').trim().split(/\s+/).filter(Boolean);
/** Identity of a data point: same concept, entity, period, dimensions, unit, language. */
export const ctxKey = (c?: Context) => c ? `${c.entity.trim()}|${c.instant ?? `${c.start}/${c.end}`}|${Object.entries({ ...c.dims, ...c.typed }).sort().map(x => x.join('=')).join(',')}` : '';
export const unitKey = (u?: Unit) => u ? `${u.num.join('*')}/${u.den.join('*')}` : '';
