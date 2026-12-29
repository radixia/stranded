/** XBRL Dimensions 1.0: is every context well formed, and is every fact allowed by the hypercubes of the extension? */
import type { Ctx, RuleSet } from '../engine.ts';
import { fileOf } from '../engine.ts';
import { baseKey, defaultMembers } from '../base.ts';
import type { Context, Fact } from '../ixbrl.ts';
import { AR, K, kLocal, NS } from '../ns.ts';

interface Rel { arcrole: string; elr: string; from: string; to: string; attrs: Record<string, string> }
type Dims = Map<string, { member: string } | { typed: true }>;
class Graph { private m = new Map<string, Rel[]>(); add(r: Rel) { const k = `${r.arcrole}|${r.elr}|${r.from}`, l = this.m.get(k); if (l) l.push(r); else this.m.set(k, [r]); } from(arcrole: string, elr: string, key: string): Rel[] { return this.m.get(`${arcrole}|${elr}|${key}`) ?? []; }
  /** Targets reached by consecutive domain-member arcs, following targetRole. */
  below(elr: string, key: string): { key: string; usable: boolean }[] { const out: { key: string; usable: boolean }[] = [], seen = new Set<string>(), st = [[elr, key]]; while (st.length) { const [e, k] = st.pop()!; if (seen.has(`${e}|${k}`)) continue; seen.add(`${e}|${k}`); for (const r of this.from(AR.domainMember, e!, k!)) { out.push({ key: r.to, usable: r.attrs.usable !== 'false' && r.attrs.usable !== '0' }); st.push([r.attrs.targetRole ?? e!, r.to]); } } return out; } }
const yes = (v?: string) => v === 'true' || v === '1';

export class DimensionModel {
  g = new Graph(); defaults: Map<string, string>; /** primary item → base set → its hypercube arcs */ cubes = new Map<string, Map<string, Rel[]>>(); /** line items the ESEF taxonomy forbids unless an extension hypercube admits them */ blocked = new Set<string>(); private domains = new Map<string, Set<string>>();
  constructor(c: Pick<Ctx, 'dts' | 'base'>) {
    this.defaults = defaultMembers(c.base, c.dts); const heads: Rel[] = [], put = (r: Rel) => { this.g.add(r); if (r.arcrole === AR.all || r.arcrole === AR.notAll) heads.push(r); };
    if (c.base) { for (const x of c.base.definitions ?? []) for (const [arcrole, f, t, attrs] of x.arcs) put({ arcrole, elr: x.role, from: baseKey(c.base, f), to: baseKey(c.base, t), attrs: attrs ?? {} }); if (c.dts.imports.some(i => /\/esef_cor\.xsd$/.test(i.to)) && !c.dts.imports.some(i => /\/esef_(all|ias_1|ifrs_18)\.xsd$/.test(i.to))) for (const i of c.base.blocked ?? []) this.blocked.add(baseKey(c.base, i)); }
    for (const ar of [AR.all, AR.notAll, AR.hypercubeDimension, AR.dimensionDomain, AR.domainMember]) for (const a of c.dts.rels(ar)) put({ arcrole: ar, elr: a.elr, from: a.from, to: a.to, attrs: a.attrs });
    for (const h of heads) for (const p of new Set([h.from, ...this.g.below(h.elr, h.from).map(x => x.key)])) { let m = this.cubes.get(p); if (!m) this.cubes.set(p, m = new Map()); const l = m.get(h.elr); if (l) { if (!l.includes(h)) l.push(h); } else m.set(h.elr, [h]); }
  }
  /** Usable members of a dimension in one hypercube. */
  domain(elr: string, dim: string): Set<string> { const k = `${elr}|${dim}`; let s = this.domains.get(k); if (!s) { s = new Set(); for (const r of this.g.from(AR.dimensionDomain, elr, dim)) { if (r.attrs.usable !== 'false' && r.attrs.usable !== '0') s.add(r.to); for (const m of this.g.below(r.attrs.targetRole ?? elr, r.to)) if (m.usable) s.add(m.key); } this.domains.set(k, s); } return s; }
  /** undefined = the fact lies inside the hypercube; otherwise why not. */
  private outside(h: Rel, dims: { segment: Dims; scenario: Dims }): string | undefined {
    const box = h.attrs.contextElement === 'segment' ? dims.segment : dims.scenario, elr = h.attrs.targetRole ?? h.elr, used = new Set<string>();
    for (const d of this.g.from(AR.hypercubeDimension, elr, h.to)) { used.add(d.to); const v = box.get(d.to); if (v && 'typed' in v) continue; const m = v?.member ?? this.defaults.get(d.to); if (!m) return `${kLocal(d.to)} is required and has no default`; if (!this.domain(d.attrs.targetRole ?? elr, d.to).has(m)) return `${kLocal(m)} is not a member of ${kLocal(d.to)}`; }
    if (yes(h.attrs.closed)) for (const d of box.keys()) if (!used.has(d)) return `${kLocal(d)} does not belong to it`; return undefined;
  }
  /** undefined = valid, or no hypercube applies. */
  check(primary: string, dims: { segment: Dims; scenario: Dims }): string | undefined {
    const sets = this.cubes.get(primary); if (!sets) return this.blocked.has(primary) ? 'it is not linked to any hypercube of the extension' : undefined; const why: string[] = [];
    for (const [elr, hs] of sets) { let bad: string | undefined; for (const h of hs) { const r = this.outside(h, dims); if (h.arcrole === AR.all ? r : !r) { bad = h.arcrole === AR.all ? r : 'a negative hypercube excludes it'; break; } } if (!bad) return undefined; why.push(`${elr.split('/').pop()}: ${bad}`); } return why.slice(0, 3).join('; ') + (why.length > 3 ? `; and ${why.length - 3} more` : '');
  }
}
export function dimsOf(x: Context): { segment: Dims; scenario: Dims } { const o = { segment: new Map() as Dims, scenario: new Map() as Dims }; for (const h of x.el.walk()) { if (h.ns !== NS.xbrldi) continue; const box = h.hasAncestor(a => a.local === 'segment' && a.ns === NS.xbrli) ? o.segment : o.scenario, q = h.qname(h.attr('dimension') ?? ''), d = q ? K(q[0], q[1]) : h.attr('dimension') ?? ''; if (h.local === 'typedMember') box.set(d, { typed: true }); else if (h.local === 'explicitMember') { const m = h.qname(h.text()); box.set(d, { member: m ? K(m[0], m[1]) : h.text().trim() }); } } return o; }

export const xbrlDims: RuleSet = { name: 'xbrl-dims', run(c: Ctx) {
  if (!c.tagged || !c.base) return; const m = new DimensionModel(c), ref = 'XBRL Dimensions 1.0', at = { source: 'xbrl' as const, ref };
  for (const x of c.inst.contexts.values()) { const seen = new Set<string>(); for (const e of x.el.walk()) { if (e.ns !== NS.xbrldi || (e.local !== 'explicitMember' && e.local !== 'typedMember')) continue; const dq = e.qname(e.attr('dimension') ?? ''), d = dq ? K(dq[0], dq[1]) : '', dc = c.dts.concepts.get(d);
    if (!dc) { c.add({ code: 'undefinedDimension', ...at, el: e, message: `Context ${x.id}: axis ${e.attr('dimension') ?? '(none)'} is not defined in the taxonomy` }); continue; } if (dc.sg !== 'dimension') { c.add({ code: 'notADimension', ...at, el: e, message: `Context ${x.id}: ${e.attr('dimension')} is not an axis` }); continue; }
    if (seen.has(d)) c.add({ code: 'repeatedDimension', ...at, el: e, message: `Context ${x.id} uses the axis ${dc.local} twice` }); seen.add(d); if ((e.local === 'typedMember') !== !!dc.typedDomainRef) { c.add({ code: 'dimensionKindMismatch', ...at, el: e, message: `Context ${x.id}: ${dc.local} is ${dc.typedDomainRef ? 'a typed' : 'an explicit'} axis` }); continue; } if (e.local === 'typedMember') continue;
    const mq = e.qname(e.text()), k = mq ? K(mq[0], mq[1]) : ''; if (!c.dts.concepts.has(k)) c.add({ code: 'undefinedMember', ...at, el: e, message: `Context ${x.id}: member ${e.text().trim()} of ${dc.local} is not defined in the taxonomy` }); else if (m.defaults.get(d) === k) c.add({ code: 'defaultMemberUsed', ...at, el: e, message: `Context ${x.id} names ${kLocal(k)}, the default member of ${dc.local}. A default must be left out` }); } }
  const groups = new Map<string, { why: string; facts: Fact[] }>(), cache = new Map<Context, { segment: Dims; scenario: Dims }>();
  for (const f of c.inst.facts) { if (!f.concept || !f.ctx || f.kind === 'tuple' || f.target !== undefined) continue; let d = cache.get(f.ctx); if (!d) cache.set(f.ctx, d = dimsOf(f.ctx)); const why = m.check(f.key, d); if (!why) continue; const g = groups.get(f.key + why); if (g) g.facts.push(f); else groups.set(f.key + why, { why, facts: [f] }); }
  for (const { why, facts } of groups.values()) { const f = facts[0]!, d = Object.entries(f.ctx!.dims).map(([a, b]) => `${kLocal(a)} = ${kLocal(b)}`).join(', '); c.add({ code: 'dimensionallyInvalid', ...at, el: f.el, message: `${f.name}${d ? ` with ${d}` : ' without any axis'} is not allowed by the taxonomy (${why})${facts.length > 1 ? `; ${facts.length} facts` : ''}`, evidence: facts.slice(0, 5).map(x => ({ factIdx: x.idx, file: fileOf(x.el.doc.uri), line: x.el.line(), elementId: x.id, shown: x.shown.trim().slice(0, 80), value: x.value.slice(0, 80) })) }); }
} };
