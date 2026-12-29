/** Opens a published amount with the company's own note: a run of rows that adds up to it in both years. */
import type { Pair } from './types.ts';

export interface NoteRow { label: string; amounts: Pair }
interface Run { at: number; end: number; nums: number[]; label: string }
const NUM = /^\(?[-–—]?\(?\d{1,3}(?:[.,’']\d{3})*(?:[.,]\d{1,2})?\)?%?$|^\(?[-–—]?\d+(?:[.,]\d{1,2})?\)?%?$|^[-–—]$/;
function num(t: string): number { if (/^[-–—]$/.test(t)) return 0; const neg = /^\(|^[-–—]/.test(t); let d = t.replace(/[()%–—-]/g, ''); const m = /[.,](\d{1,2})$/.exec(d); const dec = m ? m[1]! : ''; if (dec) d = d.slice(0, -dec.length - 1); const v = Number(d.replace(/[.,’']/g, '') + (dec ? '.' + dec : '')); return neg ? -v : v; }
/** The text as a chain of "words, then numbers" rows. Built once per report. */
export class NoteText {
  private runs: Run[] = []; private index = new Map<string, number[]>();
  constructor(text: string) { const toks = text.split(/\s+/).filter(Boolean); let words: string[] = [], cur: Run | undefined; const push = () => { if (cur && cur.nums.length >= 2) { const i = this.runs.push(cur) - 1; const k = `${Math.abs(cur.nums[0]!)}|${Math.abs(cur.nums[1]!)}`; const l = this.index.get(k); if (l) l.push(i); else this.index.set(k, [i]); words = []; } cur = undefined; };
    toks.forEach((t, i) => { if (NUM.test(t)) { if (!cur) { cur = { at: i, end: i, nums: [], label: words.slice(-14).join(' ') }; } cur.nums.push(num(t)); cur.end = i; } else { if (cur && cur.nums.length < 2) { words.push(...toks.slice(cur.at, cur.end + 1)); cur = undefined; } else push(); words.push(t); } }); push(); }
  /** `amounts` as effects on profit; the result has the same signs and adds up (tables of more than three rows may be out by one unit of the last digit shown), or is undefined. */
  breakdown(amounts: Pair): NoteRow[] | undefined {
    if (amounts[1] === undefined || !amounts[0] || !amounts[1]) return undefined; let best: { rows: NoteRow[]; scale: number } | undefined;
    for (const scale of [1, 1e3, 1e6]) { if (scale > 1 && Math.abs(amounts[0]) < scale) continue; const a = r2(amounts[0] / scale), b = r2(amounts[1] / scale); const digits = Math.max(String(Math.abs(Math.round(a))).length, String(Math.abs(Math.round(b))).length) + (a % 1 || b % 1 ? 1 : 0); if (digits < 3) continue; // small numbers match by chance
      const step = Math.min(1, a % 1 || b % 1 ? 0.1 : 1); for (const at of this.index.get(`${Math.abs(a)}|${Math.abs(b)}`) ?? []) { const T = this.runs[at]!, sign = Math.sign(T.nums[0]!) * Math.sign(a), sign2 = Math.sign(T.nums[1]!) * Math.sign(b); if (sign !== sign2) continue;
        for (const dir of [-1, 1]) { let s0 = 0, s1 = 0; const rows: Run[] = []; for (let i = at + dir, n = 0; i >= 0 && i < this.runs.length && n < 25; i += dir, n++) { const r = this.runs[i]!; if (dir < 0 ? this.runs[i + 1]!.at - r.end > 18 : r.at - this.runs[i - 1]!.end > 18) break; if (!/\p{L}{3}/u.test(r.label) || Math.abs(r.nums[0]!) === Math.abs(T.nums[0]!) && Math.abs(r.nums[1]!) === Math.abs(T.nums[1]!)) break; if (r.nums[0] || r.nums[1]) rows.push(r); s0 = r2(s0 + r.nums[0]!); s1 = r2(s1 + r.nums[1]!); if (rows.length < 2) continue;
            const slack = rows.length > 3 ? step : 0; if (Math.abs(s0 - T.nums[0]!) <= slack + 1e-9 && Math.abs(s1 - T.nums[1]!) <= slack + 1e-9 && new Set(rows.map(x => x.label)).size === rows.length) { const out = (dir < 0 ? [...rows].reverse() : rows).map(x => ({ label: clean(x.label), amounts: [r2(x.nums[0]! * sign * scale), r2(x.nums[1]! * sign * scale)] as Pair })); if (!best || out.length > best.rows.length) best = { rows: out, scale }; break; } } } } if (best) break; }
    return best?.rows; }
}
const r2 = (n: number) => Math.round(n * 100) / 100;
const clean = (s: string) => { let t = s.replace(/^.*(?:20\d\d|Note?|Variazion[ei]|Change|euro\/000|migliaia)[\s%)\d.]+(?=\p{L})/iu, ''), b; do { b = t; t = t.replace(/^(?:[^\p{L}]+|n\.?s\.?\s+)/iu, ''); } while (t !== b); return t.trim(); };
