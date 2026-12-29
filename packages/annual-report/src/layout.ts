/**
 * Reads a report the way a person does: pages, lines, tables, numbers. Works on HTML tables and on PDF conversions whose text is
 * positioned with CSS. It never looks at ix: elements (they are transparent; ix:header is skipped), so a stripped report gives the same result.
 */
import type { XDoc, XEl } from './xml.ts';
import { NS } from './ns.ts';
import type { Block, Column, Layout, NumTok, Page, Period, Row, StatementKind, Table } from './layout-types.ts';

// ---------------------------------------------------------------- CSS (only what decides where text stands)
interface Css { left?: number; top?: number; bottom?: number; right?: number; width?: number; height?: number; fs?: number; em?: number; abs?: boolean; rel?: boolean; bold?: boolean; none?: boolean; block?: boolean; inline?: boolean; sx?: number; tx?: number; ty?: number; rot?: 90 | 270; ml?: number; ls?: number; lh?: number; brk?: boolean; pctW?: number; pctH?: number }
const UNIT: Record<string, number> = { px: 1, pt: 4 / 3, in: 96, cm: 37.795, mm: 3.7795, pc: 16, '': 1 };
const len = (v: string): number | undefined => { const m = /^\s*(-?[\d.]+(?:e-?\d+)?)\s*(px|pt|in|cm|mm|pc|)\s*(?:!.*)?$/.exec(v); return m ? +m[1]! * UNIT[m[2]!]! : undefined; };
function decls(body: string, o: Css): Css {
  for (let i = 0; i < body.length;) {
    let e = body.indexOf(';', i); if (e < 0) e = body.length; const c = body.indexOf(':', i); if (c < 0) break; if (c > e) { i = e + 1; continue; }
    const k = body.slice(i, c).trim().toLowerCase(), v = body.slice(c + 1, e).trim(); i = e + 1;
    switch (k) {
      case 'left': case 'top': case 'bottom': case 'right': { const n = len(v); if (n !== undefined) o[k] = n; break; }
      case 'width': { const n = len(v); if (n !== undefined) o.width = n; else if (/^[\d.]+%/.test(v)) o.pctW = parseFloat(v) / 100; break; }
      case 'height': { const n = len(v); if (n !== undefined) o.height = n; else if (/^[\d.]+%/.test(v)) o.pctH = parseFloat(v) / 100; break; }
      case 'font-size': { const n = len(v); if (n !== undefined) o.fs = n; else if (/^[\d.]+(em|%)/.test(v)) o.em = v.includes('%') ? parseFloat(v) / 100 : parseFloat(v); break; }
      case 'position': if (/^absolute/.test(v)) o.abs = true; else if (/^relative/.test(v)) { o.rel = true; o.abs = false; } else o.abs = false; break;
      case 'font-weight': o.bold = /bold|[6-9]00/.test(v); break;
      case 'font-family': if (/bold|heavy|black|semib|demi/i.test(v) && o.bold === undefined) o.bold = true; break;
      case 'font': { const m = /([\d.]+(?:px|pt))/.exec(v); if (m) o.fs = len(m[1]!); if (/\bbold\b/.test(v)) o.bold = true; break; }
      case 'display': if (v.startsWith('none')) o.none = true; else if (v.startsWith('inline')) { o.inline = true; o.none = false; } else { if (v.startsWith('block')) o.block = true; o.none = false; } break;
      case 'margin-left': { const n = len(v); if (n !== undefined) o.ml = n; break; }
      case 'letter-spacing': { const n = len(v); if (n !== undefined) o.ls = n; break; }
      case 'line-height': { const n = len(v); if (n !== undefined && /[a-z]/.test(v)) o.lh = n; break; }
      case 'page-break-before': case 'break-before': case 'page-break-after': case 'break-after': if (/always|page/.test(v)) o.brk = true; break;
      case '-webkit-transform': case 'transform': {
        const m = /matrix\(([^)]*)\)/.exec(v);
        if (m) { const a = m[1]!.split(',').map(Number); if (Math.abs(a[0]!) < Math.abs(a[1]!)) { o.rot = a[1]! < 0 ? 90 : 270; o.sx = Math.abs(a[1]!); } else o.sx = Math.abs(a[0]!) || 1; if (a[4]) o.tx = a[4]; if (a[5]) o.ty = a[5]; break; }
        const s = /scale\(\s*([\d.]+)/.exec(v), t = /translate\(\s*(-?[\d.]+)px\s*,\s*(-?[\d.]+)px/.exec(v), r = /rotate\(\s*(-?[\d.]+)deg/.exec(v);
        if (s) o.sx = +s[1]!; if (t) { o.tx = +t[1]!; o.ty = +t[2]!; } if (r) { const d = ((+r[1]! % 360) + 360) % 360; if (Math.abs(d - 270) < 20) o.rot = 90; else if (Math.abs(d - 90) < 20) o.rot = 270; } break;
      }
    }
  }
  return o;
}
class Sheet {
  cls = new Map<string, Css>(); tag = new Map<string, Css>(); private inline = new Map<string, Css>(); private combo = new Map<string, Css>();
  add(css: string) {
    let i = 0; const n = css.length;
    while (i < n) {
      const o = css.indexOf('{', i); if (o < 0) break; let sel = css.slice(i, o); const c0 = sel.lastIndexOf('*/'); if (c0 >= 0) sel = sel.slice(c0 + 2); sel = sel.trim();
      if (sel[0] === '@') {
        if (/^@media/.test(sel) && !/print/.test(sel)) { i = o + 1; continue; } // rules inside apply; the stray "}" is skipped below
        let d = 1, k = o + 1; while (k < n && d) { const a = css.indexOf('{', k), b = css.indexOf('}', k); if (b < 0) { k = n; break; } if (a >= 0 && a < b) { d++; k = a + 1; } else { d--; k = b + 1; } } i = k; continue;
      }
      while (sel[0] === '}') sel = sel.slice(1).trim();
      if (sel[0] === '@') { i = css.indexOf('@', i); continue; }
      let e = css.indexOf('}', o); if (e < 0) e = n; const body = css.slice(o + 1, e); i = e + 1;
      if (sel.length > 4000 || body.length > 20000) continue;
      let d: Css | undefined;
      for (const s of sel.split(',')) { const last = s.trim().split(/[\s>+~]+/).pop()!; if (last.includes(':') || last.includes('[') || last.includes('#')) continue; const m = /^([\w-]*)((?:\.[\w-]+)*)$/.exec(last); if (!m) continue;
        d ??= decls(body, {}); const cs = m[2]!.split('.').filter(Boolean); if (cs.length > 1) continue; const map = cs.length ? this.cls : this.tag, key = cs[0] ?? m[1]!; if (!cs.length && s.trim() !== last) continue; const p = map.get(key); map.set(key, p ? { ...p, ...d } : d); }
    }
  }
  of(el: XEl): Css {
    let cls = '', st = ''; for (const a of el.attrs) if (a.name === 'class') cls = a.value; else if (a.name === 'style') st = a.value;
    const key = `${el.local} ${cls}`; let c = this.combo.get(key);
    if (!c) { c = { ...(this.tag.get(el.local) ?? {}) }; if (cls) for (const k of cls.split(/\s+/)) { const d = this.cls.get(k); if (d) Object.assign(c, d); } this.combo.set(key, c); }
    if (!st) return c; let s = this.inline.get(st); if (!s) { s = decls(st, {}); if (this.inline.size < 50000) this.inline.set(st, s); } return { ...c, ...s };
  }
}

// ---------------------------------------------------------------- text runs
interface Part { el: XEl; at: number }
interface Run { page: number; seq: number; x: number; x2: number; y: number; fs: number; bold: boolean; text: string; parts: Part[]; rot?: 90 | 270; abs: boolean }
interface Cell { r: number; c: number; cs: number; rs: number; runs: Run[]; bold: boolean }
interface Grid { page: number; seq: number; endSeq: number; rows: Cell[][]; el: XEl; y: number; x: number }
const NARROW = new Set("iljI.,;:'|!’·"), SEMI = new Set('ftr()-[]/ "“”°\u00a0');
/** Rough advance width in em: enough to tell a word space from a column gap. */
function textWidth(t: string): number { let w = 0; for (let i = 0; i < t.length; i++) { const c = t[i]!; if (c >= '0' && c <= '9') w += 0.53; else if (NARROW.has(c)) w += 0.25; else if (SEMI.has(c)) w += 0.31; else if (c === 'm' || c === 'M' || c === 'w' || c === 'W' || c === '—') w += 0.82; else if (c >= 'A' && c <= 'Z') w += 0.64; else w += 0.5; } return w; }

const BLOCK = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'ul', 'ol', 'section', 'article', 'header', 'footer', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'table', 'tr', 'td', 'th', 'caption', 'hr', 'figure', 'body', 'main', 'center', 'form', 'fieldset', 'address', 'nav', 'aside']);
const SKIP = new Set(['script', 'style', 'head', 'title', 'meta', 'link', 'img', 'noscript', 'object', 'canvas', 'input', 'button']);

interface St { ox: number; oy: number; cw: number; ch: number; s: number; fs: number; bold: boolean; ls: number; rot?: 90 | 270; cell?: Cell; grid?: Grid; abs: boolean; lh?: number }
interface Reading { runs: Run[]; grids: Grid[]; pages: Page[]; pageEl: Map<XEl, number>; positioned: boolean; flat: Run[] }

function read(docs: XDoc[]): Reading {
  const R: Reading = { runs: [], grids: [], pages: [], pageEl: new Map(), positioned: false, flat: [] };
  let seq = 0, page = 0, inPage = false, flowY = 0, nAbs = 0; const newPage = (el?: XEl) => { page++; R.pages.push({ n: page, el, text: '' }); if (el) R.pageEl.set(el, page); };
  for (const doc of docs) {
    const sheet = new Sheet(); for (const e of doc.root.walk()) { if (e.local === 'style') { const t = e.text(); sheet.add(t); } else if (e.local === 'body') break; }
    // Pages: elements with a page-like size, or a page-like class.
    const body = doc.root.child('body') ?? doc.root; inPage = false; const PAGECLS = /^(page|pf|pageview|awpage|dmpage|pdf-?page|pagecontainer|sheet)$/i;
    const isPage = (e: XEl, c: Css): boolean => { if (e.local !== 'div' && e.local !== 'section' && e.local !== 'article') return false; const w = c.width ?? 0, h = c.height ?? 0;
      if (w >= 380 && h >= 380 && w <= 4000 && h <= 4000 && w / h > 0.35 && w / h < 3) return true; return (e.attr('class') ?? '').split(/\s+/).some(k => PAGECLS.test(k)); };
    // cursor of the current line
    let cx = 0, cy = 0, sx = 0, cur: Run | undefined, space = false, lineH = 0;
    const flush = () => { if (cur) { if (cur.text.trim()) { cur.seq = seq++; if (cellNow) cellNow.runs.push(cur); else R.runs.push(cur); R.flat.push(cur); } cur = undefined; } space = false; };
    let cellNow: Cell | undefined;
    const newline = (st: St) => { if (cur) { flush(); cy += lineH || st.fs * st.s * 1.25; if (!st.abs) flowY = cy; } cx = sx; space = false; };
    const text = (t: string, el: XEl, st: St) => {
      if (!page) newPage(); const em = st.fs * st.s; lineH = (st.lh ?? st.fs * 1.25) * st.s;
      if (!/\S/.test(t)) { if (t.includes('\n') && t.length > 1) { if (cur) space = true; return; } const n = t.length; cx += (0.28 * n + st.ls / (st.fs || 1) * n) * em; if (n >= 5 && !st.cell) flush(); else if (cur) space = true; return; }
      let s = t.replace(/[\s\u00a0\u2007\u2009\u202f]+/g, m => m.length >= 5 && !st.cell && !m.includes('\n') ? '\u0001' : ' '); 
      if (s.includes('\u0001')) { const ps = s.split('\u0001'); ps.forEach((p, i) => { if (p.trim()) text(p, el, st); if (i < ps.length - 1) { flush(); cx += 1.6 * em; } }); return; }
      if (s[0] === ' ') { if (cur) space = true; cx += 0.28 * em; s = s.slice(1); } const trail = s.endsWith(' '); if (trail) s = s.slice(0, -1);
      if (!cur) { cur = { page, seq: 0, x: cx, x2: cx, y: cy, fs: em, bold: st.bold, text: '', parts: [], rot: st.rot, abs: st.abs }; space = false; }
      if (space && cur.text) cur.text += ' '; space = trail; cur.parts.push({ el, at: cur.text.length }); cur.text += s; if (!st.bold && /[\p{L}\d]/u.test(s)) cur.bold = false; if (em > cur.fs) cur.fs = em;
      cx += (textWidth(s) + st.ls / (st.fs || 1) * s.length) * em; cur.x2 = cx; if (trail) cx += 0.28 * em;
    };
    const visit = (el: XEl, st: St): void => {
      for (const c of el.children) {
        if (typeof c === 'string') { text(c, el, st); continue; }
        const tag = c.local;
        if (c.ns === NS.ix) { if (tag === 'header') continue; visit(c, st); continue; }
        if (SKIP.has(tag)) continue;
        if (tag === 'br') { newline(st); if (st.cell) space = true; continue; }
        const css = sheet.of(c); if (css.none) continue;
        if (!inPage && isPage(c, css)) {
          flush(); newPage(c); inPage = true; const s = { x: cx, y: cy, sx, f: flowY }; cx = sx = 0; cy = flowY = 0;
          visit(c, { ox: 0, oy: 0, cw: css.width ?? 800, ch: css.height ?? 1120, s: 1, fs: css.fs ?? st.fs, bold: css.bold ?? false, ls: 0, abs: false });
          flush(); inPage = false; cx = s.x; cy = s.y; sx = s.sx; flowY = s.f; continue;
        }
        if (css.brk && !inPage && page) { flush(); newPage(c); cy = flowY = 0; }
        const fs = css.fs ?? (css.em ? st.fs * css.em : /^h[1-3]$/.test(tag) ? st.fs * 1.3 : st.fs), own = css.sx ?? 1, bold = css.bold ?? (tag === 'b' || tag === 'strong' || tag === 'th' || /^h[1-6]$/.test(tag) ? true : st.bold);
        const n: St = { ...st, fs, bold, ls: css.ls ?? st.ls, s: st.s * own, rot: css.rot ?? st.rot, lh: css.lh ?? st.lh };
        if (tag === 'table') { table(c, n, css, st); continue; }
        if (css.abs) {
          nAbs++; const keep = { cx, cy, sx, cur, space, lineH };
          const w = css.width ?? (css.pctW ? st.cw / st.s * css.pctW : undefined), h = css.height ?? (css.pctH ? st.ch / st.s * css.pctH : undefined);
          const x = css.left !== undefined ? st.ox + (css.left + (css.tx ?? 0)) * st.s : css.right !== undefined && w !== undefined ? st.ox + st.cw - (css.right + w) * st.s : cx;
          let top: number, base: number; const boxH = h !== undefined ? h * n.s : fs * n.s * 1.2;
          if (css.top !== undefined) { top = st.oy + (css.top + (css.ty ?? 0)) * st.s; base = top; } else if (css.bottom !== undefined) { const b = st.oy + st.ch - css.bottom * st.s; top = b - (h !== undefined ? h * st.s : boxH); base = b - boxH; if (own !== 1) top = b - boxH; } else { top = cy; base = cy; }
          n.ox = x; n.oy = top; n.cw = (w ?? st.cw / st.s) * n.s; n.ch = h !== undefined ? h * n.s : st.ch; n.abs = true;
          if (st.cell) { // positioned words inside a table cell belong to the cell's text
            const same = cur && Math.abs(cur.y - base) < 0.6 * fs * n.s; if (cur && same) { const gap = x - cur.x2; space = space && !!cur.text && (/\s$/.test(cur.text) || gap > 0.12 * fs * n.s || !/\d$/.test(cur.text)) || gap > 0.3 * fs * n.s; } else if (cur) space = true;
            cx = sx = x; cy = base; if (cur) cur.y = base; visit(c, n); continue;
          }
          flush(); cx = sx = x; cy = base; visit(c, n); flush(); ({ cx, cy, sx, space, lineH } = keep); space = false; continue;
        }
        const w = css.width; const spacer = css.inline && w !== undefined && c.children.every(k => typeof k === 'string' && !k.trim());
        if (spacer || (tag === 'span' && css.ml !== undefined && c.children.length === 0)) { const d = ((w ?? 0) + (css.ml ?? 0)) * n.s; cx += d; if (d > 1.05 * fs * n.s && !st.cell) { flush(); } else if (d > 0.13 * fs * n.s && cur) space = true; continue; }
        const isBlock = (BLOCK.has(tag) && !css.inline) || css.block;
        if (isBlock) {
          if (st.cell) { if (cur) { space = true; cy += lineH || fs * n.s * 1.2; cx = sx; } visit(c, n); if (cur) space = true; continue; }
          newline(st); if (!n.abs) { cy = Math.max(cy, flowY); } const oldSx = sx; if (css.left !== undefined && css.rel || css.ml) { sx += ((css.rel ? css.left ?? 0 : 0) + (css.ml ?? 0)) * st.s; } cx = sx;
          visit(c, n); newline(n); sx = oldSx; cx = sx; if (!n.abs) flowY = cy; continue;
        }
        if (css.ml) cx += css.ml * st.s; visit(c, n);
      }
    };
    const table = (el: XEl, n: St, css: Css, outer: St) => {
      const saved = { cur, space, cx, cy, sx, cell: cellNow }; if (outer.cell && cur) { cur.seq = seq++; outer.cell.runs.push(cur); R.flat.push(cur); } else if (!outer.cell) flush(); cur = undefined;
      if (!page) newPage();
      if (css.abs) { nAbs++; n.ox = outer.ox + (css.left ?? 0) * outer.s; if (css.top !== undefined) n.oy = outer.oy + css.top * outer.s; else if (css.bottom !== undefined) n.oy = outer.oy + outer.ch - (css.bottom + (css.height ?? 0)) * outer.s; if (css.height !== undefined) n.ch = css.height * n.s; }
      const g: Grid = { page, seq: seq++, endSeq: 0, rows: [], el, y: outer.abs ? n.oy : cy, x: n.ox }; const occ: number[] = []; let r = -1;
      const row = (tr: XEl) => { r++; const cells: Cell[] = []; g.rows.push(cells); let k = 0; for (let i = 0; i < occ.length; i++) if (occ[i]) occ[i]!--;
        for (const td of tr.elements()) { if (td.ns === NS.ix) { for (const x of td.elements()) if (x.local === 'td' || x.local === 'th') cellOf(x); continue; } if (td.local === 'td' || td.local === 'th') cellOf(td); }
        function cellOf(td: XEl) { while (occ[k]) k++; const cs = Math.max(1, +(td.attr('colspan') ?? 1) || 1), rs = Math.max(1, +(td.attr('rowspan') ?? 1) || 1); const c: Cell = { r, c: k, cs, rs, runs: [], bold: false }; if (rs > 1) for (let i = k; i < k + cs; i++) occ[i] = rs; k += cs;
          if (!td.children.length) return; const tc = sheet.of(td); const s: St = { ...n, cell: c, grid: g, abs: outer.abs, bold: tc.bold ?? (td.local === 'th' ? true : n.bold), fs: tc.fs ?? n.fs };
          if (tc.abs) { s.ox = n.ox + (tc.left ?? 0) * n.s; s.oy = tc.top !== undefined ? n.oy + tc.top * n.s : tc.bottom !== undefined ? n.oy + n.ch - (tc.bottom + (tc.height ?? 0)) * n.s : n.oy; if (tc.height !== undefined) s.ch = tc.height * n.s; }
          cellNow = c; cur = undefined; space = false; cx = sx = s.ox; if (tc.abs) cy = s.oy; visit(td, s); flush(); cellNow = undefined; if (c.runs.length) { c.bold = c.runs.every(q => q.bold); cells.push(c); } }
      };
      const rows = (e: XEl) => { for (const x of e.elements()) if (x.local === 'tr') row(x); else if (x.local === 'tbody' || x.local === 'thead' || x.local === 'tfoot' || x.ns === NS.ix) rows(x); else if (x.local === 'caption') { cellNow = undefined; visit(x, { ...n, cell: undefined }); flush(); } };
      rows(el); g.endSeq = seq; R.grids.push(g); cellNow = saved.cell; cur = undefined; space = false; ({ cx, cy, sx } = saved); if (!outer.abs) { cy += 20 * (g.rows.length + 1); flowY = Math.max(flowY, cy); }
    };
    visit(body, { ox: 0, oy: 0, cw: 800, ch: 1120, s: 1, fs: 13.33, bold: false, ls: 0, abs: false }); flush();
  }
  if (!R.pages.length) newPage(); R.positioned = nAbs > 200; return R;
}

// ---------------------------------------------------------------- numbers and dates
const MINUS = '\\-\\u2010-\\u2015\\u2212';
const NUMRE = new RegExp(`^([(\\[]?)\\s*([${MINUS}+]?)\\s*(?:€|EUR|Euro|USD|\\$|£)?\\s*([(\\[]?)\\s*([${MINUS}]?)\\s*((?:\\d{1,3}(?:[.,'’ ]\\d{3})+|\\d+)(?:[.,]\\d+)?|[.,]\\d+)\\s*(?:€)?\\s*([)\\]]?)\\s*([${MINUS}]?)\\s*(%|bps?|p\\.?p\\.?)?\\s*([)\\]]?)\\s*(?:\\*{1,3}|\\(\\*+\\))?$`, 'i');
const DASHRE = new RegExp(`^[(]?\\s*[${MINUS}]{1,3}\\s*(%|€)?\\s*[)]?$`);
export interface ParsedNumber { value: number; neg: boolean; decimalsShown: number; percent: boolean; dash: boolean }
export function parseNumber(t: string, comma: boolean): ParsedNumber | undefined {
  const s = t.replace(/[\s\u00a0]+/g, ' ').replace(/(?<=\d[.,]) (?=\d)|(?<=\d) (?=[.,]\d)/g, '').trim(); if (!s || s.length > 40) return undefined; if (DASHRE.test(s)) return { value: 0, neg: false, decimalsShown: 0, percent: false, dash: true };
  const m = NUMRE.exec(s); if (!m || ((m[6] || m[9]) && !m[1] && !m[3])) return undefined; const neg = !!(m[1] || m[3] || (m[2] && m[2] !== '+') || m[4] || m[7]); let d = m[5]!; const dot = (d.match(/\./g) ?? []).length, com = (d.match(/,/g) ?? []).length; let ip = d, fp = '';
  const split = (sep: string) => { const i = d.lastIndexOf(sep); ip = d.slice(0, i); fp = d.slice(i + 1); };
  if (dot && com) split(d.lastIndexOf('.') > d.lastIndexOf(',') ? '.' : ','); else if (dot === 1) { if (!comma || !/\.\d{3}$/.test(d) || /^0\d*\./.test(d) && !/^0\.\d{3}$/.test(d)) split('.'); else if (/^0\./.test(d)) split('.'); } else if (com === 1) { if (comma || !/,\d{3}$/.test(d) || /^0,/.test(d)) split(','); }
  ip = ip.replace(/\D/g, ''); const v = Number((ip || '0') + (fp ? '.' + fp : '')); if (!Number.isFinite(v)) return undefined; return { value: neg ? -v : v, neg, decimalsShown: fp.length, percent: !!m[8], dash: false };
}
const MONTHS: Record<string, number> = {}; const mon = (n: number, ...w: string[]) => { for (const x of w) MONTHS[x] = n; };
mon(1, 'gennaio', 'gen', 'january', 'jan'); mon(2, 'febbraio', 'feb', 'february'); mon(3, 'marzo', 'mar', 'march'); mon(4, 'aprile', 'apr', 'april'); mon(5, 'maggio', 'mag', 'may'); mon(6, 'giugno', 'giu', 'june', 'jun'); mon(7, 'luglio', 'lug', 'july', 'jul'); mon(8, 'agosto', 'ago', 'august', 'aug'); mon(9, 'settembre', 'set', 'sett', 'september', 'sep', 'sept'); mon(10, 'ottobre', 'ott', 'october', 'oct'); mon(11, 'novembre', 'nov', 'november'); mon(12, 'dicembre', 'dic', 'december', 'dec');
const MW = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|');
const D1 = new RegExp(`(?<![\\d.,/])(\\d{1,2})\\s*[./\\-]\\s*(\\d{1,2})\\s*[./\\-]\\s*((?:20|19)?\\d{2})(?![\\d,])`, 'g'), D2 = new RegExp(`(?<!\\d)(\\d{1,2})\\s*(?:°|º|st|nd|rd|th)?[\\s\\-.]*(${MW})\\.?[\\s\\-]*((?:20|19)\\d{2}|['’]?\\d{2}(?!\\d))`, 'gi'), D3 = new RegExp(`(?<![a-z])(${MW})\\.?\\s*(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*((?:20|19)\\d{2})`, 'gi'), YR = /(?<![\d.,/])((?:20)\d{2})(?!\d|[.,/]\d)/g;
const iso = (y: number, m: number, d: number): string | undefined => { const t = new Date(Date.UTC(y, m - 1, d)); return t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? t.toISOString().slice(0, 10) : undefined; };
const year = (y: string) => { const n = +y.replace(/\D/g, ''); return n < 100 ? 2000 + n : n; };
/** All dates in a text, in reading order. */
export function findDates(t0: string): { date: string; at: number }[] {
  const t = mend(t0);
  const o: { date: string; at: number }[] = []; const put = (d: string | undefined, at: number) => { if (d && !o.some(x => Math.abs(x.at - at) < 3)) o.push({ date: d, at }); };
  for (const m of t.matchAll(D1)) { const a = +m[1]!, b = +m[2]!, y = year(m[3]!); if (y > 1990 && y < 2100) put(b <= 12 ? iso(y, b, a) : iso(y, a, b), m.index); }
  for (const m of t.matchAll(D2)) put(iso(year(m[3]!), MONTHS[m[2]!.toLowerCase()]!, +m[1]!), m.index); for (const m of t.matchAll(D3)) put(iso(year(m[3]!), MONTHS[m[1]!.toLowerCase()]!, +m[2]!), m.index); return o.sort((a, b) => a.at - b.at);
}
/** "202 5" and "31/12/ 2025": spaces left by kerning. */
const mend = (t: string) => t.replace(/(?<=\b20\d) (?=\d(?!\d))|(?<=\b20) (?=\d\d(?!\d))|(?<=\d[./]) (?=\d)/g, '');
export const findYears = (t: string): number[] => [...mend(t).matchAll(YR)].map(m => +m[1]!);
const YEARISH = new RegExp(`^(?:(?:al|at|as at|as of|for|fy|esercizio|anno|year|dic|dicembre|december|dec|31)\\s*[.:]?\\s*)*(?:20\\d{2})(?:\\s*[(*]+.*)?$`, 'i');
export const isHeaderish = (t: string): boolean => YEARISH.test(mend(t.trim())) || findDates(t).length > 0;

// ---------------------------------------------------------------- lines and segments
interface Seg { x: number; x2: number; text: string; parts: Part[]; bold: boolean; fs: number }
interface Line { page: number; y: number; segs: Seg[]; seq: number; fs: number; bold: boolean; text: string }
function lines(runs: Run[], turned?: Run[]): Line[] {
  const out: Line[] = []; const by = new Map<number, Run[]>(); for (const r of runs) { const a = by.get(r.page); if (a) a.push(r); else by.set(r.page, [r]); }
  for (const [page, rs0] of [...by].sort((a, b) => a[0] - b[0])) {
    // A landscape page: its text is rotated; turn it.
    const chars = (f: (r: Run) => boolean) => rs0.reduce((n, r) => n + (f(r) ? r.text.length : 0), 0); const total = chars(() => true); const rot = chars(r => r.rot === 90) > total * 0.6 ? 90 : chars(r => r.rot === 270) > total * 0.6 ? 270 : undefined;
    const rs = (rot ? rs0.filter(r => r.rot === rot) : rs0.filter(r => !r.rot)); if (!rot && turned) for (const r of rs0) if (r.rot) turned.push(r); if (rot) for (const r of rs) { const w = r.x2 - r.x, x = r.x, y = r.y; r.x = rot === 90 ? -y : y; r.y = rot === 90 ? x : -x; r.x2 = r.x + w; }
    const absolute = rs.some(r => r.abs); const o = absolute ? [...rs].sort((a, b) => a.y - b.y || a.x - b.x) : rs; let cur: Run[] = []; let y = 0;
    const from = out.length; const end = () => { if (cur.length) out.push(line(page, cur)); cur = []; };
    for (const r of o) { if (cur.length && Math.abs(r.y + r.fs * 0.0 - y) > 0.42 * Math.min(r.fs, cur[0]!.fs)) end(); if (!cur.length) y = r.y; cur.push(r); } end(); if (absolute) out.push(...halves(out.splice(from)));
  }
  return out;
}
/** Two pages (or two tables) side by side: a second column of row labels starts right of the first table's numbers. Reads left, then right. */
function halves(ls: Line[]): Line[] {
  if (ls.length < 12) return ls; const x2 = Math.max(...ls.flatMap(l => l.segs.map(s => s.x2))), x0 = Math.min(...ls.flatMap(l => l.segs.map(s => s.x))), w = x2 - x0; const starts = new Map<number, number>();
  for (const l of ls) for (const s of l.segs) if (s.x > x0 + w * 0.38 && s.x < x0 + w * 0.68 && /\p{L}{3}/u.test(s.text) && s.text.length > 6) { const k = Math.round(s.x / 6); for (const q of [k, k + 1]) starts.set(q, (starts.get(q) ?? 0) + 1); }
  const [k, n] = [...starts].sort((a, b) => b[1] - a[1])[0] ?? [0, 0]; if (n < 6 || n < ls.length * 0.14) return ls; const cut = Math.min(...ls.flatMap(l => l.segs.filter(s => Math.abs(s.x - k * 6) < 9).map(s => s.x))) - 4;
  const D = /\d/; const cross = ls.reduce((a, l) => a + l.segs.filter(s => s.x < cut - 10 && s.x2 > cut + 12).length, 0); const numL = ls.filter(l => l.segs.some(s => s.x2 < cut && D.test(s.text) && !/\p{L}{3}/u.test(s.text))).length, numR = ls.filter(l => l.segs.some(s => s.x > cut + 30 && D.test(s.text) && !/\p{L}{3}/u.test(s.text))).length;
  if (cross > ls.length * 0.12 || ((numL < 4 || numR < 3) && cross > 2)) return ls; const L: Line[] = [], R: Line[] = []; const off = Math.max(...ls.map(l => l.y)) + 400;
  const part = (l: Line, segs: Seg[], dy: number): Line => ({ ...l, y: l.y + dy, segs, bold: segs.every(s => s.bold || !/\p{L}/u.test(s.text)), text: segs.map(s => s.text).join('  ') });
  for (const l of ls) { const a = l.segs.filter(s => s.x < cut), b = l.segs.filter(s => s.x >= cut); if (a.length) L.push(part(l, a, 0)); if (b.length) R.push(part(l, b, off)); } return [...L, ...R];
}
function line(page: number, rs: Run[]): Line {
  rs.sort((a, b) => a.x - b.x || a.seq - b.seq); const segs: Seg[] = [];
  for (const r of rs) { const p = segs[segs.length - 1]; const num = (t: string) => /^[(\-–]?[\d.,]*\d[)]?%?$|^[-–—]$/.test(t.trim());
    if (p && r.x - p.x2 < 0.95 * r.fs && !num(r.text) && !num(p.text)) { const sp = /[\s(]$/.test(p.text) || Math.abs(r.x - p.x2) < 0.08 * r.fs ? '' : ' '; const at = p.text.length + sp.length; p.text += sp + r.text; for (const q of r.parts) p.parts.push({ el: q.el, at: q.at + at }); p.x2 = Math.max(p.x2, r.x2); p.bold &&= r.bold; }
    else segs.push({ x: r.x, x2: r.x2, text: r.text, parts: [...r.parts], bold: r.bold, fs: r.fs }); }
  const main = rs.reduce((a, b) => b.text.length > a.text.length ? b : a); return { page, y: rs[0]!.y, segs, seq: Math.min(...rs.map(r => r.seq)), fs: main.fs, bold: rs.every(r => r.bold || !/\p{L}/u.test(r.text)), text: segs.map(s => s.text).join('  ') };
}

// ---------------------------------------------------------------- a table before interpretation
interface GCell { c: number; cs: number; text: string; els: XEl[]; bold: boolean; x: number }
interface GRow { page: number; y: number; cells: GCell[]; seq: number }
interface Raw { page: number; seq: number; endSeq: number; ncol: number; rows: GRow[]; above: string[]; y: number; colX?: number[]; upper?: Line[] }
const uniq = <T,>(a: T[]) => [...new Set(a)];

interface XCell extends GCell { x2: number; parts: Part[] }
const NUMTOK = new RegExp(`\\(?\\s?[${MINUS}]?\\d[\\d.,]*\\s?%?\\)?|[${MINUS}](?![\\d\\p{L}])`, 'gu');
function fromGrid(g: Grid): Raw {
  let ncol = 0; const rows: { page: number; y: number; cells: XCell[]; seq: number }[] = []; let top = Infinity;
  for (const cs of g.rows) { const cells: XCell[] = []; let y = 0;
    for (const c of cs) { let t = ''; const parts: Part[] = []; for (const r of c.runs) { if (t) t += ' '; for (const p of r.parts) parts.push({ el: p.el, at: p.at + t.length }); t += r.text; } const lead = t.length - t.trimStart().length; t = t.trim(); if (!t) continue; if (lead) for (const p of parts) p.at = Math.max(0, p.at - lead);
      if (!cells.length) y = c.runs[0]!.y; top = Math.min(top, c.runs[0]!.y); cells.push({ c: c.c, cs: c.cs, text: t, els: uniq(parts.map(p => p.el)), parts, bold: c.bold, x: c.runs[0]!.x, x2: Math.max(...c.runs.map(r => r.x2)) }); ncol = Math.max(ncol, c.c + c.cs); }
    if (cells.length) rows.push({ page: g.page, y, cells, seq: cs[0]?.runs[0]?.seq ?? g.seq }); }
  // several numbers in one cell: the converter merged columns; give each its own
  for (let k = ncol - 1; k >= 0; k--) { let multi = 0, tot = 0, most = 0; for (const r of rows) for (const c of r.cells) if (c.c === k && c.cs === 1 && /\d/.test(c.text) && !/\p{L}{3}/u.test(c.text)) { tot++; const m = c.text.match(NUMTOK) ?? []; const rest = c.text.replace(NUMTOK, '').trim(); if (m.length > 1 && !rest && findDates(c.text).length === 0) { multi++; most = Math.max(most, m.length); } }
    if (multi < 2 || multi < tot * 0.4 || most > 40) continue;
    for (const r of rows) { r.cells = r.cells.flatMap(c => { if (c.c > k) { c.c += most - 1; return [c]; } if (c.c + c.cs - 1 > k || (c.c < k && c.c + c.cs > k)) { c.cs += most - 1; return [c]; } if (c.c !== k) return [c];
      const isNums = !/\p{L}{3}/u.test(c.text) && !c.text.replace(NUMTOK, '').trim(); const toks = isNums ? [...c.text.matchAll(NUMTOK)] : [...c.text.matchAll(/\S+/g)]; if (toks.length < 2 || (!isNums && toks.length !== most)) { c.cs = isNums ? 1 : most; return [c]; }
      return toks.slice(0, most).map((m, q) => { const a = m.index, b = a + m[0].length; const ps = c.parts.filter((p, z) => p.at < b && (c.parts[z + 1]?.at ?? 1e9) > a); return { ...c, c: k + q, cs: 1, text: m[0].trim(), parts: ps, els: uniq((ps.length ? ps : c.parts.slice(-1)).map(p => p.el)) }; }); }); }
    ncol += most - 1; }
  // rows that miss an empty cell stand one column aside: trust the position on the page
  const isN = (c: XCell) => c.cs === 1 && /\d/.test(c.text) && !/\p{L}{2}/u.test(c.text); const parts: (typeof rows)[] = []; let lx = 0; for (const r of rows) { const x = r.cells[0]!.x; if (!parts.length || Math.abs(x - lx) > 350) parts.push([]); parts[parts.length - 1]!.push(r); lx = x; }
  let colX: number[] | undefined;
  for (const rs of parts) { const med: number[] = []; for (let k = 0; k < ncol; k++) { const v = rs.flatMap(r => r.cells.filter(c => c.c === k && isN(c)).map(c => c.x2)).sort((a, b) => a - b); med.push(v.length >= 2 ? v[v.length >> 1]! : NaN); } colX ??= med;
    // the column of small note numbers often holds a shifted value or two; its own median stays right only when they are few
    const known = med.map((m, k) => [m, k] as const).filter(x => !Number.isNaN(x[0])); if (known.length < 2 || rs.every(r => r.cells.every(c => c.x === rs[0]!.cells[0]!.x))) continue;
    // when most rows miss the cell, the medians are wrong too: the places on the page decide
    const xs = rs.flatMap(r => r.cells.filter(isN).map(c => c.x2)).sort((a, b) => a - b); const cl: number[][] = []; for (const x of xs) { const c = cl[cl.length - 1]; if (c && x - c[c.length - 1]! < 18) c.push(x); else cl.push([x]); } const solid = cl.filter(c => c.length >= 2 && c[c.length - 1]! - c[0]! < 60); if (solid.length === known.length && solid.length === cl.length) known.forEach((q, i) => { const m = solid[i]![solid[i]!.length >> 1]!; (q as unknown as number[])[0] = m; med[q[1]] = m; });
    if (!known.every(([m], i) => i === 0 || m - known[i - 1]![0] > 25)) continue;
    for (const r of rs) { const ns = r.cells.filter(isN); if (!ns.length || ns.length > known.length) continue; const now = ns.reduce((a, c) => a + (Number.isNaN(med[c.c]!) ? 0 : Math.abs(c.x2 - med[c.c]!)), 0); if (now < 30 * ns.length) continue;
      const pick: number[] = []; let from = 0, cost = 0; for (let q = 0; q < ns.length; q++) { let best = -1, bd = 1e9; for (let z = from; z <= known.length - (ns.length - q); z++) { const d = Math.abs(ns[q]!.x2 - known[z]![0]); if (d < bd) { bd = d; best = z; } } if (best < 0) { cost = 1e9; break; } pick.push(known[best]![1]); cost += bd; from = best + 1; }
      if (cost < now * 0.4 && !r.cells.some(c => !ns.includes(c) && pick.includes(c.c))) { ns.forEach((c, q) => { c.c = pick[q]!; }); r.cells.sort((a, b) => a.c - b.c); } } }
  return { page: g.page, seq: g.seq, endSeq: g.endSeq, ncol, rows, above: [], y: Number.isFinite(top) ? top : g.y, colX };
}

/** Finds tables in positioned lines: runs of lines with numbers standing in columns. */
function fromLines(ls: Line[], comma: boolean, turned: Run[] = []): { raws: Raw[]; used: Set<Line> } {
  const raws: Raw[] = [], used = new Set<Line>(); let i = 0; const by = new Map<number, Line[]>(); for (const l of ls) { const a = by.get(l.page); if (a) a.push(l); else by.set(l.page, [l]); }
  for (const [page, L0] of by) {
    // numbers glued to a label by a short gap: "Totale attivo 123.456 120.001"
    const L = L0.map(l => ({ l, segs: l.segs.flatMap(s => splitTail(s, comma)) })); const isNum = (t: string) => !!parseNumber(t, comma) || /^\d+[.,]?$/.test(t) || isHeaderish(t) && t.length < 28;
    const cnt = L.map(({ segs }) => segs.filter(s => isNum(s.text)).length); const wide = L.map(({ l, segs }) => segs.length === 1 && l.text.length > 95);
    i = 0; while (i < L.length) {
      if (!cnt[i] || L[i]!.segs.length < 2) { i++; continue; } let j = i, last = i, gap = 0; const fs = L[i]!.l.fs;
      for (j = i + 1; j < L.length; j++) { const dy = L[j]!.l.y - L[j - 1]!.l.y; if (dy > 9 * fs) break; if (cnt[j] && L[j]!.segs.length >= 1) { last = j; gap = 0; } else if (wide[j]) { gap += 3; } else gap++; if (gap > 7) break; }
      // header lines above
      const labelX = Math.min(...L.slice(i, last + 1).map(q => q.segs[0]!.x)); let h = i; while (h > 0 && i - h < 9 && !wide[h - 1] && L[h]!.l.y - L[h - 1]!.l.y < 4 * fs && (L[h - 1]!.segs.length >= 2 || (L[h - 1]!.segs[0]!.x > labelX + 6 * fs && L[h - 1]!.l.text.length < 40))) h--;
      const body = L.slice(i, last + 1); const numeric = body.filter((_, k) => cnt[i + k]).length; if (numeric < 3) { i = last + 1; continue; }
      const sel = L.slice(h, last + 1); const cols = columnsOf(sel.map(s => s.segs), isNum, fs); if (!cols.length) { i = last + 1; continue; }
      const rows: GRow[] = sel.map(({ l, segs }) => ({ page, y: l.y, seq: l.seq, cells: place(segs, cols, isNum, fs, labelX) })); for (const { l } of sel) used.add(l); joinLabels(rows, fs);
      // column titles printed vertically
      const tr = turned.filter(r => r.page === page && r.text.trim().length > 1 && r.y > L[i]!.l.y - 260 && r.y < L[i]!.l.y + 30 && r.x > labelX + 4 * fs); if (tr.length > 1) { const cells = new Map<number, GCell>(); for (const r of tr.sort((a, b) => a.x - b.x)) { let best = 0, bd = 1e9; cols.forEach((x, k) => { const d = Math.abs(x - fs - r.x); if (d < bd) { bd = d; best = k; } }); if (bd > 4 * fs) continue; const c = cells.get(best + 1); if (c) { c.text += ' ' + r.text; c.els.push(...r.parts.map(p => p.el)); } else cells.set(best + 1, { c: best + 1, cs: 1, text: r.text, els: r.parts.map(p => p.el), bold: r.bold, x: r.x }); } if (cells.size) rows.unshift({ page, y: rows[0]!.y - fs, seq: rows[0]!.seq, cells: [...cells.values()].sort((a, b) => a.c - b.c) }); }
      raws.push({ page, seq: L[h]!.l.seq, endSeq: L[last]!.l.seq, ncol: cols.length + 1, rows, above: [], y: L[h]!.l.y }); i = last + 1;
    }
  }
  return { raws, used };
}
/** Numbers centred beside a label of two or more lines: the lines above and below belong to the row. */
function joinLabels(rows: GRow[], fs: number) {
  for (let i = 0; i < rows.length; i++) { const r = rows[i]!; if (r.cells.some(c => c.c === 0) || !r.cells.some(c => /\d|^[-–—]$/.test(c.text))) continue; const only = (q?: GRow) => q && q.cells.length === 1 && q.cells[0]!.c === 0; const up = rows[i - 1], dn = rows[i + 1]; const near = (q: GRow) => Math.abs(q.y - r.y) < 0.95 * fs; const c: GCell[] = [];
    if (only(up) && near(up!)) { c.push(up!.cells[0]!); let k = i - 1; const p = rows[k - 1]; void p; rows.splice(k, 1); i--; } if (only(dn) && near(dn!)) { c.push(dn!.cells[0]!); rows.splice(i + 1, 1); } if (c.length) r.cells.unshift({ ...c[0]!, text: c.map(x => x.text).join(' '), els: uniq(c.flatMap(x => x.els)) }); }
}
const TAIL = new RegExp(`^(.*?[\\p{L})%.:'’"”])\\s+((?:\\(?[${MINUS}]?\\s?\\d{1,3}(?:[.,]\\d{3})*(?:[.,]\\d+)?\\)?|[${MINUS}])(?:\\s+(?:\\(?[${MINUS}]?\\s?\\d{1,3}(?:[.,]\\d{3})*(?:[.,]\\d+)?\\)?|[${MINUS}]))+)$`, 'u');
function splitTail(s: Seg, comma: boolean): Seg[] {
  if (s.text.length > 160) return [s]; const nums = (t: string) => t.match(new RegExp(`\\(?[${MINUS}]?\\s?\\d[\\d.,]*\\)?|[${MINUS}]`, 'g')) ?? []; const m = TAIL.exec(s.text); let from = -1; if (m) from = s.text.length - m[2]!.length; else if (/^[\d\s.,()\-–—]+$/.test(s.text) && nums(s.text).length > 1 && nums(s.text).every(n => parseNumber(n, comma))) from = 0;
  if (from < 0) return [s]; const out: Seg[] = []; const w = s.x2 - s.x, n = s.text.length || 1; const piece = (a: number, b: number) => { const raw = s.text.slice(a, b), t = raw.trim(); if (!t) return; a += raw.indexOf(t); b = a + t.length; const ps = s.parts.filter((p, i) => p.at < b && (s.parts[i + 1]?.at ?? n) > a); out.push({ x: s.x + w * a / n, x2: s.x + w * b / n, text: t, parts: ps.map(p => ({ el: p.el, at: Math.max(0, p.at - a) })), bold: s.bold, fs: s.fs }); };
  piece(0, from); const re = new RegExp(`\\(?[${MINUS}]?\\s?\\d[\\d.,]*\\)?|[${MINUS}]`, 'g'); re.lastIndex = from; for (let k = re.exec(s.text); k; k = re.exec(s.text)) piece(k.index, k.index + k[0].length); return out;
}
/** Column right edges from the numbers of all rows. */
function columnsOf(rows: Seg[][], isNum: (t: string) => boolean, fs: number): number[] {
  const xs: number[] = []; for (const r of rows) for (const s of r) if (isNum(s.text) && !isHeaderish(s.text)) xs.push(s.x2); xs.sort((a, b) => a - b); if (!xs.length) return [];
  const cl: number[][] = [[xs[0]!]]; for (const x of xs.slice(1)) { const c = cl[cl.length - 1]!; if (x - c[c.length - 1]! < 1.1 * fs && x - c[0]! < 5 * fs) c.push(x); else cl.push([x]); }
  // the usual number of columns, taken from full rows, drops stray clusters
  const good = cl.filter(c => c.length >= Math.max(2, rows.length * 0.04)); return (good.length ? good : cl).map(c => c[c.length >> 1]!);
}
function place(segs: Seg[], cols: number[], isNum: (t: string) => boolean, fs: number, labelX = -1e9): GCell[] {
  const out: GCell[] = []; const left = cols[0]! - 6 * fs; const nums: Seg[] = []; const mk = (s: Seg, c: number, cs = 1): GCell => ({ c, cs, text: s.text, els: uniq(s.parts.map(p => p.el)), bold: s.bold, x: s.x });
  for (const s of segs) if (isNum(s.text) && s.x2 > left && !(isHeaderish(s.text) && s.x < labelX + 3 * fs && cols[0]! - s.x > 4 * fs)) nums.push(s); else { const mid = (s.x + s.x2) / 2; let c = 0; if (mid > cols[0]! - 5 * fs && s.x > segs[0]!.x + 1) { let best = 0, bd = 1e9; cols.forEach((x, k) => { const d = Math.min(Math.abs(x - s.x2), Math.abs(x - mid - 2 * fs)); if (d < bd) { bd = d; best = k; } }); c = best + 1; } out.push(mk(s, c)); }
  // monotone assignment of numbers to columns, minimum distance
  const m = nums.length, k = cols.length; if (m) { if (m === k) nums.forEach((s, i) => out.push(mk(s, i + 1))); else if (m < k) { const INF = 1e12; const D = Array.from({ length: m + 1 }, () => new Array<number>(k + 1).fill(INF)), T = Array.from({ length: m + 1 }, () => new Array<number>(k + 1).fill(0)); for (let j = 0; j <= k; j++) D[0]![j] = 0;
    for (let i = 1; i <= m; i++) for (let j = i; j <= k; j++) { const skip = D[i]![j - 1]!, take = D[i - 1]![j - 1]! + Math.abs(nums[i - 1]!.x2 - cols[j - 1]!); if (take <= skip) { D[i]![j] = take; T[i]![j] = 1; } else D[i]![j] = skip; }
    for (let i = m, j = k; i > 0 && j > 0; j--) if (T[i]![j]) { out.push(mk(nums[i - 1]!, j)); i--; } } else for (const s of nums) { let best = 0, bd = 1e9; cols.forEach((x, j) => { const d = Math.abs(x - s.x2); if (d < bd) { bd = d; best = j; } }); out.push(mk(s, best + 1)); } }
  // several texts in one column: join
  const by = new Map<number, GCell>(); for (const c of out.sort((a, b) => a.c - b.c || a.x - b.x)) { const p = by.get(c.c); if (p) { p.text += ' ' + c.text; p.els = uniq([...p.els, ...c.els]); } else by.set(c.c, c); } return [...by.values()];
}

// ---------------------------------------------------------------- interpretation
const NOTEHDR = /^(?:\(?\s*(?:note?s?|nota|rif\.?|ref\.?|riferimenti?|n\.?|nr\.?|n°|notes? no\.?|note illustrative|note esplicative|nota integrativa)\s*\)?\s*(?:n\.?|al bilancio|to the .*|esplicativ[ae]|illustrativ[ae])?)$/i;
const NOTEVAL = /^\(?\s*(?:note?\s*|nota\s*)?(?:[A-Z]?\d{1,2}(?:[.\-]\d{1,2}){0,3}\.?[a-z]?|[A-Z]\.?\d{0,2}|\d{1,2}\s*[a-z])(?:\s*[-,;/e&]\s*(?:[A-Z]?\d{1,2}(?:[.\-]\d{1,2}){0,3}[a-z]?))*\s*\)?$/;
const PCT = /%|incidenza|percent/i, CHG = /variazion|change|delta|scostament|differen|var\.|Δ/i, RELP = /parti\s*correlat|related\s*part|di\s*cui|of\s*which/i;
export const KINDS: [StatementKind, RegExp][] = [
  ['equity', /movimentazion[ei]\s+(?:del|di)\s+patrimonio|variazion[ei]\s+(?:nel|del|di|dei|delle|intervenute)[^.]{0,30}patrimonio\s+netto|prospetto\s+(?:delle\s+variazioni\s+)?del\s+patrimonio\s+netto|chang\w*\s+in\s+(?:\w+\s+){0,3}equity|statement\s+of\s+(?:consolidated\s+)?equity|movements?\s+in\s+(?:\w+\s+){0,3}equity|patrimonio\s+netto\s+consolidato\s*[-–:]?\s*movimenti/i],
  ['cashflow', /rendiconto\s+finanziario|flussi\s+di\s+cassa|cash\s*flows?\s+statement|statements?\s+of\s+(?:consolidated\s+)?cash\s*flows?|flussi\s+finanziari/i],
  ['comprehensive', /conto\s+economico\s+(?:consolidato\s+)?complessivo|(?:altre|altri)\s+componenti\s+(?:di|del)\s+(?:conto|reddit)|comprehensive\s+income|redditivit[aà]['’]?\s+(?:consolidata\s+)?complessiva|risultato\s+(?:economico\s+)?complessivo|utile\s+complessivo|conto\s+economico\s*complessivo/i],
  ['income', /conto\s+economico|income\s+statement|statements?\s+of\s+(?:consolidated\s+)?(?:profit\s+(?:or|and)\s+loss|income|operations)|profit\s+(?:and|or|&)\s+loss|(?:utile|prospetto\s+dell['’]utile)[^.]{0,20}\/?\s*\(?perdita\)?\s+consolidat/i],
  ['position', /(?:situazione|posizione|stato|prospetto\s+della\s+situazione)\s+patrimoniale|statement\s+of\s+(?:\w+\s+){0,2}financial\s+position|balance\s+sheet|stato\s+patrimoniale/i],
];
const CONTENT: [StatementKind, RegExp][] = [
  ['position', /^(?:totale\s+(?:delle\s+)?(?:attivit|attivo|passivit|passivo|patrimonio)|total\s+(?:assets|liabilities|equity|current|non-?current)|attivit[aà]['’]?\s+(?:non\s+)?correnti|passivit[aà]['’]?\s+(?:non\s+)?correnti|avviamento|goodwill|rimanenze|inventories|(?:trade\s+receivables|crediti\s+commerciali)$|debiti\s+commerciali$|capitale\s+sociale|share\s+capital|riserve)/i],
  ['income', /^(?:ricavi|revenues?|altri\s+(?:ricavi|proventi)|(?:costi?|spese)\s+(?:per|del|della)|personnel|employee\s+benefits?\s+expense|cost\s+of\s+(?:sales|goods)|gross\s+(?:profit|margin)|risultato\s+operativo|operating\s+(?:profit|result|income)|ebit\b|ebitda|proventi\s+finanziari|oneri\s+finanziari|finance\s+(?:income|costs?)|imposte|income\s+tax|utile\s+(?:\(?perdita\)?\s+)?(?:base\s+)?per\s+azione|(?:basic|diluted)\s+earnings|risultato\s+(?:prima|ante))/i],
  ['comprehensive', /(?:altre\s+componenti|other\s+comprehensive|risultato\s+complessivo|redditivit[aà]\S*\s+complessiva|comprehensive\s+income|attuarial|actuarial|remeasurement|copertura|hedg|riclassificat|reclassified|conversione|translation)/i],
  ['cashflow', /(?:flusso|flussi|cash\s*flows?|disponibilit[aà]\S*\s+liquide[^.]*(?:inizi|fin)|cash\s+and\s+cash\s+equivalents\s+at|liquidit[aà]\S*\s+(?:netta\s+)?(?:generat|assorbit)|(?:incremento|decremento|variazione)[^.]{0,20}(?:crediti|debiti|rimanenze|capitale)|(?:increase|decrease)[^.]{0,12}\s+in\s+|rimborso|repayment|dividendi\s+(?:pagati|distribuiti)|dividends\s+paid|investimenti\s+in|acquisition\s+of|disinvest)/i],
];
const EQHDR = /capitale|share\s+capital|riserv|reserve|util[ie]|retained|patrimonio|equity|terzi|non-?controlling|minorit|azioni|treasury|sovrapprezzo|premium/i;
const CONS = /consolidat|\bdi\s+gruppo\b|\bgroup\b|\bdel\s+gruppo\b/i, SEP = /bilancio\s+(?:separat|d['’]\s*esercizio)|prospett\w+\s+contabil\w+\s+separat|separat[oei]\b|parent\s+company|capogruppo|separate\s+financial|bilancio\s+di\s+esercizio|statutory|company\s+financial\s+statements/i;
export function scaleOf(t: string): { scale: number; currency?: string } | undefined {
  const s = t.replace(/\s+/g, ' '); const cur = /euro|€|\beur\b|eur\//i.test(s) ? 'EUR' : /US\s*\$|usd|dollar/i.test(s) ? 'USD' : /£|gbp|sterl/i.test(s) ? 'GBP' : /chf/i.test(s) ? 'CHF' : undefined;
  if (/(?:migliaia|thousands?|k€|€\s*k\b|€k\b|eur\s*k\b|(?:euro|€|eur)\s*[/.]?\s*(?:mgl|migl)|(?:€|euro|eur)\s*[/\-]?\s*[.'’`´(]?\s*\/?\s*\.?000|(?<![\d.,])['’]000|000\s*(?:\/\s*)?(?:€|euro)|mgl|migl\.|tausend|milliers)/i.test(s) && !/\d{1,3}[.,]?\d*\s+(?:migliaia|thousand)/i.test(s)) return { scale: 3, currency: cur };
  if (/(?:(?:in|di|valori|importi|amounts|euro|€|eur|dati)[^.\d]{0,25}\b(?:milioni|millions?|mln|mio)\b|\((?:milioni|millions?|mln|€\s?m(?:ln|illions?)?|eur\s?m)[^)]{0,20}\)|^(?:milioni|millions?|mln|€\s?m(?:ln)?)\b(?:\s+(?:di|of))?\s*(?:euro|€|eur)?$|(?:€|euro|eur)\s*\/?\s*(?:mln|m\b|mil\.?|mio|milioni|millions?))/i.test(s) && !/\d+[.,]?\d*\s*(?:milioni|millions?|mln)/i.test(s)) return { scale: 6, currency: cur };
  if (/(?:unit[aà]['’]?\s+di\s+euro|(?:in|valori|importi|dati|amounts|espress[ioae]\w*|expressed)\s+(?:(?:in|espressi)\s+)*(?:unit[aà]['’]?\s+(?:di\s+)?)?(?:€|euros?|eur)\b(?!\s*[/\-]?\s*(?:000|['’]|m|k|migl|thous|mil))|^\(?\s*(?:€|euros?|eur|importi in euro)\s*\)?$|euro\s+units)/i.test(s)) return { scale: 0, currency: cur ?? 'EUR' };
  return undefined;
}

function interpret(raw: Raw, id: string, comma: boolean, yearEnd: string | undefined): Table | undefined {
  const rows = raw.rows; if (rows.length < 2) return undefined;
  // brackets, percent signs and currency symbols that stand in their own cell
  for (const r of rows) for (let i = 0; i < r.cells.length; i++) { const c = r.cells[i]!, t = c.text.trim(); const nx = r.cells[i + 1], pv = r.cells[i - 1];
    if (/^[)%\]]+\s*%?$/.test(t) && pv && /\d$/.test(pv.text) && !isHeaderish(pv.text)) { pv.text += t; pv.els = uniq([...pv.els, ...c.els]); r.cells.splice(i--, 1); } else if (/^(?:[(]\s*[€$]?|[€$£])$/.test(t) && nx && /^[\d(\-–]/.test(nx.text.trim())) { nx.text = t === '(' ? '(' + nx.text : nx.text; nx.els = uniq([...c.els, ...nx.els]); r.cells.splice(i--, 1); } }
  const P = new Map<GCell, ParsedNumber>(); const num = (c: GCell) => P.get(c); for (const r of rows) for (const c of r.cells) { if (isHeaderish(c.text)) continue; const p = parseNumber(c.text, comma); if (p) P.set(c, p); }
  // columns
  const n = raw.ncol; const real = new Array<number>(n).fill(0), words = new Array<number>(n).fill(0), dash = new Array<number>(n).fill(0), noteish = new Array<number>(n).fill(0), big = new Array<number>(n).fill(0), pct = new Array<number>(n).fill(0);
  for (const r of rows) for (const c of r.cells) { const p = num(c); if (NOTEVAL.test(c.text.trim())) noteish[c.c]!++; if (p) { if (p.dash) dash[c.c]!++; else { real[c.c]!++; if (p.percent) pct[c.c]!++; if (Math.abs(p.value) >= 100 || p.neg) big[c.c]!++; } } else if (/\p{L}{2}/u.test(c.text) && !isHeaderish(c.text)) words[c.c]!++; }
  let first = -1; const cand: number[] = []; for (let k = 0; k < n; k++) if (real[k]! + dash[k]! > 0 && real[k]! + dash[k]! >= Math.max(1, words[k]! * 0.5)) cand.push(k); if (!cand.length) return undefined;
  // header = rows before the first row that has a label and a real number
  let hdr = rows.findIndex(r => r.cells.some(c => { const p = num(c); return p && cand.includes(c.c) && (Math.abs(p.value) >= 0.0001 || p.dash) && !NOTEHDR.test(c.text); }) && (r.cells.some(c => !num(c) && /\p{L}{2}/u.test(c.text) && !isHeaderish(c.text) && c.c <= (cand.find(k => big[k]! > 0) ?? n)) || r.cells.filter(c => cand.includes(c.c) && num(c)).length >= Math.min(3, cand.length) && r.cells[0]!.c < cand[0]! + 1 && !num(r.cells[0]!)));
  if (hdr < 0) hdr = rows.findIndex(r => r.cells.some(c => num(c))); if (hdr < 0) return undefined;
  const H = (k: number): string => { const parts: string[] = []; for (const r of rows.slice(0, hdr)) for (const c of r.cells) if (c.c <= k && k < c.c + c.cs && (c.c > 0 || k === 0)) parts.push(c.text.trim()); return parts.join(' ').replace(/\s+/g, ' ').trim(); };
  const head = new Map<number, string>(); for (const k of cand) head.set(k, H(k)); // headers standing one empty column aside
  const claimed = new Set(cand); for (const k of cand) if (!head.get(k)) for (const d of [1, -1, 2, -2]) { const q = k + d; if (q > 0 && q < n && !claimed.has(q) && real[q]! + dash[q]! + words[q]! <= 1) { const h = H(q); if (h) { head.set(k, h); claimed.add(q); break; } } }
  if (raw.colX && raw.upper && cand.filter(k => head.get(k)).length < cand.length / 2) for (const l of raw.upper) for (const s of l.segs) { if (s.text.length > 60) continue; let best = -1, bd = 45; for (const k of cand) { const x = raw.colX[k]!; const d = Math.min(Math.abs(x - s.x2), s.x < x && s.x2 > x - 30 ? 0 : 1e9); if (d < bd) { bd = d; best = k; } } if (best >= 0) head.set(best, `${head.get(best) ?? ''} ${s.text}`.trim()); }
  const columns: Column[] = []; const colOf = new Map<number, number>(); const noteCols = new Set<number>(); let seenValue = false;
  for (let k = 0; k < n; k++) { const h = H(k); if (NOTEHDR.test(h.replace(/[^\p{L}.°() ]/gu, '').trim()) && noteish[k]! + real[k]! > 0 && !(big[k]! > real[k]! * 0.5)) noteCols.add(k); }
  for (const k of cand) { if (noteCols.has(k)) continue; if (!seenValue && cand.length > 1 && noteish[k]! >= 0.85 * (real[k]! + dash[k]!) && !head.get(k)?.match(/\d{4}/) && real[k]! < rows.length && cand.filter(q => q > k).some(q => big[q]! > 0)) { const vs = rows.flatMap(r => r.cells.filter(c => c.c === k && num(c) && !num(c)!.dash).map(c => Math.abs(num(c)!.value))); const brackets = rows.flatMap(r => r.cells.filter(c => c.c === k)).filter(c => /^\(/.test(c.text)).length; if (vs.length && vs.every(v => v <= 80) && (brackets === 0 || brackets === vs.length)) { noteCols.add(k); continue; } } seenValue = true; }
  for (let k = 0; k < n; k++) if (!cand.includes(k) && !noteCols.has(k) && words[k]! === 0 && noteish[k]! >= 2 && k > 0 && k < cand[cand.length - 1]!) noteCols.add(k);
  first = cand.find(k => !noteCols.has(k)) ?? -1; if (first < 0) return undefined;
  for (const k of [...noteCols, ...cand.filter(c => !noteCols.has(c))].sort((a, b) => a - b)) { const h = head.get(k) || H(k); colOf.set(k, columns.length); columns.push({ index: columns.length, header: h, role: noteCols.has(k) ? 'note' : pct[k]! > real[k]! * 0.5 || (PCT.test(h) && !/\d{4}.*\d{4}/.test(h) && real[k]! > 0 && big[k]! < real[k]! * 0.3) ? 'percent' : CHG.test(h) || RELP.test(h) ? 'other' : 'value' }); }
  const out: Row[] = []; const x0 = Math.min(...rows.flatMap(r => r.cells.filter(c => c.c < first).map(c => c.x)));
  for (const r of rows.slice(hdr)) {
    const lab: string[] = [], els: XEl[] = []; let note: string | undefined, bold = true, x = 0; const cells: (NumTok | undefined)[] = columns.map(() => undefined);
    for (const c of r.cells) { const p = num(c), ci = colOf.get(c.c); if (ci !== undefined && columns[ci]!.role === 'note') { if (NOTEVAL.test(c.text.trim()) || p) { note = note ? `${note} ${c.text.trim()}` : c.text.trim(); continue; } }
      if (p && ci !== undefined && columns[ci]!.role !== 'note' && !(c.c < first)) { cells[ci] = { text: c.text, ...p, els: c.els }; continue; }
      if (c.c < first || (ci === undefined && !p && c.c <= first) || (!p && c.c === first && !lab.length && c.cs > 1) || (!lab.length && !p)) { if (!lab.length) x = c.x; if (lab.length && NOTEVAL.test(c.text.trim()) && !p?.neg) { note = note ? `${note} ${c.text.trim()}` : c.text.trim(); continue; } lab.push(c.text); els.push(...c.els); if (!c.bold) bold = false; } }
    let label = lab.join(' ').replace(/\s+/g, ' ').trim(); if (!label && cells.every(c => !c)) continue; const hs = r.cells.filter(c => !num(c) && isHeaderish(c.text)).length; if (hs >= 2 && cells.every(c => !c)) continue;
    const nt = /^(.*\p{L}[^()]*?)\s*\((?:note?|nota|notes?)\s*([\dA-Z][\d.,\s\-ea-z]*)\)\s*$/iu.exec(label); if (nt && !note) { note = nt[2]!.trim(); label = nt[1]!.trim(); }
    out.push({ page: r.page, y: r.y, label, labelEls: uniq(els), indent: Math.max(0, Math.round((x - x0) / 6)), bold, note, cells });
  }
  // a label that wraps onto the next line, whose numbers stand on one of the two
  for (let i = out.length - 1; i > 0; i--) { const a = out[i - 1]!, b = out[i]!; const none = (r: Row) => r.cells.every(c => !c); if (a.label && b.label && none(a) && !none(b) && !a.note && /^[a-zà-ú(]/.test(b.label) && !/[:]$/.test(a.label) && a.bold === b.bold && !/^di\s+cui|^of\s+which|^-/.test(b.label)) { b.label = `${a.label} ${b.label}`; b.labelEls = [...a.labelEls, ...b.labelEls]; out.splice(i - 1, 1); } else if (a.label && b.label && !none(a) && none(b) && !b.note && /^[a-zà-ú]/.test(b.label) && /[a-zà-ú,'’(-]$/i.test(a.label) && a.bold === b.bold && !/^di\s+cui|^of\s+which|:$/.test(b.label)) { a.label = `${a.label} ${b.label}`; a.labelEls = [...a.labelEls, ...b.labelEls]; out.splice(i, 1); } }
  if (!out.some(r => r.cells.some(c => c))) return undefined;
  const headText = rows.slice(0, hdr).flatMap(r => r.cells.map(c => c.text)).join(' '); const T: Table = { id, page: raw.page, title: '', kind: 'other', scale: 0, columns, rows: out, seq: raw.seq };
  classify(T, raw, headText, yearEnd); return T;
}

export function headerPeriod(h: string, instant: boolean, yearEnd: string | undefined): Period | undefined {
  const ds = findDates(h).map(d => d.date); const ye = yearEnd ?? '2025-12-31'; let end: string | undefined;
  if (ds.length) end = ds[ds.length - 1]; else { const ys = findYears(h); if (ys.length) end = `${ys[0]}${ye.slice(4)}`; } if (!end) return undefined;
  if (instant) return { instant: end }; if (ds.length >= 2 && ds[0]! < end) return { start: ds[0], end }; return { start: yearStart(end), end };
}
export function yearStart(end: string): string { const d = new Date(end + 'T00:00:00Z'); const leapEnd = d.getUTCMonth() === 1 && d.getUTCDate() >= 28; d.setUTCDate(d.getUTCDate() + 1); d.setUTCFullYear(d.getUTCFullYear() - 1); if (leapEnd) d.setUTCMonth(2, 1); return d.toISOString().slice(0, 10); }
export function dayBefore(d: string): string { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() - 1); return t.toISOString().slice(0, 10); }

function classify(T: Table, raw: Raw, headText: string, yearEnd: string | undefined) {
  const above = raw.above; const topRows = T.rows.slice(0, 3).filter(r => r.cells.every(c => !c)).map(r => r.label).join(' | '); const near = [...above.slice(-6), headText, topRows].join(' | ');
  const vals = T.columns.filter(c => c.role === 'value'); const eqh = vals.filter(c => EQHDR.test(c.header)).length; const labels = T.rows.map(r => r.label); const score = new Map<StatementKind, number>(); const add = (k: StatementKind, v: number) => score.set(k, (score.get(k) ?? 0) + v);
  for (const l of labels) for (const [k, re] of CONTENT) if (re.test(l)) add(k, 1); const bs = labels.filter(l => /^(?:saldo|saldi|balance|patrimonio netto|equity)\b.*(?:\d{4}|inizio|fine|beginning|end)/i.test(l)).length; if (eqh >= 3) add('equity', 4 + eqh + bs * 2); const hits: StatementKind[] = []; let title = '';
  for (let i = above.length - 1; i >= 0 && i >= above.length - 8; i--) for (const [k, re] of KINDS) if (above[i]!.length < 140 && re.test(above[i]!) && !/^\W*\d[\d.]*\s+.*\d$/.test(above[i]!)) { if (!hits.includes(k)) hits.push(k); add(k, i >= above.length - 3 ? 5 : 3); if (!title) title = above[i]!; break; }
  for (const t of [headText, topRows, labels[0] ?? '']) for (const [k, re] of KINDS) if (t.length < 400 && re.test(t)) { add(k, 5); if (!title) title = t.slice(0, 200); break; }
  let best: StatementKind = 'other', bv = 0; for (const [k, v] of score) if (v > bv) { best = k; bv = v; } if (best === 'equity' && eqh < 2) { best = 'other'; for (const [k, v] of score) if (k !== 'equity' && v > (score.get(best) ?? 0)) best = k; bv = score.get(best) ?? 0; }
  const nNum = T.rows.filter(r => r.cells.some((c, i) => c && T.columns[i]!.role === 'value')).length; if (bv >= 5 && nNum >= 5) T.kind = best; T.title = title || above.slice(-2).join(' — ').slice(0, 200);
  const t = `${near} ${title}`; T.consolidated = CONS.test(t) && !(SEP.test(title) && !CONS.test(title)) ? true : SEP.test(t) ? false : undefined;
  const cand = [headText, topRows, ...[...above].reverse().slice(0, 12), ...labels.slice(0, 3), ...vals.map(c => c.header)]; for (const c of cand) { if (c.length > 300) continue; const s = scaleOf(c); if (s) { T.scale = s.scale; T.currency = s.currency; T.scaleFrom = 'near'; break; } }
  const inst = T.kind === 'position'; if (T.kind !== 'equity') for (const c of T.columns) if (c.role === 'value' || c.role === 'other') { const p = headerPeriod(c.header, inst, yearEnd); if (p) c.period = p; }
}

// ---------------------------------------------------------------- the whole report
export interface LayoutOptions { /** treat HTML tables as positioned text too (tests) */ lang?: string }
export function buildLayout(docs: XDoc[], opts: LayoutOptions = {}): Layout {
  const R = read(docs); const turned: Run[] = []; const ls = lines(R.runs, turned); const all = R.flat;
  // number format and language by majority
  let co = 0, dt = 0, it = 0, en = 0; for (const r of all) { const t = r.text; if (/\d/.test(t)) { if (/(?<![\d.,])\d{1,3}(?:\.\d{3}){2,}(?![\d.])|(?<![\d.,])[1-9]\d{0,2}\.\d{3}(?![\d.,])|\d,\d{1,2}(?!\d)/.test(t)) co++; if (/(?<![\d.,])\d{1,3}(?:,\d{3}){2,}(?![\d,])|(?<![\d.,])[1-9]\d{0,2},\d{3}(?![\d.,])|(?<![\d.])\d+\.\d(?![\d.])/.test(t)) dt++; } if (/\b(?:di|della|del|che|per|sono|nel|alla)\b/i.test(t)) it++; if (/\b(?:the|of|and|for|with|to)\b/i.test(t)) en++; }
  const comma = co >= dt, lang = opts.lang ?? (it >= en ? 'it' : 'en');
  // reporting date: the most frequent year-end, latest first
  const dc = new Map<string, number>(); for (const r of all) if (r.text.length < 400 && /20\d\d|[./]\d\d$/.test(r.text)) for (const d of findDates(r.text)) dc.set(d.date, (dc.get(d.date) ?? 0) + 1);
  const eom = [...dc].filter(([d]) => new Date(Date.parse(d) + 864e5).getUTCDate() === 1).sort((a, b) => b[1] - a[1]); let yearEnd = eom[0]?.[0]; if (yearEnd) for (const [d, c] of eom) if (d > yearEnd && d.slice(5) === yearEnd.slice(5) && c > eom[0]![1] * 0.4) yearEnd = d;
  const raws: Raw[] = R.grids.map(fromGrid); const { raws: pr, used } = fromLines(R.positioned ? ls : [], comma, turned); raws.push(...pr);
  // text around each table
  const byPage = new Map<number, Line[]>(); for (const l of ls) { const a = byPage.get(l.page); if (a) a.push(l); else byPage.set(l.page, [l]); } const textTables = new Map<number, Raw[]>(); for (const r of raws) { const a = textTables.get(r.page); if (a) a.push(r); else textTables.set(r.page, [r]); }
  const tables: Table[] = []; const spare: Raw[] = []; let k = 0;
  for (const raw of raws.sort((a, b) => a.page - b.page || a.y - b.y || a.seq - b.seq)) {
    const L = byPage.get(raw.page) ?? []; const ab = L.filter(l => (R.positioned ? l.y < raw.y + 2 : l.seq < raw.seq) && !raw.rows.some(r => r.seq === l.seq)).map(l => l.text.trim());
    const up = (textTables.get(raw.page) ?? []).filter(r => r !== raw && r.rows.length <= 3 && r.seq < raw.seq).flatMap(r => r.rows.map(q => q.cells.map(c => c.text).join(' '))); raw.above = [...up, ...ab]; raw.upper = L.filter(l => l.y < raw.y + 2 && l.y > raw.y - 90 && l.segs.length > 1).slice(-6);
    const t = interpret(raw, `t${++k}`, comma, yearEnd); if (t) { if (!raw.above.length || t.scaleFrom === undefined) for (const l of L) { const s = l.text.length < 200 ? scaleOf(l.text) : undefined; if (s) { t.scale = s.scale; t.currency = s.currency; t.scaleFrom = 'near'; break; } } tables.push(t); } else spare.push(raw);
  }
  continueStatements(tables, R.pages.length);
  // usual scale of the report for tables that do not state one
  const sc = new Map<number, number>(); for (const t of tables) if (t.scaleFrom === 'near') sc.set(t.scale, (sc.get(t.scale) ?? 0) + (t.kind === 'other' ? 1 : 5)); let usual = [...sc].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!sc.size) for (const r of all) { const s = r.text.length < 400 ? scaleOf(r.text) : undefined; if (s) { usual = s.scale; break; } }
  for (const t of tables) { if (t.scaleFrom !== 'near') { t.scale = usual ?? 0; t.scaleFrom = usual === undefined ? 'none' : 'report'; if (t.scale) { let max = 0; for (const r of t.rows) for (const c of r.cells) if (c && Math.abs(c.value) > max) max = Math.abs(c.value); if (max >= 6e7) t.scale = 0; } } t.currency ??= 'EUR'; }
  // blocks
  const blocks: Block[] = []; const sizes = new Map<number, number>(); for (const l of ls) { const s = Math.round(l.fs * 2) / 2; sizes.set(s, (sizes.get(s) ?? 0) + l.text.length); } const base = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 12;
  const mk = (page: number, y: number, text: string, els: XEl[], fs: number, bold: boolean, seq: number): Block => { const up = text.length > 3 && text === text.toUpperCase() && /\p{L}{3}/u.test(text); const short = text.length < 140 && /\p{L}{2}/u.test(text) && !/[;,]$/.test(text); let h: Block['heading'] = 0; if (short) { if (fs >= base * 1.35) h = 1; else if (fs >= base * 1.12 || (bold && up)) h = 2; else if (bold || up) h = 3; } return { page, y, text, el: els[0]!, els, heading: h, numbers: [], size: fs, bold, seq }; };
  let prev: { l: Line; b: Block } | undefined; for (const l of ls) { if (used.has(l)) { prev = undefined; continue; } const els = uniq(l.segs.flatMap(s => s.parts.map(p => p.el))); const text = l.segs.map(s => s.text).join(' ').replace(/\s+/g, ' ').trim(); if (!text) continue; const b = mk(l.page, l.y, text, els, l.fs, l.bold, l.seq);
    if (prev && prev.l.page === l.page && !b.heading && !prev.b.heading && l.y > prev.l.y && l.y - prev.l.y < 1.7 * l.fs && Math.abs(prev.l.fs - l.fs) < 0.5 && R.positioned && prev.l.segs[prev.l.segs.length - 1]!.x2 > 300 && prev.b.text.length < 6000) { prev.b.text += (/-$/.test(prev.b.text) ? '' : ' ') + text; prev.b.els!.push(...els); prev.l = l; continue; } blocks.push(b); prev = { l, b }; }
  for (const raw of spare) for (const r of raw.rows) { const text = r.cells.map(c => c.text).join(' ').trim(); if (text) blocks.push(mk(r.page, r.y, text, r.cells.flatMap(c => c.els), base, r.cells.every(c => c.bold), r.seq)); }
  for (const b of blocks) for (const m of b.text.matchAll(/(?<![\w.,/-])\(?-?\d[\d.,]*\)?(?![\w/])/g)) { if (b.numbers.length > 40) break; const p = parseNumber(m[0].replace(/[.,]$/, ''), comma); if (p && !p.dash && !(p.value > 1989 && p.value < 2101 && !/[.,]/.test(m[0]))) b.numbers.push({ text: m[0], ...p, els: [b.el] }); }
  blocks.sort((a, b) => a.page - b.page || (R.positioned ? a.y - b.y : 0) || a.seq! - b.seq!);
  for (const l of ls) { const p = R.pages[l.page - 1]; if (p) p.text += l.text + '\n'; } for (const g of R.grids) { const p = R.pages[g.page - 1]; if (p) p.text += g.rows.map(r => r.map(c => c.runs.map(x => x.text).join(' ')).join('  ')).join('\n') + '\n'; }
  return { mode: R.positioned ? 'positioned' : 'html', lang, pages: R.pages, tables, blocks, yearEnd, decimalComma: comma, pageOf(el) { for (let e: XEl | null = el; e; e = e.parent) { const n = R.pageEl.get(e); if (n) return n; } return R.pages.length === 1 ? 1 : 0; } };
}
/** A statement split over pages: the second part has no title of its own. */
function continueStatements(ts: Table[], _pages: number) {
  for (let i = 1; i < ts.length; i++) { const a = ts[i - 1]!, b = ts[i]!; if (b.page - a.page > 1 || a.kind === 'other') continue; if (b.consolidated === undefined) b.consolidated = a.consolidated; if (b.scaleFrom !== 'near' && a.scaleFrom === 'near') { b.scale = a.scale; b.currency = a.currency; b.scaleFrom = 'near'; } }
}
/** For inspection while developing. */
export function _debugRaw(docs: XDoc[]) { const R = read(docs); return { lines: lines(R.runs), raws: R.grids.map(fromGrid) }; }
