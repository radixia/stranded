/** Read models for the screen: statements as the company presents them, and the piece of the page that proves a number. */
import type { Ctx } from './engine.ts';
import type { XEl } from './xml.ts';
import { ctxKey, type Fact } from './ixbrl.ts';
import { AR, LR, NS, kLocal } from './ns.ts';
import type { BaseLabels } from './base.ts';

export type LabelFn = (key: string, preferred?: string) => string;
export function labeller(c: Ctx, base: BaseLabels | undefined, lang = c.lang ?? 'en'): LabelFn {
  const idx = new Map<string, number>(); c.base?.concepts.forEach((x, i) => idx.set(`${c.base!.ns[x[0]]}#${x[1]}`, i)); const L = lang.slice(0, 2).toLowerCase();
  return (key, preferred) => { const own = c.dts.labels(key).filter(r => r.kind === 'label'), pick = (role: string) => own.find(r => r.role === role && r.lang.toLowerCase().startsWith(L)); const r = (preferred && pick(preferred)) || pick(LR.std) || own.find(r => r.role === LR.std); const i = idx.get(key); return r?.text.trim() || (i !== undefined && base?.std[i]?.replace(/ \[(abstract|astratto)\]$/i, '')) || kLocal(key).replace(/([a-z])([A-Z])/g, '$1 $2'); };
}
export interface StRow { key: string; label: string; depth: number; abstract: boolean; ext: boolean; cells: (number | null)[] }
export interface Statement { role: string; title: string; kind: 'position' | 'income' | 'cashflow' | 'equity' | 'other'; columns: string[]; rows: StRow[] }
const MARK: [Statement['kind'], string[]][] = [['equity', ['StatementOfChangesInEquityAbstract', 'StatementOfChangesInEquityLineItems', 'StatementOfChangesInEquityTable']], ['position', ['EquityAndLiabilities', 'Assets', 'StatementOfFinancialPositionAbstract']], ['cashflow', ['CashFlowsFromUsedInOperatingActivities', 'StatementOfCashFlowsAbstract']], ['income', ['ComprehensiveIncome', 'BasicEarningsLossPerShare', 'Revenue', 'IncomeStatementAbstract', 'ProfitLoss']]];
export function statements(c: Ctx, label: LabelFn): Statement[] {
  const by = new Map<string, Fact[]>(); for (const f of c.inst.facts) (by.get(f.key) ?? by.set(f.key, []).get(f.key)!).push(f); const out: Statement[] = [];
  for (const role of c.dts.elrs(AR.parentChild)) {
    const tree = c.dts.tree(AR.parentChild, role), names = new Set(tree.map(t => kLocal(t.key))); const kind = MARK.find(([, m]) => m.some(x => names.has(x)))?.[0] ?? 'other'; const num = tree.filter(t => c.dts.concepts.get(t.key)?.numeric && by.has(t.key)); if (num.length < 3) continue;
    const eq = kind === 'equity'; const plain = (f: Fact) => !!f.ctx && (eq || !Object.keys(f.ctx.dims).length); const period = (f: Fact) => f.ctx!.instant ?? f.ctx!.end ?? ''; const cnt = new Map<string, number>(); const col = (f: Fact) => eq ? Object.values(f.ctx!.dims).sort().join('+') || 'total' : period(f);
    for (const t of num) for (const f of by.get(t.key)!) if (plain(f)) cnt.set(col(f), (cnt.get(col(f)) ?? 0) + 1); let cols = [...cnt].filter(([, n]) => n >= Math.max(1, Math.max(...cnt.values()) * (eq ? 0.05 : 0.25))).map(x => x[0]); cols = eq ? cols.sort((a, b) => +(a === 'total') - +(b === 'total')) : cols.sort().reverse(); if (!cols.length) continue;
    const rows: StRow[] = []; const ends = eq ? [...new Set(num.flatMap(t => by.get(t.key)!.filter(plain).map(f => c.dts.concepts.get(t.key)!.periodType === 'instant' ? '' : period(f))))].filter(Boolean).sort().reverse().slice(0, 2) : [''];
    for (const pe of ends) { if (eq) rows.push({ key: '', label: pe, depth: 0, abstract: true, ext: false, cells: [] });
      for (const t of tree) { const k = c.dts.concepts.get(t.key); if (!k || k.sg !== 'item' || k.kind === 'domain') continue; if (eq && k.abstract) continue; const start = /periodStart/.test(t.arc?.preferredLabel ?? '');
        const cells = cols.map(cl => { const l = (by.get(t.key) ?? []).filter(f => plain(f) && col(f) === cl && (!eq || (k.periodType === 'instant' ? f.ctx!.instant!.slice(0, 4) === String(+pe.slice(0, 4) - (start ? 1 : 0)) : period(f) === pe))); return l[0]?.idx ?? null; }); if (!k.abstract && cells.every(x => x === null)) continue;
        rows.push({ key: t.key, label: label(t.key, t.arc?.preferredLabel), depth: t.depth, abstract: k.abstract, ext: c.isExt(k.doc), cells }); } }
    for (let i = rows.length - 1; i >= 0; i--) if (rows[i]!.abstract && (i === rows.length - 1 || (rows[i + 1]!.abstract && rows[i + 1]!.depth <= rows[i]!.depth))) rows.splice(i, 1);
    out.push({ role, title: c.dts.roles.get(role)?.[0]?.definition || role.split('/').pop()!, kind, columns: cols.map(x => eq ? (x === 'total' ? 'Total' : x.split('+').map(m => label(m)).join(', ')) : x), rows });
  }
  const o = ['position', 'income', 'cashflow', 'equity', 'other']; return out.sort((a, b) => o.indexOf(a.kind) - o.indexOf(b.kind));
}
export interface FactView { idx: number; name: string; label: string; ext: boolean; shown: string; value: string; num?: number; unit: string; period: string; dims: string[]; decimals?: string; scale: number; negated: boolean; hidden: boolean; format?: string; line: number }
export function factView(c: Ctx, f: Fact, label: LabelFn): FactView { return { idx: f.idx, name: f.name, label: label(f.key), ext: !!f.concept && c.isExt(f.concept.doc), shown: f.shown.trim().slice(0, 200), value: f.value.slice(0, 200), num: f.num, unit: f.unit ? f.unit.num.map(kLocal).join('*') + (f.unit.den.length ? ' per ' + f.unit.den.map(kLocal).join('*') : '') : '', period: f.ctx ? f.ctx.instant ?? `${f.ctx.start} to ${f.ctx.end}` : '', dims: f.ctx ? Object.entries(f.ctx.dims).map(([d, m]) => `${label(d)}: ${label(m)}`) : [], decimals: f.decimals, scale: f.scale, negated: f.negated, hidden: f.hidden, format: f.format, line: f.el.line() }; }

const DROP = new Set(['script', 'iframe', 'object', 'embed', 'link', 'meta', 'base', 'form', 'input', 'button', 'audio', 'video']); const KEEP = new Set(['class', 'style', 'colspan', 'rowspan', 'width', 'height', 'align', 'valign', 'dir', 'viewBox', 'd', 'fill', 'stroke', 'transform', 'x', 'y', 'preserveAspectRatio']);
const e1 = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); const VOID = new Set(['br', 'img', 'hr', 'col', 'wbr', 'area']);
/** The page (or table) around an element, rebuilt from an allow-list so nothing in a filed report can run. Marked elements get class "ar-hit". */
export function proof(c: Ctx, el: XEl, marks: Set<XEl>, maxChars = 1_500_000): { html: string; css: string[] } {
  let box = el; while (box.parent && box.parent.local !== 'body' && box.parent.local !== 'html' && box.parent.end - box.parent.pos < maxChars && !(pageish(box) && box.end - box.pos > 300)) box = box.parent;
  const out: string[] = []; const go = (n: XEl | string) => { if (typeof n === 'string') { out.push(e1(n)); return; } const l = n.local.toLowerCase(); if (DROP.has(l) || l === 'style' || (n.ns === NS.ix && l === 'header')) return; const ix = n.ns === NS.ix, hit = marks.has(n); if (ix && !hit) { n.children.forEach(go); return; } const tag = ix ? (/\b(div|table|p)\b/.test([...n.elements()].map(x => x.local).join(' ')) ? 'div' : 'span') : /^[a-z][a-z0-9]*$/i.test(n.local) ? n.local : 'span';
    let a = ''; for (const x of n.attrs) if (!x.prefix && KEEP.has(x.local) && !(x.local === 'style' && /expression|javascript:|url\((?!['"]?data:)/i.test(x.value))) { if (hit && x.local === 'class') continue; a += ` ${x.local}="${e1(x.value)}"`; } const src = n.attr('src') ?? n.attr('href', NS.xlink); if ((l === 'img' || l === 'image') && src?.startsWith('data:image/')) a += ` ${l === 'img' ? 'src' : 'href'}="${e1(src)}"`;
    if (hit) a += ` class="${e1((n.attr('class') ?? '') + ' ar-hit')}"`; out.push(`<${tag}${a}>`); if (VOID.has(l)) return; n.children.forEach(go); out.push(`</${tag}>`); }; go(box);
  const css: string[] = []; for (const s of el.doc.root.find('style')) { const t = s.text(); if (t.length < 25_000_000) css.push(t.replace(/@import[^;]+;/g, '').replace(/url\((?!\s*['"]?data:)[^)]*\)/gi, 'none')); } return { html: out.join(''), css };
}
/** Page containers of the usual converters, or an element that has many siblings of its own kind directly under the body. */
function pageish(e: XEl): boolean { const c = e.attr('class') ?? '', id = e.attr('id') ?? ''; if (/(^|\s)(pf|page|pdf-page|pageView|PageContainer)(\s|\d|$)/i.test(c) || /^(pf|page)[-_]?[0-9a-f]+$/i.test(id)) return true; const p = e.parent; if (!p || e.end - e.pos < 3000) return false; let n = 0; for (const s of p.elements()) if (s.local === e.local && s.end - s.pos > 1500) n++; return n >= 8; }
void ctxKey;
