/** Writes the extension taxonomy: schema, presentation, calculation, definition and labels, and the package's META-INF. */
import { AR, LR } from '../ns.ts';
import type { Lang } from './types.ts';
import type { Extension } from './build.ts';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** One place in a presentation tree. */
export interface Node { concept: string; depth: number; label?: string }
export interface RoleTree { id: string; title: string; nodes: Node[]; sums: { parent: string; child: string; weight: 1 | -1 }[]; /** members of the equity axis, by parent */ table?: { members: [parent: string, member: string][]; items: string[] } }
export interface TaxonomyInput { base: string; prefix: string; ns: string; version: string; lang: Lang; company: string; start: string; end: string; published: string; roles: RoleTree[]; extensions: Extension[]; /** items reported without breakdown */ plain: string[]; /** labels for core elements in roles the core does not fill */ labels: { concept: string; role: string; text: string }[]; hrefOf(concept: string): string; year: string }
const ESEF = 'https://www.esma.europa.eu/taxonomy', ROLE999 = 'https://www.esma.europa.eu/xbrl/role/cor/esef_role-999999', XL = 'xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.xbrl.org/2003/linkbase http://www.xbrl.org/2003/xbrl-linkbase-2003-12-31.xsd"', HEAD = '<?xml version="1.0" encoding="UTF-8"?>\n';

export function writeTaxonomy(x: TaxonomyInput): { schema: string; pre: string; cal: string; def: string; lab: string } {
  const own = new Map(x.extensions.map(e => [e.id, e])), xsd = `${x.base}.xsd`, roleUri = (id: string) => `${x.ns}/role/${id}`, href = (c: string) => own.has(c) ? `${xsd}#${x.prefix}_${c}` : x.hrefOf(c);
  /** Gives each occurrence of an element its own locator, so no two arcs join the same pair. */
  const link = (tag: string, role: string, body: (loc: (c: string) => string, arc: (from: string, to: string, arcrole: string, attrs?: string) => void) => void): string => { const out: string[] = [], seen = new Map<string, number>(); body(c => { const n = (seen.get(c) ?? 0) + 1; seen.set(c, n); const l = n > 1 ? `${c}_${n}` : c; out.push(`    <link:loc xlink:type="locator" xlink:href="${esc(href(c))}" xlink:label="${l}"/>`); return l; }, (from, to, arcrole, attrs = '') => out.push(`    <link:${tag}Arc xlink:type="arc" xlink:arcrole="${arcrole}" xlink:from="${from}" xlink:to="${to}"${attrs}/>`)); return `  <link:${tag}Link xlink:type="extended" xlink:role="${role}">\n${out.join('\n')}\n  </link:${tag}Link>\n`; };
  const roleRef = (id: string) => `  <link:roleRef roleURI="${roleUri(id)}" xlink:type="simple" xlink:href="${xsd}#${id}"/>\n`, linkbase = (body: string, ns = '') => `${HEAD}<link:linkbase ${XL}${ns}>\n${body}</link:linkbase>\n`;
  const anchors = x.extensions.filter(e => !e.member && (e.wider || e.narrower.length)), summed = x.roles.filter(r => r.sums.length), tables = x.roles.filter(r => r.table);

  const ref = (h: string, kind: string) => `      <link:linkbaseRef xlink:type="simple" xlink:href="${h}" xlink:role="http://www.xbrl.org/2003/role/${kind}LinkbaseRef" xlink:arcrole="http://www.w3.org/1999/xlink/properties/linkbase"/>\n`;
  // The label files of ESMA's "element definitions" entry point for the language of the report.
  const ifrs = `https://xbrl.ifrs.org/taxonomy/${x.version}/full_ifrs/labels`, base = x.version >= '2025' ? [`${ifrs}/lab_ias_1-en_${x.version}.xml`, `${ifrs}/doc_ias_1-en_${x.version}.xml`] : [], it = x.lang === 'it' ? [`${ESEF}/${x.version}/esef_cor-lab-it.xml`, ...(x.version >= '2025' ? [`${ESEF}/${x.version}/esef_ias_1_cor-lab-it.xml`] : [])] : [];
  const roleType = (id: string, title: string, on: string[]) => `      <link:roleType roleURI="${roleUri(id)}" id="${id}">\n        <link:definition>${esc(title)}</link:definition>\n${on.map(o => `        <link:usedOn>link:${o}Link</link:usedOn>\n`).join('')}      </link:roleType>\n`;
  const schema = `${HEAD}<xsd:schema targetNamespace="${x.ns}" elementFormDefault="qualified" attributeFormDefault="unqualified" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:${x.prefix}="${x.ns}" xmlns:link="http://www.xbrl.org/2003/linkbase" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:xbrli="http://www.xbrl.org/2003/instance" xmlns:dtr-types="http://www.xbrl.org/dtr/type/2022-03-31">
  <xsd:annotation>
    <xsd:appinfo>
${ref(`${x.base}_pre.xml`, 'presentation')}${ref(`${x.base}_cal.xml`, 'calculation')}${ref(`${x.base}_def.xml`, 'definition')}${ref(`${x.base}_lab-${x.lang}.xml`, 'label')}${[...base, ...it].map(h => ref(h, 'label')).join('')}${x.roles.map(r => roleType(r.id, r.title, ['presentation', 'calculation', 'definition'])).join('')}${anchors.length ? roleType('Anchoring', x.lang === 'it' ? '[999000] Ancoraggio delle estensioni' : '[999000] Anchoring of extensions', ['definition']) : ''}    </xsd:appinfo>
  </xsd:annotation>
  <xsd:import namespace="http://www.xbrl.org/2003/instance" schemaLocation="http://www.xbrl.org/2003/xbrl-instance-2003-12-31.xsd"/>
  <xsd:import namespace="${ESEF}/${x.version}/esef_cor" schemaLocation="${ESEF}/${x.version}/esef_cor.xsd"/>
  <xsd:import namespace="http://www.xbrl.org/dtr/type/2022-03-31" schemaLocation="https://www.xbrl.org/dtr/type/2022-03-31/types.xsd"/>
${x.extensions.map(e => `  <xsd:element name="${e.id}" id="${x.prefix}_${e.id}" type="${e.member ? 'dtr-types:domainItemType' : 'xbrli:monetaryItemType'}" substitutionGroup="xbrli:item"${e.member ? ' abstract="true"' : ''} nillable="true"${e.balance ? ` xbrli:balance="${e.balance}"` : ''} xbrli:periodType="${e.period}"/>\n`).join('')}</xsd:schema>\n`;

  const LRR: Record<string, string> = { negatedLabel: 'negated' }; const lrr = (r: string) => { const n = r.split('/').pop()!; return LRR[n] ? `  <link:roleRef roleURI="${r}" xlink:type="simple" xlink:href="http://www.xbrl.org/lrr/role/${LRR[n]}-2009-12-16.xsd#${n}"/>\n` : ''; };
  const uniq = <T>(a: T[]) => [...new Set(a)]; const preferred = uniq(x.roles.flatMap(r => r.nodes.map(n => n.label ?? '')));
  const pre = linkbase(x.roles.map(r => roleRef(r.id)).join('') + preferred.map(lrr).join('') + x.roles.map(r => link('presentation', roleUri(r.id), (loc, arc) => { const path: { depth: number; label: string; n: number }[] = []; for (const n of r.nodes) { while (path.length && path.at(-1)!.depth >= n.depth) path.pop(); const l = loc(n.concept), p = path.at(-1); if (p) arc(p.label, l, AR.parentChild, ` order="${++p.n}"${n.label ? ` preferredLabel="${n.label}"` : ''}`); path.push({ depth: n.depth, label: l, n: 0 }); } })).join(''));
  const cal = linkbase(`  <link:arcroleRef arcroleURI="${AR.summation11}" xlink:type="simple" xlink:href="https://www.xbrl.org/2023/calculation-1.1.xsd#summation-item"/>\n` + summed.map(r => roleRef(r.id)).join('') + summed.map(r => link('calculation', roleUri(r.id), (loc, arc) => { const at = new Map<string, string>(), get = (c: string) => at.get(c) ?? (at.set(c, loc(c)), at.get(c)!), n = new Map<string, number>(); for (const s of r.sums) { const o = (n.get(s.parent) ?? 0) + 1; n.set(s.parent, o); arc(get(s.parent), get(s.child), AR.summation11, ` order="${o}" weight="${s.weight}"`); } })).join(''));

  const dimRef = (n: string) => `  <link:arcroleRef arcroleURI="http://xbrl.org/int/dim/arcrole/${n}" xlink:type="simple" xlink:href="http://www.xbrl.org/2005/xbrldt-2005.xsd#${n}"/>\n`;
  const def = linkbase(tables.map(r => roleRef(r.id)).join('') + (anchors.length ? roleRef('Anchoring') : '') + `  <link:roleRef roleURI="${ROLE999}" xlink:type="simple" xlink:href="${ESEF}/${x.version}/esef_cor.xsd#esef_role-999999"/>\n` + (tables.length ? ['all', 'hypercube-dimension', 'dimension-domain'].map(dimRef).join('') : '') + dimRef('domain-member') + (anchors.length ? `  <link:arcroleRef arcroleURI="${AR.widerNarrower}" xlink:type="simple" xlink:href="http://www.xbrl.org/lrr/arcrole/esma-arcrole-2018-11-21.xsd#wider-narrower"/>\n` : '')
    + tables.map(r => link('definition', roleUri(r.id), (loc, arc) => { const li = loc('StatementOfChangesInEquityLineItems'), tb = loc('StatementOfChangesInEquityTable'), ax = loc('ComponentsOfEquityAxis'), dom = loc('ComponentsOfEquityDomain'); arc(li, tb, AR.all, ' order="1" xbrldt:contextElement="scenario" xbrldt:closed="true"'); arc(tb, ax, AR.hypercubeDimension, ' order="1"'); arc(ax, dom, AR.dimensionDomain, ' order="1"'); const at = new Map([['ComponentsOfEquityDomain', dom]]); let n = 0; for (const [p, m] of r.table!.members) { at.set(m, loc(m)); arc(at.get(p)!, at.get(m)!, AR.domainMember, ` order="${++n}"`); } r.table!.items.forEach((c, i) => arc(li, loc(c), AR.domainMember, ` order="${i + 2}"`)); })).join('')
    + link('definition', ROLE999, (loc, arc) => { const p = loc('LineItemsNotDimensionallyQualifiedPlaceholder'); x.plain.forEach((c, i) => arc(p, loc(c), AR.domainMember, ` order="${i + 1}"`)); })
    + (anchors.length ? link('definition', roleUri('Anchoring'), (loc, arc) => { const at = new Map<string, string>(), get = (c: string) => at.get(c) ?? (at.set(c, loc(c)), at.get(c)!); let n = 0; for (const e of anchors) { if (e.wider) arc(get(e.wider), get(e.id), AR.widerNarrower, ` order="${++n}"`); for (const c of e.narrower) arc(get(e.id), get(c), AR.widerNarrower, ` order="${++n}"`); } }) : ''), ' xmlns:xbrldt="http://xbrl.org/2005/xbrldt"');

  const labels = [...x.extensions.map(e => ({ concept: e.id, role: LR.std as string, text: x.lang === 'it' ? e.it : e.en })), ...x.labels];
  const lab = linkbase(uniq(labels.map(l => l.role)).map(lrr).join('') + `  <link:labelLink xlink:type="extended" xlink:role="http://www.xbrl.org/2003/role/link">\n` + uniq(labels.map(l => l.concept)).map(c => `    <link:loc xlink:type="locator" xlink:href="${esc(href(c))}" xlink:label="${c}"/>\n` + labels.filter(l => l.concept === c).map((l, i) => `    <link:label xlink:type="resource" xlink:label="${c}_label${i}" xlink:role="${l.role}" xml:lang="${x.lang}">${esc(l.text)}</link:label>\n    <link:labelArc xlink:type="arc" xlink:arcrole="${AR.conceptLabel}" xlink:from="${c}" xlink:to="${c}_label${i}"/>\n`).join('')).join('') + '  </link:labelLink>\n');
  return { schema, pre, cal, def, lab };
}

export function writeMeta(x: { ns: string; base: string; dir: string; lang: Lang; company: string; year: string; published: string; country?: string; site: string }): Record<string, string> {
  const it = x.lang === 'it', title = it ? `Tassonomia XBRL ${x.company} ${x.year}` : `${x.company} XBRL taxonomy ${x.year}`;
  return {
    'META-INF/reportPackage.json': '{"documentInfo":{"documentType":"https://xbrl.org/report-package/2023/xbri"}}\n',
    'META-INF/catalog.xml': `${HEAD}<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">\n  <rewriteURI uriStartString="${esc(x.ns)}/" rewritePrefix="../${x.dir}/"/>\n</catalog>\n`,
    'META-INF/taxonomyPackage.xml': `${HEAD}<tp:taxonomyPackage xml:lang="${x.lang}" xmlns:tp="http://xbrl.org/2016/taxonomy-package" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://xbrl.org/2016/taxonomy-package http://www.xbrl.org/2016/taxonomy-package.xsd">
  <tp:identifier>${esc(x.ns)}</tp:identifier>
  <tp:name>${esc(title)}</tp:name>
  <tp:description>${it ? 'Tassonomia di estensione per la relazione finanziaria annuale in formato ESEF' : 'Extension taxonomy for the annual financial report in ESEF'}</tp:description>
  <tp:version>1.0</tp:version>
  <tp:publisher>${esc(x.company)}</tp:publisher>
  <tp:publisherURL>${esc(x.site)}</tp:publisherURL>
${x.country ? `  <tp:publisherCountry>${esc(x.country)}</tp:publisherCountry>\n` : ''}  <tp:publicationDate>${x.published}</tp:publicationDate>
  <tp:entryPoints>
    <tp:entryPoint>
      <tp:name>${esc(title)}</tp:name>
      <tp:entryPointDocument href="${esc(x.ns)}/${x.base}.xsd"/>
      <tp:languages>
        <tp:language>${x.lang}</tp:language>
      </tp:languages>
    </tp:entryPoint>
  </tp:entryPoints>
</tp:taxonomyPackage>
` };
}
