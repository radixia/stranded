/** Small, fast, strict-enough XML parser. Namespaces resolved; every element keeps its source offset. No dependencies, runs in browser and Node. */
export interface XAttr { name: string; prefix: string; local: string; ns: string; value: string }
export interface XError { message: string; pos: number }
export type XNode = XEl | string;
type NsMap = Record<string, string>;
const XML_NS = 'http://www.w3.org/XML/1998/namespace';

export class XEl {
  prefix: string; local: string; ns: string; attrs: XAttr[]; children: XNode[] = []; parent: XEl | null; pos: number; end = 0; nsmap: NsMap; doc: XDoc;
  constructor(doc: XDoc, prefix: string, local: string, ns: string, attrs: XAttr[], parent: XEl | null, pos: number, nsmap: NsMap) {
    this.doc = doc; this.prefix = prefix; this.local = local; this.ns = ns; this.attrs = attrs; this.parent = parent; this.pos = pos; this.nsmap = nsmap;
  }
  get name(): string { return this.prefix ? `${this.prefix}:${this.local}` : this.local; }
  /** attr('id') = no-namespace attribute; attr('href', XLINK) = namespaced. */
  attr(local: string, ns = ''): string | undefined { for (const a of this.attrs) if (a.local === local && a.ns === ns) return a.value; return undefined; }
  *elements(): Generator<XEl> { for (const c of this.children) if (typeof c !== 'string') yield c; }
  child(local: string, ns?: string): XEl | undefined { for (const c of this.elements()) if (c.local === local && (ns === undefined || c.ns === ns)) return c; return undefined; }
  /** Self and descendants in document order (iterative: filed reports nest deeply). */
  *walk(): Generator<XEl> {
    const st: XEl[] = [this];
    while (st.length) { const e = st.pop()!; yield e; for (let i = e.children.length - 1; i >= 0; i--) { const c = e.children[i]!; if (typeof c !== 'string') st.push(c); } }
  }
  *find(local: string, ns?: string): Generator<XEl> { for (const e of this.walk()) if (e.local === local && (ns === undefined || e.ns === ns)) yield e; }
  text(): string {
    let s = ''; const st: XNode[] = [this];
    while (st.length) { const n = st.pop()!; if (typeof n === 'string') s += n; else for (let i = n.children.length - 1; i >= 0; i--) st.push(n.children[i]!); }
    return s;
  }
  hasAncestor(pred: (e: XEl) => boolean): boolean { for (let p = this.parent; p; p = p.parent) if (pred(p)) return true; return false; }
  /** Inherited xml:lang. */
  lang(): string | undefined { for (let e: XEl | null = this; e; e = e.parent) { const l = e.attr('lang', XML_NS); if (l !== undefined) return l; } return undefined; }
  /** Resolve "p:local" to [ns, local]; undefined if the prefix is unbound. */
  qname(q: string, useDefault = true): [string, string] | undefined {
    const t = q.trim(), i = t.indexOf(':');
    if (i < 0) return [useDefault ? this.nsmap[''] ?? '' : '', t];
    const ns = this.nsmap[t.slice(0, i)]; return ns === undefined ? undefined : [ns, t.slice(i + 1)];
  }
  /** Short source excerpt for evidence. */
  source(max = 160): string { return this.doc.source.slice(this.pos, Math.min(this.end || this.pos + max, this.pos + max)); }
  line(): number { return this.doc.lineAt(this.pos); }
}

export class XDoc {
  root!: XEl; uri: string; source: string; encoding: string; doctype?: string; pis: { target: string; body: string }[] = []; errors: XError[] = [];
  private nl?: number[];
  constructor(uri: string, source: string, encoding: string) { this.uri = uri; this.source = source; this.encoding = encoding; }
  lineAt(pos: number): number {
    if (!this.nl) { this.nl = []; for (let i = this.source.indexOf('\n'); i >= 0; i = this.source.indexOf('\n', i + 1)) this.nl.push(i); }
    let lo = 0, hi = this.nl.length; while (lo < hi) { const m = (lo + hi) >> 1; if (this.nl[m]! < pos) lo = m + 1; else hi = m; } return lo + 1;
  }
}

export function decodeBytes(b: Uint8Array): { text: string; encoding: string } {
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder('utf-8').decode(b.subarray(3)), encoding: 'utf-8-bom' };
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(b.subarray(2)), encoding: 'utf-16le' };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder('utf-16be').decode(b.subarray(2)), encoding: 'utf-16be' };
  const head = String.fromCharCode(...b.subarray(0, 200)); const enc = /^\s*<\?xml[^>]*encoding\s*=\s*["']([\w.-]+)/.exec(head)?.[1]?.toLowerCase() ?? 'utf-8';
  try { return { text: new TextDecoder(enc).decode(b), encoding: enc }; } catch { return { text: new TextDecoder('utf-8').decode(b), encoding: enc }; }
}

const PRE: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const NAME = /[\w\-.:\u00B7-\uFFFD]/;
export function parseXml(input: Uint8Array | string, uri = ''): XDoc {
  const { text: raw, encoding } = typeof input === 'string' ? { text: input, encoding: 'utf-16' } : decodeBytes(input);
  const doc = new XDoc(uri, raw, encoding); const s = raw, n = s.length;
  const err = (message: string, pos: number) => { if (doc.errors.length < 50) doc.errors.push({ message, pos }); };
  const unescape = (t: string, pos: number): string => {
    if (t.indexOf('&') < 0) return t;
    return t.replace(/&([^;&\s]{0,40});?/g, (m, e: string) => {
      if (!m.endsWith(';')) { err(`Unescaped "&"`, pos); return m; }
      if (e[0] === '#') { const c = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10); if (Number.isNaN(c) || c > 0x10ffff) { err(`Bad character reference ${m}`, pos); return ''; } return String.fromCodePoint(c); }
      const r = PRE[e]; if (r === undefined) { err(`Undefined entity ${m}`, pos); return m; } return r;
    });
  };
  let cur: XEl | null = null, i = 0; const base: NsMap = { xml: XML_NS, xmlns: 'http://www.w3.org/2000/xmlns/' };
  const nm = (from: number): number => { let k = from; while (k < n) { const c = s.charCodeAt(k); if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) || (c >= 48 && c <= 58) || c === 45 || c === 95 || c === 46 || (c > 127 && NAME.test(s[k]!))) k++; else break; } return k; };
  const ws = (from: number): number => { let k = from; while (k < n) { const c = s.charCodeAt(k); if (c === 32 || c === 10 || c === 13 || c === 9) k++; else break; } return k; };
  while (i < n) {
    const lt = s.indexOf('<', i); const stop = lt < 0 ? n : lt;
    if (stop > i) { const t = s.slice(i, stop); if (cur) cur.children.push(unescape(t.indexOf('\r') < 0 ? t : t.replace(/\r\n?/g, '\n'), i)); else if (t.trim() && t.trim() !== '\ufeff') err('Text outside the root element', i); }
    if (lt < 0) break; i = lt; const c = s.charCodeAt(i + 1);
    if (c === 47) { // </
      const e = nm(i + 2), q = s.slice(i + 2, e), g = ws(e);
      if (s[g] !== '>') err('Malformed end tag', i);
      if (!cur) { err(`Unexpected </${q}>`, i); } else { if (cur.name !== q) { err(`</${q}> closes <${cur.name}>`, i); let p: XEl | null = cur; while (p && p.name !== q) p = p.parent; if (p) cur = p; } cur.end = g + 1; cur = cur.parent; }
      i = s.indexOf('>', g); i = i < 0 ? n : i + 1; continue;
    }
    if (c === 33) { // <!
      if (s.startsWith('<!--', i)) { const e = s.indexOf('-->', i + 4); if (e < 0) { err('Unclosed comment', i); break; } i = e + 3; continue; }
      if (s.startsWith('<![CDATA[', i)) { const e = s.indexOf(']]>', i + 9); if (e < 0) { err('Unclosed CDATA', i); break; } cur?.children.push(s.slice(i + 9, e)); i = e + 3; continue; }
      let d = 0, k = i; for (; k < n; k++) { if (s[k] === '[') d++; else if (s[k] === ']') d--; else if (s[k] === '>' && d === 0) break; } doc.doctype = s.slice(i, k + 1); i = k + 1; continue;
    }
    if (c === 63) { const e = s.indexOf('?>', i + 2); if (e < 0) { err('Unclosed processing instruction', i); break; } const b = s.slice(i + 2, e), m = nm(0 + i + 2) - i - 2; if (b.slice(0, m) !== 'xml') doc.pis.push({ target: b.slice(0, m), body: b.slice(m).trim() }); i = e + 2; continue; }
    const start = i; let k = nm(i + 1); if (k === i + 1) { err('"<" is not a tag', i); cur?.children.push('<'); i++; continue; }
    const q = s.slice(i + 1, k); const rawA: [string, string][] = []; let nsmap: NsMap | null = null; let selfClose = false;
    for (;;) {
      const w = ws(k); if (w >= n) { err('Unclosed tag', start); k = n; break; }
      const ch = s.charCodeAt(w);
      if (ch === 62) { k = w + 1; break; }
      if (ch === 47 && s.charCodeAt(w + 1) === 62) { selfClose = true; k = w + 2; break; }
      const e = nm(w); if (e === w) { err(`Malformed tag <${q}>`, start); const g = s.indexOf('>', w); k = g < 0 ? n : g + 1; break; }
      if (w === k) err('Missing space between attributes', w);
      const an = s.slice(w, e); let v = ws(e); if (s[v] !== '=') { err(`Attribute ${an} has no value`, w); rawA.push([an, '']); k = e; continue; }
      v = ws(v + 1); const quo = s[v]; if (quo !== '"' && quo !== "'") { err(`Attribute ${an} is not quoted`, w); k = nm(v) || v + 1; if (k === v) k++; continue; }
      const z = s.indexOf(quo, v + 1); if (z < 0) { err('Unclosed attribute value', w); k = n; break; }
      let val = s.slice(v + 1, z); if (val.length < 4096 || !val.startsWith('data:')) { if (val.indexOf('<') >= 0) err(`"<" in attribute ${an}`, w); val = unescape(val, w); }
      if (an === 'xmlns' || an.startsWith('xmlns:')) { nsmap ??= Object.assign(Object.create(null), cur ? cur.nsmap : base) as NsMap; nsmap[an === 'xmlns' ? '' : an.slice(6)] = val; }
      else { for (const a of rawA) if (a[0] === an) err(`Duplicate attribute ${an}`, w); rawA.push([an, val]); }
      k = z + 1;
    }
    const map = nsmap ?? (cur ? cur.nsmap : base); const sp = (qn: string, def: boolean): [string, string, string] => { const x = qn.indexOf(':'); if (x < 0) return ['', qn, def ? map[''] ?? '' : '']; const p = qn.slice(0, x), ns = map[p]; if (ns === undefined) err(`Unbound prefix "${p}"`, start); return [p, qn.slice(x + 1), ns ?? '']; };
    const [p, l, ns] = sp(q, true); const attrs: XAttr[] = rawA.map(([name, value]) => { const [ap, al, an] = sp(name, false); return { name, prefix: ap, local: al, ns: an, value }; });
    const el: XEl = new XEl(doc, p, l, ns, attrs, cur, start, map);
    if (cur) cur.children.push(el); else if (!doc.root) doc.root = el; else err('More than one root element', start);
    if (selfClose) el.end = k; else cur = el; i = k;
  }
  if (cur) err(`<${cur.name}> is never closed`, cur.pos);
  if (!doc.root) { err('No root element', 0); doc.root = new XEl(doc, '', '', '', [], null, 0, base); }
  return doc;
}
