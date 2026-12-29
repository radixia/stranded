/** Seals a forecast before the first IFRS 18 reports appear, so that nobody, we included, can change it unnoticed. */
import type { Restatement } from './types.ts';
export interface Seal { algorithm: 'SHA-256'; sha256: string; sealedAt: string; /** The exact text that was hashed; it contains sealedAt. */ canonical: string }
/** JSON with sorted keys and no spaces: the same content always gives the same text. */
export function canonicalJson(v: unknown): string {
  if (v === null || v === undefined) return 'null'; if (typeof v === 'number') { if (!Number.isFinite(v)) throw new Error('A forecast cannot hold an infinite or missing number'); return JSON.stringify(Object.is(v, -0) ? 0 : v); } if (typeof v !== 'object') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`; const o = v as Record<string, unknown>; return `{${Object.keys(o).filter(k => o[k] !== undefined).sort().map(k => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(',')}}`;
}
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('');
const digest = async (t: string) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)));
export async function sealForecast(r: Restatement, now: Date = new Date()): Promise<Seal> { const sealedAt = now.toISOString(), canonical = canonicalJson({ forecast: r, sealedAt }); return { algorithm: 'SHA-256', sha256: await digest(canonical), sealedAt, canonical }; }
/** The clock is ours: publish the hash, or have it time-stamped by a third party, to prove the date to others. */
export async function verifySeal(s: Seal): Promise<boolean> { try { return s.sha256 === await digest(s.canonical) && JSON.parse(s.canonical).sealedAt === s.sealedAt; } catch { return false; } }
