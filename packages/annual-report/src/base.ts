/** Precompiled base taxonomy (one ESEF year), so a report loads in milliseconds and offline. */
import type { Dts, BaseKind, Concept, Role } from './dts.ts';
import { AR, K } from './ns.ts';
import type { Assertion } from './formula.ts';

export type Framework = 'ias1' | 'ifrs18';
export interface BaseTaxonomy {
  version: string; docs: string[]; ns: string[]; types: string[];
  /** [ns, local, id, type, kind, period, balance, abstract, nillable, sg, doc] */
  concepts: [number, string, string, number, BaseKind, string, string, 0 | 1, 0 | 1, string, number][];
  typeBases: [string, string][]; roles: [uri: string, id: string, def: string, usedOn: string[], doc: number][]; arcroles: [string, string, number][];
  /** dimension concept index → default member concept index */
  defaults: [number, number][];
  /** compiled formula assertions, see formula.ts */
  formulas?: Assertion[];
  /** hypercubes that come with esef_cor.xsd, e.g. "line items not dimensionally qualified" */
  definitions?: { role: string; arcs: [arcrole: string, from: number, to: number, attrs?: Record<string, string>][] }[];
  /** line items esef_cor.xsd ties to an unusable hypercube: a fact on them is invalid unless the extension links them to one of its own */
  blocked?: number[];
}
/** Trees and labels: loaded for tagging, drafting and display, not needed to validate. */
export interface BaseRelations { version: string; framework: Framework; pre: { role: string; def: string; arcs: [from: number, to: number, order: number, preferredLabel?: string][] }[]; cal: { role: string; arcs: [from: number, to: number, weight: number][] }[] }
export interface BaseLabels { version: string; framework: Framework; lang: string; std: Record<number, string>; doc?: Record<number, string>; guidance?: Record<number, string>; total?: Record<number, string>; neg?: Record<number, string>; refs?: Record<number, string> }

/** Standard files every ESEF extension may reference; their content is built into the engine. */
const STANDARD = ['http://www.xbrl.org/lrr/arcrole/esma-arcrole-2018-11-21.xsd', 'http://www.xbrl.org/lrr/role/negated-2009-12-16.xsd', 'http://www.xbrl.org/lrr/role/net-2009-12-16.xsd', 'http://www.xbrl.org/lrr/arcrole/factExplanatory-2009-12-16.xsd', 'http://www.xbrl.org/2023/calculation-1.1.xsd', 'https://www.xbrl.org/2023/calculation-1.1.xsd', 'http://www.xbrl.org/2005/xbrldt-2005.xsd', 'http://www.xbrl.org/2003/xbrl-instance-2003-12-31.xsd', 'http://www.xbrl.org/2003/xbrl-linkbase-2003-12-31.xsd'];

export function applyBase(dts: Dts, b: BaseTaxonomy): void {
  for (const [t, base] of b.typeBases) if (!dts.types.has(t)) dts.types.set(t, { base });
  for (const c of b.concepts) {
    const ns = b.ns[c[0]]!, doc = b.docs[c[10]]!, key = K(ns, c[1]);
    const o: Concept = { key, ns, local: c[1], id: c[2], type: b.types[c[3]]!, kind: c[4], numeric: ['monetary', 'perShare', 'shares', 'percent', 'pure', 'decimal', 'integer'].includes(c[4]), periodType: c[5] as Concept['periodType'], balance: c[6] as Concept['balance'], abstract: !!c[7], nillable: !!c[8], sg: c[9] as Concept['sg'], doc };
    dts.concepts.set(key, o); if (o.id) dts.byHref.set(`${doc}#${o.id}`, key);
  }
  for (const d of [...b.docs, ...STANDARD]) dts.baseDocs.add(d);
  const put = (m: Map<string, Role[]>, r: Role) => { const a = m.get(r.uri); if (a) { if (!a.some(x => x.doc === r.doc)) a.push(r); } else m.set(r.uri, [r]); };
  for (const [uri, id, definition, usedOn, doc] of b.roles) put(dts.roles, { uri, id, definition, usedOn, doc: b.docs[doc]!, pos: 0 });
  for (const [uri, id, doc] of b.arcroles) put(dts.arcroles, { uri, id, definition: '', usedOn: [], doc: b.docs[doc]!, pos: 0 });
}
export const baseKey = (b: BaseTaxonomy, i: number) => K(b.ns[b.concepts[i]![0]]!, b.concepts[i]![1]);
/** Axis → default member: the taxonomy's own, then what the extension prohibits or adds. */
export function defaultMembers(b: BaseTaxonomy | undefined, dts: Dts): Map<string, string> {
  const m = new Map((b?.defaults ?? []).map(([d, x]) => [baseKey(b!, d), baseKey(b!, x)])); for (const a of dts.arcs) if (a.arcrole === AR.dimensionDefault && a.use === 'prohibited' && m.get(a.from) === a.to) m.delete(a.from); for (const a of dts.rels(AR.dimensionDefault)) m.set(a.from, a.to); return m;
}
