// Compiles ESMA + IFRS taxonomy files into the compact JSON in $AR_DATA/base. Output is not committed (IFRS Foundation licence: permission pending).
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { Dts, type Store } from '../src/dts.ts';
import { AR, LR, kNs } from '../src/ns.ts';
import { parseXml } from '../src/xml.ts'; import { compileFormulas } from '../src/formula.ts';
import type { BaseLabels, BaseRelations, BaseTaxonomy, Framework } from '../src/base.ts';

const DATA = process.env.AR_DATA ?? '/home/user/ar-data'; mkdirSync(`${DATA}/base`, { recursive: true }); mkdirSync(`${DATA}/cache/http`, { recursive: true });
export const webStore: Store = { get(uri) {
  if (!/^https?:/.test(uri)) return undefined;
  const f = `${DATA}/cache/http/${createHash('sha1').update(uri).digest('hex')}`;
  if (!existsSync(f)) { try { execFileSync('curl', ['-sSL', '--fail', '-m', '60', '--retry', '3', '--retry-all-errors', '-o', f, uri.replace(/^http:/, 'https:').replace('://xbrl.org/', '://www.xbrl.org/')], { stdio: 'ignore' }); } catch { console.error('missing', uri); return undefined; } }
  return readFileSync(f);
} };
const E = 'https://www.esma.europa.eu/taxonomy', LANGS = ['en', 'it'];
const YEARS: Record<string, Partial<Record<Framework, string>>> = {
  '2025-03-27': { ias1: `${E}/2025-03-27/esef_ias_1.xsd`, ifrs18: `${E}/2025-03-27/esef_ifrs_18.xsd` },
  '2024-03-27': { ias1: `${E}/2024-03-27/esef_all.xsd` }, '2022-03-24': { ias1: `${E}/2022-03-24/esef_all.xsd` }, '2021-03-24': { ias1: `${E}/2021-03-24/esef_all.xsd` },
};
/** Only read the languages we ship; the rest of the 24 would be ~150 MB of XML. */
const skip = (u: string) => { const m = /-(lab|gen|doc)[^/]*?-([a-z]{2})(?:[-_.][^/]*)?\.xml$/.exec(u); return !!m && !LANGS.includes(m[2]!); };
if (process.argv[1]?.endsWith('build-taxonomy.ts')) for (const y of process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(YEARS)) {
  const t0 = Date.now(), all: { fw: Framework; dts: Dts }[] = [];
  for (const [fw, uri] of Object.entries(YEARS[y]!) as [Framework, string][]) { const d = new Dts({ get: u => skip(u) ? undefined : webStore.get(u) }); d.load(uri);
    const ifrs = `https://xbrl.ifrs.org/taxonomy/${y}/full_ifrs`;
    for (const x of fw === 'ifrs18' ? ['ifrs_18'] : y.startsWith('2025') ? ['ias_1'] : ['']) for (const p of ['labels/lab_', 'labels/doc_', 'references/ref_', 'references/gui_']) { const u = `${ifrs}/${p}${p.includes('ref') && !x ? '' : ''}${p.startsWith('references/') ? `full_ifrs${x ? '-' + x : ''}` : (x ? x + '-' : 'full_ifrs-') + 'en'}_${y}.xml`; if (!d.docs.has(u) && webStore.get(u)) d.load(u); }
    for (const x of ['esef_cor', fw === 'ifrs18' ? 'esef_ifrs_18_cor' : 'esef_ias_1_cor']) { const u = `${E}/${y}/${x}-lab-it.xml`; if (webStore.get(u)) d.load(u); }
    all.push({ fw, dts: d }); console.log(y, fw, 'docs', d.docs.size, 'concepts', d.concepts.size, 'arcs', d.arcs.length, 'missing', [...d.missing.keys()].filter(k => !skip(k))); }
  const d0 = all[0]!.dts; const docs = [...new Set(all.flatMap(a => [...a.dts.docs.keys(), ...a.dts.missing.keys()]))]; const di = new Map(docs.map((d, i) => [d, i]));
  const ns = [...new Set([...d0.concepts.values()].map(c => c.ns))], types = [...new Set([...d0.concepts.values()].map(c => c.type))]; const cs = [...d0.concepts.values()], ci = new Map(cs.map((c, i) => [c.key, i]));
  const uniq = <T>(m: (d: Dts) => Map<string, T[]>) => { const o = new Map<string, T>(); for (const a of all) for (const l of m(a.dts).values()) for (const r of l) o.set((r as any).uri + (r as any).doc, r); return [...o.values()]; };
  const b: BaseTaxonomy = { version: y, docs, ns, types, concepts: cs.map(c => [ns.indexOf(c.ns), c.local, c.id, types.indexOf(c.type), c.kind, c.periodType, c.balance, c.abstract ? 1 : 0, c.nillable ? 1 : 0, c.sg, di.get(c.doc)!]),
    typeBases: [...d0.types].map(([k, v]) => [k, v.base]), roles: uniq(d => d.roles).map(r => [r.uri, r.id, r.definition, r.usedOn, di.get(r.doc)!]), arcroles: uniq(d => d.arcroles).map(r => [r.uri, r.id, di.get(r.doc)!]),
    defaults: [...new Map(all.flatMap(a => a.dts.rels(AR.dimensionDefault)).map(a => [a.from, [ci.get(a.from)!, ci.get(a.to)!] as [number, number]])).values()].filter(x => x[0] !== undefined && x[1] !== undefined) };
  const doc = (n: string) => { const u = `${E}/${y}/${n}`, x = webStore.get(u); return x && parseXml(x, u); }; // esef_cor-for.xml applies to every report, esef_all-for.xml (2021, 2022) to those that import esef_all.xsd
  b.formulas = ['cor', 'all'].flatMap(k => { const f = d0.docs.get(`${E}/${y}/esef_${k}-for.xml`), m = doc(`esef_${k}-gen-en.xml`); return f ? compileFormulas(f, m ? [m] : [], b, d0) : []; }); console.log(y, 'formulas', b.formulas.length);
  const dim = d0.arcs.filter(a => a.doc.endsWith('/esef_cor-dim.xml') && a.arcrole !== AR.dimensionDefault && ci.has(a.from) && ci.has(a.to)), block = /BlockDefaultUse/; // the blocking hypercubes list every IFRS line item twice: keep the list once
  b.blocked = [...new Set(dim.filter(a => block.test(a.elr) && a.arcrole === AR.domainMember).map(a => ci.get(a.to)!))]; b.definitions = [...new Set(dim.filter(a => !block.test(a.elr)).map(a => a.elr))].map(role => ({ role, arcs: dim.filter(a => a.elr === role).map(a => { const attrs = Object.fromEntries(Object.entries(a.attrs).filter(([k]) => /^(closed|contextElement|usable|targetRole)$/.test(k))); return [a.arcrole, ci.get(a.from)!, ci.get(a.to)!, ...(Object.keys(attrs).length ? [attrs] : [])] as [string, number, number, Record<string, string>?]; }) })); console.log(y, 'blocked', b.blocked.length, 'definitions', JSON.stringify(b.definitions).slice(0, 400));
  writeFileSync(`${DATA}/base/${y}.json`, JSON.stringify(b));
  for (const { fw, dts } of all) {
    const rel: BaseRelations = { version: y, framework: fw, pre: dts.elrs(AR.parentChild).map(role => ({ role, def: dts.roles.get(role)?.[0]?.definition ?? '', arcs: dts.rels(AR.parentChild, role).filter(a => ci.has(a.from) && ci.has(a.to)).map(a => [ci.get(a.from)!, ci.get(a.to)!, a.order, a.preferredLabel?.split('/').pop()] as [number, number, number, string?]) })),
      cal: [AR.summation, AR.summation11].flatMap(ar => dts.elrs(ar).map(role => ({ role, arcs: dts.rels(ar, role).map(a => [ci.get(a.from)!, ci.get(a.to)!, a.weight] as [number, number, number]) }))) };
    writeFileSync(`${DATA}/base/${y}-${fw}-rel.json`, JSON.stringify(rel));
    for (const lang of LANGS) { const L: BaseLabels = { version: y, framework: fw, lang, std: {}, doc: {}, guidance: {}, total: {}, neg: {}, refs: {} };
      for (const ar of [AR.conceptLabel, AR.elementLabel]) for (const a of dts.rels(ar)) { const i = ci.get(a.from), r = a.res; if (i === undefined || !r || r.lang !== lang) continue; const t = r.text.trim();
        const role = r.role.split('/').pop()!; if (r.role === LR.std) L.std[i] = t; else if (r.role === LR.doc) L.doc![i] = t; else if (/guidance/i.test(role)) L.guidance![i] = t; else if (/^total/.test(role)) L.total![i] = t; else if (/^negated/.test(role)) L.neg![i] = t; }
      if (lang === 'en') for (const ar of [AR.conceptRef, AR.elementRef]) for (const a of dts.rels(ar)) { const i = ci.get(a.from); if (i !== undefined && a.res) L.refs![i] = (L.refs![i] ? L.refs![i] + ' | ' : '') + a.res.text; }
      writeFileSync(`${DATA}/base/${y}-${fw}-${lang}.json`, JSON.stringify(L)); console.log(y, fw, lang, Object.fromEntries(Object.entries(L).filter(([, v]) => typeof v === 'object').map(([k, v]) => [k, Object.keys(v as object).length]))); }
  }
  console.log(y, 'done', Date.now() - t0, 'ms', kNs(cs[0]!.key));
}
