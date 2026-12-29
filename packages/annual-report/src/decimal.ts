/** Exact decimals: amounts in accounts must add up to the last digit, which binary floating point does not do. value = n / 10^s */
export interface Dec { n: bigint; s: number }
export const ZERO: Dec = { n: 0n, s: 0 };
const P = (k: number) => 10n ** BigInt(k);
export function num(v: string): Dec | undefined {
  const m = /^\s*([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?\s*$/.exec(v); if (!m || !(m[2] || m[3])) return undefined; let s = (m[3] ?? '').length - +(m[4] ?? 0), n = BigInt((m[2] ?? '') + (m[3] ?? ''));
  if (Math.abs(s) > 4000) return undefined; if (s < 0) { n *= P(-s); s = 0; } return { n: m[1] === '-' ? -n : n, s };
}
const up = (a: Dec, s: number) => a.n * P(s - a.s);
export const add = (a: Dec, b: Dec): Dec => { const s = Math.max(a.s, b.s); return { n: up(a, s) + up(b, s), s }; };
export const neg = (a: Dec): Dec => ({ n: -a.n, s: a.s });
export const mul = (a: Dec, b: Dec): Dec => ({ n: a.n * b.n, s: a.s + b.s });
export const div = (a: Dec, b: Dec, digits = 20): Dec | undefined => b.n === 0n ? undefined : { n: (a.n * P(digits + b.s)) / (b.n * P(a.s)), s: digits };
export const cmp = (a: Dec, b: Dec): number => { const s = Math.max(a.s, b.s), d = up(a, s) - up(b, s); return d < 0n ? -1 : d > 0n ? 1 : 0; };
export const text = (d: Dec): string => { const s = (d.n < 0n ? -d.n : d.n).toString().padStart(d.s + 1, '0'); return (d.n < 0n ? '-' : '') + (d.s ? (s.slice(0, -d.s) + '.' + s.slice(-d.s)).replace(/\.?0+$/, '') : s); };
/** Round half to even at `decimals` places, as XBRL 2.1 does. */
export function round(a: Dec, decimals: number): Dec {
  if (decimals === Infinity || decimals >= a.s) return a; const q = P(a.s - decimals), neg = a.n < 0n, x = neg ? -a.n : a.n; let r = x / q; const m = x % q, h = q / 2n; if (m > h || (m === h && r % 2n === 1n)) r++; const n = neg ? -r : r; return decimals >= 0 ? { n, s: decimals } : { n: n * P(-decimals), s: 0 };
}
export const eqRounded = (a: Dec, b: Dec, decimals: number) => cmp(round(a, decimals), round(b, decimals)) === 0;
/** The values a reported number can stand for: ± half a unit of its last accurate digit (Calculations 1.1, round to nearest). */
export function interval(a: Dec, decimals: number): { lo: Dec; hi: Dec } {
  if (decimals === Infinity) return { lo: a, hi: a }; const half: Dec = decimals >= 0 ? { n: 5n, s: decimals + 1 } : { n: 5n * P(-decimals - 1), s: 0 }; return { lo: add(a, neg(half)), hi: add(a, half) };
}
