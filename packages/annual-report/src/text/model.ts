/** What the text rules share: the page as laid out, tied to the tags, and proof that a table speaks of the same thing. */
import type { Ctx } from '../engine.ts';
import { fileOf } from '../engine.ts';
import type { Evidence } from '../findings.ts';
import type { Fact } from '../ixbrl.ts';
import { buildLayout } from '../layout.ts';
import type { Layout, NumTok, Row, Table } from '../layout-types.ts';
import type { XDoc, XEl } from '../xml.ts';

export interface Model {
  c: Ctx; L: Layout; tables: Table[];
  /** The numeric facts printed in a cell. */
  factsIn(t: NumTok): Fact[];
  /** Tables with tagged figures without dimensions: the primary statements. */
  tagged: Set<Table>;
}
const LAYOUTS = new WeakMap<XDoc, Layout>();
/** The layout is costly: one per document set, whoever asks. */
export function layoutOf(docs: XDoc[]): Layout { const k = docs[0]!; let l = LAYOUTS.get(k); if (!l) LAYOUTS.set(k, l = buildLayout(docs)); return l; }

export function buildModel(c: Ctx, L = layoutOf(c.docs)): Model {
  const by = new Map<XEl, Fact[]>();
  for (const f of c.inst.facts) if (f.kind === 'nonFraction' && !f.hidden) for (const p of f.parts) for (const e of p.walk()) { const a = by.get(e); if (a) a.push(f); else by.set(e, [f]); }
  const factsIn = (t: NumTok) => { const s = new Set<Fact>(); for (const e of t.els) for (const f of by.get(e) ?? []) s.add(f); return [...s]; };
  const tagged = new Set<Table>();
  if (by.size) for (const t of L.tables) { let n = 0; for (const r of t.rows) for (const x of r.cells) if (x && factsIn(x).length) n++; if (n >= 3) tagged.add(t); }
  return { c, L, tables: L.tables, factsIn, tagged };
}

export const plain = (f: Fact) => !!f.ctx && !Object.keys(f.ctx.dims).length && !Object.keys(f.ctx.typed).length;
export const period = (f: Fact) => f.ctx?.instant ?? `${f.ctx?.start}/${f.ctx?.end}`;
export const periodText = (p: string) => p.replace('/', ' to ');
export const money = (f: Fact) => f.unit?.num.length === 1 && !f.unit.den.length && /iso4217/i.test(f.unit.num[0]!);
/** One unit of the last digit printed. */
export const ulp = (t: { decimalsShown: number }) => 10 ** -t.decimalsShown;

export function norm(s: string): string {
  return s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/['’`´*]/g, ' ').replace(/\(\s*(?:note?|nota|notes?|rif)?\s*[\d.,\s-]*\)/g, ' ').replace(/[^\p{L}\d]+/gu, ' ').replace(/\s+/g, ' ').trim();
}
export function show(n: number, lang: string, dec?: number): string { return n.toLocaleString(lang === 'it' ? 'it-IT' : 'en-GB', dec === undefined ? { maximumFractionDigits: 2, useGrouping: 'always' as unknown as boolean } : { minimumFractionDigits: dec, maximumFractionDigits: dec, useGrouping: 'always' as unknown as boolean }); }

export function at(e: XEl): Pick<Evidence, 'file' | 'line' | 'elementId' | 'pos' | 'end'> { return { file: fileOf(e.doc.uri), line: e.line(), elementId: e.attr('id'), pos: e.pos, end: e.end }; }
export const cellEvidence = (m: Model, r: Row, t: NumTok, label?: string): Evidence => ({ ...at(t.els[0]!), page: r.page, factIdx: m.factsIn(t)[0]?.idx, shown: t.text.trim().slice(0, 80), label: (label ?? r.label).slice(0, 120), value: String(t.value) });
export const factEvidence = (m: Model, f: Fact, label?: string): Evidence => ({ ...at(f.el), page: m.L.pageOf(f.el) || undefined, factIdx: f.idx, shown: f.shown.trim().slice(0, 80), label: (label ?? f.name).slice(0, 120), value: f.value.slice(0, 40) });
