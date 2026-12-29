/**
 * Arithmetic a table states about itself. No rule here trusts a word: a relation counts only when other columns or rows of the same
 * table prove it (the sum works everywhere else), so the one place where it breaks is a contradiction inside the report.
 */
import type { NumTok, Row, Table } from '../layout-types.ts';
import { ulp } from './model.ts';

export interface Hit { kind: 'columnSum' | 'rowSum' | 'difference' | 'percentChange'; table: Table; row: Row; col: number; total: NumTok; parts: { row: Row; tok: NumTok; weight: 1 | -1 }[]; expected: number; shown: number; /** how often the same relation holds */ proof: number; tolerance: number }
const real = (t: NumTok | undefined): t is NumTok => !!t && !t.percent;
const SUB = /^\W*(?:di\s+cui|of\s+which|inclus|including)/i;

/** Sum of the rows above a total, proven by the other columns. */
export function columnSums(t: Table): Hit[] {
  const out: Hit[] = []; const cols = t.columns.filter(c => c.role === 'value' || c.role === 'other').map(c => c.index); if (cols.length < 2) return out;
  for (let i = 2; i < t.rows.length; i++) {
    const tot = t.rows[i]!; const have = cols.filter(k => real(tot.cells[k]) && !tot.cells[k]!.dash && tot.cells[k]!.value !== 0); if (have.length < 2) continue;
    let done = false;
    for (const skipSub of [false, true]) { if (done) break; const parts: Row[] = [];
      for (let j = i - 1; j >= 0 && i - j <= 40; j--) {
        const r = t.rows[j]!; if (r.cells.every(x => !x)) continue; if (skipSub && SUB.test(r.label)) continue; parts.push(r); if (parts.length < 2) continue;
        const res = have.map(k => { let s = 0, n = 0, miss = 0, u = ulp(tot.cells[k]!), biggest = 0; for (const p of parts) { const x = p.cells[k]; if (!x) { miss++; continue; } if (x.percent) { miss += 99; continue; } s += x.value; if (x.value) n++; u = Math.max(u, x.dash ? 0 : ulp(x)); biggest = Math.max(biggest, Math.abs(x.value)); } return { k, s, n, miss, u, d: s - tot.cells[k]!.value, tol: Math.max(1.01, (n + 1) / 2 + 0.01) * u, biggest }; });
        const ok = res.filter(x => x.n >= 2 && !x.miss && Math.abs(x.d) <= x.tol && Math.abs(tot.cells[x.k]!.value) > 40 * x.tol); if (!ok.length) continue;
        // the relation is found; look where it breaks
        for (const x of res) if (x.n >= 2 && !x.miss && Math.abs(x.d) > Math.max(2.01 * x.u, x.tol)) out.push({ kind: 'columnSum', table: t, row: tot, col: x.k, total: tot.cells[x.k]!, parts: parts.map(r => ({ row: r, tok: r.cells[x.k]!, weight: 1 as const })).reverse(), expected: x.s, shown: tot.cells[x.k]!.value, proof: ok.length, tolerance: x.tol });
        done = true; break;
      } }
  }
  return out;
}

/** A column that is the sum of the ones before it, proven by the other rows (movement tables, totals by class). */
export function rowSums(t: Table): Hit[] {
  const out: Hit[] = []; const cols = t.columns.filter(c => c.role === 'value' || c.role === 'other').map(c => c.index); if (cols.length < 3) return out;
  for (let q = 2; q < cols.length; q++) for (let p = q - 2; p >= 0; p--) {
    const k = cols[q]!, set = cols.slice(p, q); let ok = 0; const bad: Hit[] = [];
    for (const r of t.rows) { const tot = r.cells[k]; if (!real(tot) || tot.dash || !tot.value) continue; const xs = set.map(c => r.cells[c]); if (xs.some(x => x?.percent)) continue; const v = xs.filter(real), n = v.filter(x => x.value).length; if (n < 2) continue;
      const s = v.reduce((a, x) => a + x.value, 0), u = Math.max(ulp(tot), ...v.filter(x => !x.dash).map(ulp)), tol = Math.max(1.01, (n + 1) / 2 + 0.01) * u, d = Math.abs(s - tot.value); if (d <= tol) { if (Math.abs(tot.value) > 40 * tol) ok++; } else bad.push({ kind: 'rowSum', table: t, row: r, col: k, total: tot, parts: v.map(x => ({ row: r, tok: x, weight: 1 as const })), expected: s, shown: tot.value, proof: 0, tolerance: Math.max(tol, 2.01 * u) }); }
    if (ok < 3) continue; if (bad.length <= Math.max(1, ok * 0.2)) for (const b of bad) if (Math.abs(b.expected - b.shown) > b.tolerance) out.push({ ...b, proof: ok }); break;
  }
  return out;
}

/** "Change" columns: difference and percentage of two others, proven by the other rows. */
export function changes(t: Table): Hit[] {
  const out: Hit[] = []; const cols = t.columns.filter(c => c.role !== 'note').map(c => c.index);
  for (let q = 2; q < cols.length; q++) { const k = cols[q]!; let found = false;
    for (let a = q - 2; a >= Math.max(0, q - 5) && !found; a--) for (const [A, B] of [[cols[a]!, cols[a + 1]!], [cols[a + 1]!, cols[a]!]] as const) for (const pct of [false, true]) { if (found) continue; let ok = 0; const bad: Hit[] = [];
      for (const r of t.rows) { const x = r.cells[A], y = r.cells[B], d = r.cells[k]; if (!real(x) || !real(y) || !d || d.dash || x.dash || y.dash) continue; if (!pct && d.percent) continue; if (!x.value || !y.value) continue;
        const ux = ulp(x) / 2, uy = ulp(y) / 2, ud = ulp(d) / 2; const f = pct ? (x.value - y.value) / Math.abs(y.value) * 100 : x.value - y.value; const tol = (pct ? (ux + Math.abs(x.value / y.value) * uy) / Math.max(Math.abs(y.value) - uy, uy) * 100 : ux + uy) + ud * (pct ? 2.02 : 1.01);
        if (Math.abs(Math.abs(f) - Math.abs(d.value)) <= tol) { if (Math.abs(d.value) > 3 * tol) ok++; } else bad.push({ kind: pct ? 'percentChange' : 'difference', table: t, row: r, col: k, total: d, parts: [{ row: r, tok: x, weight: 1 }, { row: r, tok: y, weight: -1 }], expected: f, shown: d.value, proof: 0, tolerance: tol }); }
      if (ok < 3 || bad.length > Math.max(1, ok * 0.25)) continue; found = true; for (const b of bad) out.push({ ...b, proof: ok }); } }
  return out;
}
