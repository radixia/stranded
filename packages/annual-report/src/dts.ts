/** Discovers and models a taxonomy set: concepts, roles, and every linkbase relationship, with sources. */
import { parseXml, type XDoc, type XEl } from './xml.ts';
import { AR, K, NS } from './ns.ts';

export type BaseKind = 'monetary' | 'perShare' | 'shares' | 'percent' | 'pure' | 'decimal' | 'integer' | 'string' | 'textBlock' | 'date' | 'boolean' | 'domain' | 'enum' | 'other';
export interface Concept { key: string; ns: string; local: string; id: string; type: string; kind: BaseKind; numeric: boolean; periodType: 'instant' | 'duration' | ''; balance: 'debit' | 'credit' | ''; abstract: boolean; nillable: boolean; sg: 'item' | 'tuple' | 'hypercube' | 'dimension' | ''; typedDomainRef?: string; doc: string; el?: XEl }
export interface Resource { kind: 'label' | 'reference' | 'other'; role: string; lang: string; text: string; id?: string; el?: XEl }
export interface Arc { arcrole: string; elr: string; from: string; to: string; res?: Resource; order: number; weight: number; preferredLabel?: string; use: string; priority: number; attrs: Record<string, string>; linkEl: string; doc: string; pos: number }
export interface Role { uri: string; id: string; definition: string; usedOn: string[]; doc: string; pos: number }
/** Resolves an absolute URI to bytes (package files first, then the bundled base taxonomies). */
export interface Store { get(uri: string): Uint8Array | string | undefined }
export interface TypeInfo { base: string; el?: XEl }

export function resolveUri(base: string, href: string): string {
  if (/^[a-z][a-z0-9+.-]*:/i.test(href)) return norm(href);
  try { return norm(new URL(href, base).href); } catch { return href; }
}
export const norm = (u: string) => { const h = u.indexOf('#'); return (h >= 0 ? u.slice(0, h) : u).replace(/^http:\/\/(www\.xbrl\.org|www\.w3\.org|xbrl\.org)\//, 'http://$1/').replace(/^https:\/\/(www\.xbrl\.org)\//, 'http://$1/').replace(/^http:\/\/(www\.esma\.europa\.eu|xbrl\.ifrs\.org)\//, 'https://$1/') + (h >= 0 ? u.slice(h) : ''); };

export class Dts {
  store: Store; docs = new Map<string, XDoc>(); missing = new Map<string, string>(); concepts = new Map<string, Concept>(); byHref = new Map<string, string>(); types = new Map<string, TypeInfo>();
  roles = new Map<string, Role[]>(); arcroles = new Map<string, Role[]>(); arcs: Arc[] = []; imports: { from: string; to: string; ns?: string; kind: 'import' | 'include' | 'linkbaseRef' | 'schemaRef' | 'loc' | 'roleRef' | 'arcroleRef'; role?: string }[] = [];
  problems: { code: string; message: string; doc: string; pos: number }[] = []; private byAr = new Map<string, Arc[]>(); private indexed = 0; private out = new Map<string, Map<string, Arc[]>>(); private inn = new Map<string, Map<string, Arc[]>>();
  /** URIs whose definitions came precompiled with the base taxonomy; never re-parsed. */
  baseDocs = new Set<string>();
  constructor(store: Store) { this.store = store; }

  load(uri: string): void {
    uri = norm(uri.split('#')[0]!); if (this.docs.has(uri) || this.baseDocs.has(uri) || this.missing.has(uri)) return;
    const b = this.store.get(uri); if (b === undefined) { this.missing.set(uri, 'not found'); return; }
    const doc = parseXml(b, uri); this.docs.set(uri, doc);
    for (const e of doc.errors) this.problems.push({ code: 'xml', message: e.message, doc: uri, pos: e.pos });
    if (doc.root.local === 'schema' && doc.root.ns === NS.xsd) this.schema(doc); else if (doc.root.local === 'linkbase') this.linkbase(doc.root, uri);
    else for (const lb of doc.root.find('linkbase', NS.link)) this.linkbase(lb, uri);
  }
  private ref(from: string, href: string, kind: (typeof this.imports)[number]['kind'], extra: { ns?: string; role?: string } = {}) { const to = resolveUri(from, href).split('#')[0]!; this.imports.push({ from, to, kind, ...extra }); if (to !== from) this.load(to); }

  private schema(doc: XDoc) {
    const uri = doc.uri, root = doc.root, tns = root.attr('targetNamespace') ?? '';
    for (const e of root.elements()) {
      if ((e.local === 'import' || e.local === 'include') && e.attr('schemaLocation')) this.ref(uri, e.attr('schemaLocation')!, e.local, { ns: e.attr('namespace') });
      if (e.local === 'complexType' || e.local === 'simpleType') { const r = [...e.walk()].find(x => x.local === 'restriction' || x.local === 'extension'); const q = r?.attr('base'); const b = q ? r!.qname(q) : undefined; this.types.set(K(tns, e.attr('name') ?? ''), { base: b ? K(b[0], b[1]) : '', el: e }); }
    }
    for (const e of root.elements()) {
      if (e.local !== 'element' || !e.attr('name')) continue; const local = e.attr('name')!, id = e.attr('id') ?? '';
      const sgq = e.attr('substitutionGroup') ? e.qname(e.attr('substitutionGroup')!) : undefined; const sgk = sgq ? K(sgq[0], sgq[1]) : '';
      const sg = sgk === K(NS.xbrli, 'item') ? 'item' : sgk === K(NS.xbrli, 'tuple') ? 'tuple' : sgk === K(NS.xbrldt, 'hypercubeItem') ? 'hypercube' : sgk === K(NS.xbrldt, 'dimensionItem') ? 'dimension' : this.concepts.get(sgk)?.sg ?? '';
      let type = ''; const t = e.attr('type'); if (t) { const q = e.qname(t); if (q) type = K(q[0], q[1]); } else { const r = [...e.walk()].find(x => x.local === 'restriction'); const q = r?.attr('base') ? r.qname(r.attr('base')!) : undefined; if (q) type = K(q[0], q[1]); }
      const kind = this.kindOf(type); const key = K(tns, local);
      this.concepts.set(key, { key, ns: tns, local, id, type, kind, numeric: NUMERIC.has(kind), periodType: (e.attr('periodType', NS.xbrli) ?? '') as Concept['periodType'], balance: (e.attr('balance', NS.xbrli) ?? '') as Concept['balance'], abstract: e.attr('abstract') === 'true', nillable: e.attr('nillable') === 'true', sg, typedDomainRef: e.attr('typedDomainRef', NS.xbrldt), doc: uri, el: e });
      if (id) this.byHref.set(uri + '#' + id, key);
    }
    for (const ai of root.find('appinfo', NS.xsd)) for (const e of ai.elements()) {
      if (e.local === 'linkbaseRef') this.ref(uri, e.attr('href', NS.xlink) ?? '', 'linkbaseRef', { role: e.attr('role', NS.xlink) });
      else if (e.local === 'roleType' || e.local === 'arcroleType') { const m = e.local === 'roleType' ? this.roles : this.arcroles, u = e.attr(e.local === 'roleType' ? 'roleURI' : 'arcroleURI') ?? ''; const r: Role = { uri: u, id: e.attr('id') ?? '', definition: e.child('definition')?.text().trim() ?? '', usedOn: [...e.elements()].filter(x => x.local === 'usedOn').map(x => x.text().trim()), doc: uri, pos: e.pos }; m.get(u)?.push(r) ?? m.set(u, [r]); }
      else if (e.local === 'linkbase') this.linkbase(e, uri);
    }
  }
  kindOf(type: string): BaseKind {
    for (let t = type, n = 0; t && n < 12; n++) {
      const l = t.slice(t.lastIndexOf('#') + 1); const x = KINDS[l]; if (x) return x;
      if (t.startsWith(NS.xsd)) return XS[l] ?? 'other'; t = this.types.get(t)?.base ?? '';
    } return 'other';
  }
  private linkbase(lb: XEl, uri: string) {
    for (const e of lb.elements()) {
      if (e.local === 'roleRef' || e.local === 'arcroleRef') { this.ref(uri, e.attr('href', NS.xlink) ?? '', e.local); continue; }
      if (e.attr('type', NS.xlink) !== 'extended') continue; const elr = e.attr('role', NS.xlink) ?? '';
      const locs = new Map<string, string[]>(), res = new Map<string, Resource[]>(); const add = <T>(m: Map<string, T[]>, k: string, v: T) => { const a = m.get(k); if (a) a.push(v); else m.set(k, [v]); };
      for (const x of e.elements()) { const ty = x.attr('type', NS.xlink), lab = x.attr('label', NS.xlink) ?? '';
        if (ty === 'locator') { const h = x.attr('href', NS.xlink) ?? ''; const full = resolveUri(uri, h); this.ref(uri, h, 'loc'); add(locs, lab, full); }
        else if (ty === 'resource') add(res, lab, { kind: x.local === 'label' ? 'label' : x.local === 'reference' ? 'reference' : 'other', role: x.attr('role', NS.xlink) ?? '', lang: x.lang() ?? '', text: x.local === 'reference' ? [...x.elements()].map(p => `${p.local}=${p.text().trim()}`).join(';') : x.text(), id: x.attr('id'), el: x }); }
      for (const a of e.elements()) { if (a.attr('type', NS.xlink) !== 'arc') continue; const f = locs.get(a.attr('from', NS.xlink) ?? '') ?? [], tl = a.attr('to', NS.xlink) ?? '';
        const attrs: Record<string, string> = {}; for (const t of a.attrs) if (t.ns !== NS.xlink) attrs[t.local] = t.value;
        const mk = (from: string, to: string, r?: Resource) => this.arcs.push({ arcrole: a.attr('arcrole', NS.xlink) ?? '', elr, from: this.key(from), to: r ? '' : this.key(to), res: r, order: +(a.attr('order') ?? 1), weight: +(a.attr('weight') ?? 1), preferredLabel: a.attr('preferredLabel'), use: a.attr('use') ?? 'optional', priority: +(a.attr('priority') ?? 0), attrs, linkEl: e.local, doc: uri, pos: a.pos });
        for (const from of f) { for (const to of locs.get(tl) ?? []) mk(from, to); for (const r of res.get(tl) ?? []) mk(from, '', r); } }
    }
  }
  /** Locator href → concept key, or the raw href when it is not a concept (roles, assertions, broken locators). */
  key(href: string): string { const k = this.byHref.get(href); if (k || !href.includes('%')) return k ?? href; const h = href.indexOf('#') + 1; if (!h) return href; // Accented ids arrive percent-encoded.
    try { return this.byHref.get(href.slice(0, h) + decodeURIComponent(href.slice(h))) ?? href; } catch { return href; } }
  private index() {
    if (this.indexed === this.arcs.length) return; // Schemas that import each other: a locator may have been read before its target was defined.
    for (const x of this.arcs) { x.from = this.key(x.from); if (x.to) x.to = this.key(x.to); } this.byAr.clear(); this.out.clear(); this.inn.clear();
    const eq = new Map<string, Arc>(), id = (a: Arc) => [a.arcrole, a.elr, a.from, a.to, a.order, a.weight, a.preferredLabel ?? '', a.linkEl].join('|');
    const live: Arc[] = []; for (const a of this.arcs) { if (a.res) { live.push(a); continue; } const k = id(a), p = eq.get(k); if (!p) { eq.set(k, a); } else if (a.priority > p.priority || (a.priority === p.priority && a.use === 'prohibited')) eq.set(k, a); }
    for (const a of eq.values()) if (a.use !== 'prohibited') live.push(a);
    for (const a of live) { let l = this.byAr.get(a.arcrole); if (!l) this.byAr.set(a.arcrole, l = []); l.push(a);
      for (const [m, k] of [[this.out, a.from], [this.inn, a.to]] as const) { let x = m.get(a.arcrole); if (!x) m.set(a.arcrole, x = new Map()); const y = x.get(k); if (y) y.push(a); else x.set(k, [a]); } }
    for (const m of this.out.values()) for (const l of m.values()) l.sort((a, b) => a.order - b.order); this.indexed = this.arcs.length;
  }
  rels(arcrole: string, elr?: string): Arc[] { this.index(); const l = this.byAr.get(arcrole) ?? []; return elr === undefined ? l : l.filter(a => a.elr === elr); }
  from(arcrole: string, key: string, elr?: string): Arc[] { this.index(); const l = this.out.get(arcrole)?.get(key) ?? []; return elr === undefined ? l : l.filter(a => a.elr === elr); }
  to(arcrole: string, key: string, elr?: string): Arc[] { this.index(); const l = this.inn.get(arcrole)?.get(key) ?? []; return elr === undefined ? l : l.filter(a => a.elr === elr); }
  elrs(arcrole: string): string[] { return [...new Set(this.rels(arcrole).map(a => a.elr))]; }
  labels(key: string): Resource[] { return [...this.from(AR.conceptLabel, key), ...this.from(AR.elementLabel, key)].filter(a => a.use !== 'prohibited').map(a => a.res!).filter(Boolean); }
  /** Depth-first tree of one role: [key, depth, arc]. */
  tree(arcrole: string, elr: string): { key: string; depth: number; arc?: Arc }[] {
    const rs = this.rels(arcrole, elr), kids = new Set(rs.map(a => a.to)), roots = [...new Set(rs.map(a => a.from))].filter(k => !kids.has(k)); const out: { key: string; depth: number; arc?: Arc }[] = [];
    const go = (key: string, depth: number, arc: Arc | undefined, path: Set<string>) => { out.push({ key, depth, arc }); if (path.has(key)) return; const p = new Set(path).add(key); for (const a of this.from(arcrole, key, elr)) go(a.to, depth + 1, a, p); };
    for (const r of roots) go(r, 0, undefined, new Set()); return out;
  }
}
const NUMERIC = new Set<BaseKind>(['monetary', 'perShare', 'shares', 'percent', 'pure', 'decimal', 'integer']);
const KINDS: Record<string, BaseKind> = { monetaryItemType: 'monetary', perShareItemType: 'perShare', sharesItemType: 'shares', percentItemType: 'percent', pureItemType: 'pure', decimalItemType: 'decimal', integerItemType: 'integer', nonNegativeIntegerItemType: 'integer', positiveIntegerItemType: 'integer', stringItemType: 'string', textBlockItemType: 'textBlock', escapedItemType: 'textBlock', dateItemType: 'date', dateTimeItemType: 'date', booleanItemType: 'boolean', domainItemType: 'domain', enumerationItemType: 'enum', enumerationSetItemType: 'enum', noDecimalsMonetaryItemType: 'monetary', nonNegativeMonetaryItemType: 'monetary' };
const XS: Record<string, BaseKind> = { string: 'string', normalizedString: 'string', token: 'string', date: 'date', dateTime: 'date', boolean: 'boolean', decimal: 'decimal', integer: 'integer', double: 'decimal', float: 'decimal' };
