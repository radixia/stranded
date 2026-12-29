/** Works out which published rows are lines and which are subtotals, from the issuer's calculation tree and, where that does not add up, from the numbers themselves. */
import type { CalcArc, Pair, Row } from './types.ts';

export interface Leaf { row: Row; /** Effect on profit. */ amounts: Pair; inOperating: boolean; /** Below a published operating profit, or none published. */ hasOperating: boolean; depth: number; path: string[] }
export interface Structure { leaves: Leaf[]; rounding: { parent: Row; amounts: Pair }[]; unexplained: { parent: Row; amounts: Pair; inOperating: boolean }[]; memo: { row: Row; why: string }[]; subtotals: { row: Row; amounts: Pair }[]; profit?: Row; operating?: Row; hasOperating: boolean }

export const r2 = (n: number) => Math.round(n * 100) / 100;
export const add = (a: Pair, b: Pair): Pair => [r2(a[0] + b[0]), a[1] === undefined && b[1] === undefined ? undefined : r2((a[1] ?? 0) + (b[1] ?? 0))];
export const neg = (a: Pair): Pair => [-a[0] || 0, a[1] === undefined ? undefined : -a[1] || 0];
const mul = (a: Pair, w: number): Pair => w === 1 ? a : [r2(a[0] * w) || 0, a[1] === undefined ? undefined : r2(a[1] * w) || 0];
const SUB = /^(ProfitLoss|ProfitLossBeforeTax|ProfitLossFromContinuingOperations|ProfitLossFromOperatingActivities|GrossProfit|OperatingProfitLoss.*|ProfitLossFromOperatingActivitiesBefore.*)$/;
/** "Of which" rows and per-owner splits are details of another row, never lines of their own. */
const DETAIL = /related ?part|parti ?correlate|parte ?correlata|\bdi cui\b|\bof which\b|\bdavon\b|\bdont\b|non ?ricorrent|non-?recurring|attributable ?to|partes? vinculadas/i;
export const isDetail = (r: Row) => DETAIL.test(r.local.replace(/([a-z])([A-Z])/g, '$1 $2')) || r.labels.some(l => DETAIL.test(l));
export const signOf = (r: Row): 1 | -1 => r.balance === 'credit' ? 1 : r.balance === 'debit' ? -1 : /^(Reversal|Gain|Income|Revenue)/.test(r.local) ? 1 : /depreci|amorti|impair|loss|expense|cost/i.test(r.local) ? -1 : 1;

export function structure(rows: Row[], calc: CalcArc[]): Structure {
  const by = new Map(rows.map(r => [r.key, r])), pos = new Map(rows.map((r, i) => [r.key, i])); const S: Structure = { leaves: [], rounding: [], unexplained: [], memo: [], subtotals: [], hasOperating: false };
  const profit = rows.find(r => r.local === 'ProfitLoss') ?? rows.find(r => r.local === 'ProfitLossFromContinuingOperations') ?? rows.find(r => r.local === 'ProfitLossAttributableToOwnersOfParent'); if (!profit) return S; S.profit = profit;
  S.operating = rows.find(r => r.local === 'ProfitLossFromOperatingActivities') ?? rows.find(r => r.ext && /^(operating (profit|income|result)|risultato operativo|utile operativo|ebit)\b/i.test(r.labels[0] ?? '') && !/before|prima|ebitda/i.test(r.labels[0]!)); S.hasOperating = !!S.operating;
  const known = (k: string) => by.has(k); type Kid = { row: Row; w: number };
  const bySet = new Map<string, Map<string, Kid[]>>(); // parent → role → children
  for (const a of calc) { if (!known(a.from) || !known(a.to) || a.from === a.to) continue; const m = bySet.get(a.from) ?? new Map<string, Kid[]>(); bySet.set(a.from, m); const l = m.get(a.role) ?? []; if (!l.some(k => k.row.key === a.to)) l.push({ row: by.get(a.to)!, w: a.weight }); m.set(a.role, l); }
  const sum = (ks: Kid[]) => ks.reduce<Pair>((s, k) => add(s, mul(k.row.values, k.w)), [0, undefined]); const diff = (p: Row, ks: Kid[]) => { const s = sum(ks); return [r2(p.values[0] - s[0]), p.values[1] === undefined || s[1] === undefined ? undefined : r2(p.values[1] - s[1])] as Pair; };
  const tol = (p: Row, ks: Kid[]) => Math.max(p.unit, ...ks.map(k => k.row.unit)) * Math.max(1, Math.ceil(ks.length / 2)); const small = (p: Row, ks: Kid[]) => { const d = diff(p, ks), t = tol(p, ks); return Math.abs(d[0]) <= t && Math.abs(d[1] ?? 0) <= t; };

  /** Reads the page like a reader: a row is a subtotal when the open rows just above it add up to it. */
  const arith = new Map<string, Kid[]>(); { let open: Row[] = []; const eff = (r: Row) => mul(r.values, signOf(r));
    for (const r of rows.slice(0, pos.get(profit.key)! + 1)) { if (isDetail(r)) continue; const me = eff(r); let hit = 0;
      for (let k = 1, s: Pair = [0, undefined]; k <= open.length; k++) { const o = open[open.length - k]!; s = add(s, eff(o)); if (k === 1 && !SUB.test(r.local)) continue; const t = Math.max(r.unit, o.unit) * Math.max(1, Math.ceil(k / 2)); if (Math.abs(s[0] - me[0]) <= t && Math.abs((s[1] ?? 0) - (me[1] ?? 0)) <= t && (me[0] || me[1])) { hit = k; break; } }
      if (hit) { arith.set(r.key, open.slice(-hit).map(o => ({ row: o, w: signOf(o) * signOf(r) }))); open = open.slice(0, -hit); } open.push(r); } }

  const choose = (p: Row): { kids: Kid[]; exact: boolean } | undefined => {
    const sets = [...(bySet.get(p.key)?.values() ?? [])]; if (sets.length > 1) { const u: Kid[] = []; for (const s of sets) for (const k of s) if (!u.some(x => x.row.key === k.row.key)) u.push(k); sets.push(u); }
    for (const s of sets) if (small(p, s)) return { kids: s, exact: true };
    // The issuer also linked a subtotal next to its own parts: leave the subtotal out.
    for (const s of sets) if (s.length > 2) for (const k of s) { const rest = s.filter(x => x !== k); if (small(p, rest)) { S.memo.push({ row: k.row, why: 'Subtotal of rows that are shown separately' }); return { kids: rest, exact: true }; } }
    const a = arith.get(p.key); if (a) return { kids: a, exact: true };
    if (!sets.length) return undefined; sets.sort((x, y) => Math.abs(diff(p, x)[0]) - Math.abs(diff(p, y)[0])); return { kids: sets[0]!, exact: false };
  };
  const seen = new Set<string>();
  const visit = (r: Row, w: number, inOp: boolean, depth: number, path: string[]) => {
    const amounts = mul(r.values, w); if (path.includes(r.key) || (seen.has(r.key) && !SUB.test(r.local))) return; seen.add(r.key); const op = inOp || r.key === S.operating?.key; const c = depth > 12 ? undefined : choose(r);
    // A row whose parts do not add up is kept whole if it is a line in its own right.
    if (!c || !c.kids.length || (!c.exact && !SUB.test(r.local) && Math.abs(diff(r, c.kids)[0]) > Math.abs(r.values[0]) * 0.001)) { for (const k of c?.kids ?? []) if (!seen.has(k.row.key)) { seen.add(k.row.key); S.memo.push({ row: k.row, why: `Part of "${r.label}", but the parts do not add up to it` }); }
      if (SUB.test(r.local) && r.local !== 'ProfitLoss' && !c) S.unexplained.push({ parent: r, amounts, inOperating: op }); else S.leaves.push({ row: r, amounts, inOperating: op, hasOperating: S.hasOperating, depth, path }); return; }
    S.subtotals.push({ row: r, amounts }); const d = mul(diff(r, c.kids), w); if (d[0] || d[1]) (small(r, c.kids) ? S.rounding.push({ parent: r, amounts: d }) : S.unexplained.push({ parent: r, amounts: d, inOperating: op }));
    for (const k of [...c.kids].sort((a, b) => pos.get(a.row.key)! - pos.get(b.row.key)!)) visit(k.row, w * k.w, op, depth + 1, [...path, r.key]);
  };
  visit(profit, 1, false, 0, []);
  for (const r of rows) if (!seen.has(r.key) && !S.memo.some(m => m.row.key === r.key)) S.memo.push({ row: r, why: isDetail(r) ? 'Detail of another row' : 'Not part of the sum that leads to profit' });
  S.leaves.sort((a, b) => pos.get(a.row.key)! - pos.get(b.row.key)!); return S;
}
