/** Calculation consistency: Calculations 1.1 (rounding intervals) for the 2023 arcrole, XBRL 2.1 rules where the extension still uses the 2003 one. */
import type { Ctx, RuleSet } from '../engine.ts';
import type { Arc } from '../dts.ts';
import type { Evidence } from '../findings.ts';
import { fileOf } from '../engine.ts';
import { ctxKey, unitKey, type Fact } from '../ixbrl.ts';
import { otherContent } from '../formula.ts';
import { AR, kLocal } from '../ns.ts';
import { add, cmp, eqRounded, interval, mul, neg, num, round, text, ZERO, type Dec } from '../decimal.ts';

/** One data point, with every fact that reports it reduced to the interval all of them allow. */
interface Point { facts: Fact[]; best: Fact; value: Dec; lo: Dec; hi: Dec; inconsistent: boolean }
export const accuracy = (f: Fact): number | undefined => { if (f.decimals === 'INF' || f.precision === 'INF') return Infinity; if (f.decimals !== undefined && /^[+-]?\d+$/.test(f.decimals.trim())) return +f.decimals; const p = f.precision !== undefined ? +f.precision : NaN; if (!(p > 0)) return undefined; const m = Math.abs(f.num ?? 0); return m === 0 ? Infinity : p - Math.floor(Math.log10(m)) - 1; };
const min = (a: Dec, b: Dec) => cmp(a, b) <= 0 ? a : b, max = (a: Dec, b: Dec) => cmp(a, b) >= 0 ? a : b;
export function point(facts: Fact[]): Point | undefined {
  let r: Point | undefined, acc = -Infinity; for (const f of facts) { const v = num(f.value), d = accuracy(f); if (!v || d === undefined) continue; const { lo, hi } = interval(v, d); if (!r) { r = { facts: [f], best: f, value: v, lo, hi, inconsistent: false }; acc = d; continue; } r.facts.push(f); r.lo = max(r.lo, lo); r.hi = min(r.hi, hi); if (d > acc) { r.best = f; r.value = v; acc = d; } }
  if (r) r.inconsistent = cmp(r.lo, r.hi) > 0; return r;
}
export interface Binding { total: Point; parts: { arc: Arc; point: Point }[]; elr: string; expected: Dec; reported: Dec; ok: boolean; missing: string[]; version: '1.0' | '1.1' }
export function calculate(c: Pick<Ctx, 'inst' | 'dts'>): Binding[] {
  const byConcept = new Map<string, Map<string, Fact[]>>(); for (const f of c.inst.facts) { if (f.kind !== 'nonFraction' || f.nil || f.num === undefined || !f.ctx || !f.concept?.numeric || f.target !== undefined) continue; const k = `${f.ctx.scheme}|${ctxKey(f.ctx)}|${otherContent(f.ctx)}|${unitKey(f.unit)}`; let m = byConcept.get(f.key); if (!m) byConcept.set(f.key, m = new Map()); const l = m.get(k); if (l) l.push(f); else m.set(k, [f]); }
  const memo = new Map<Fact[], Point | undefined>(); const pt = (l: Fact[]) => { if (!memo.has(l)) memo.set(l, point(l)); return memo.get(l); }; const out: Binding[] = [];
  for (const [arcrole, version] of [[AR.summation11, '1.1'], [AR.summation, '1.0']] as const) for (const elr of c.dts.elrs(arcrole)) { const sums = new Map<string, Arc[]>(); for (const a of c.dts.rels(arcrole, elr)) { const l = sums.get(a.from); if (l) l.push(a); else sums.set(a.from, [a]); }
    for (const [sum, arcs] of sums) for (const [k, facts] of byConcept.get(sum) ?? []) { const total = pt(facts); if (!total || total.inconsistent) continue; const parts: Binding['parts'] = [], missing: string[] = []; let bad = false;
      for (const arc of arcs) { const l = byConcept.get(arc.to)?.get(k), p = l && pt(l); if (!p) { missing.push(arc.to); continue; } if (p.inconsistent) bad = true; parts.push({ arc, point: p }); } if (!parts.length || bad) continue; // contradictory duplicates are reported on their own; a sum over them says nothing
      let expected = ZERO, lo = ZERO, hi = ZERO; for (const { arc, point: p } of parts) { const w = num(String(arc.weight)) ?? num('1')!; const v = version === '1.0' ? round(p.value, accuracy(p.best)!) : p.value; expected = add(expected, mul(w, v)); const [x, y] = [mul(w, p.lo), mul(w, p.hi)]; lo = add(lo, min(x, y)); hi = add(hi, max(x, y)); }
      const ok = version === '1.1' ? cmp(max(lo, total.lo), min(hi, total.hi)) <= 0 : eqRounded(expected, total.value, accuracy(total.best)!); out.push({ total, parts, elr, expected, reported: total.value, ok, missing, version }); } }
  return out;
}
export const xbrlCalc: RuleSet = { name: 'xbrl-calc', run(c: Ctx) {
  if (!c.tagged) return; const name = (k: string) => c.dts.labels(k).find(l => l.lang === (c.lang ?? 'en') && /label$/i.test(l.role))?.text.trim() || kLocal(k); const seen = new Map<string, string[]>();
  const ev = (f: Fact, label: string): Evidence => ({ factIdx: f.idx, file: fileOf(f.el.doc.uri), line: f.el.line(), elementId: f.id, shown: f.shown.trim().slice(0, 80), label, value: f.value });
  for (const b of calculate(c)) { if (b.ok) continue; const id = [b.total.best.idx, ...b.parts.map(p => `${p.point.best.idx}*${p.arc.weight}`).sort()].join(); const roles = seen.get(id); if (roles) { roles.push(b.elr); continue; } seen.set(id, [b.elr]); const x = b.total.best.ctx!, diff = add(b.reported, neg(b.expected)); const when = x.instant ?? `${x.start} to ${x.end}`, dims = Object.values(x.dims).map(kLocal).join(', ');
    c.add({ code: 'calculationInconsistency', source: 'xbrl', severity: 'warning', /* a component left out for this period or member may explain the gap */ confidence: b.missing.length ? 0.5 : 1, ref: b.version === '1.1' ? 'Calculations 1.1; ESEF Reporting Manual G3.4.1' : 'XBRL 2.1 5.2.5.2', el: b.total.best.el,
      message: `${name(b.total.best.key)} (${when}${dims ? ', ' + dims : ''}): reported ${text(b.reported)}, the ${b.parts.length} reported components add up to ${text(b.expected)}, difference ${text(diff)}${b.missing.length ? `. Not reported for this period: ${b.missing.slice(0, 4).map(kLocal).join(', ')}${b.missing.length > 4 ? ` and ${b.missing.length - 4} more` : ''}` : ''} [${b.elr.split('/').pop()}]`,
      evidence: [ev(b.total.best, `total: ${name(b.total.best.key)}`), ...b.parts.map(p => ev(p.point.best, `${p.arc.weight < 0 ? 'less' : 'plus'}${Math.abs(p.arc.weight) === 1 ? '' : ` ${Math.abs(p.arc.weight)} x`}: ${name(p.arc.to)}`))] }); }
} };
