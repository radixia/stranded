/** ESEF rules about the issuer's extension taxonomy (Reporting Manual section 3, RTS on ESEF Annex IV, IFRS 18 guidance IG 1). */
import type { Ctx, RuleSet } from '../engine.ts';
import type { Arc, Concept } from '../dts.ts';
import type { Evidence, Severity, Source } from '../findings.ts';
import type { XDoc, XEl } from '../xml.ts';
import { pkgPath, PKG } from '../package.ts';
import { AR, LR, NS, kLocal, kNs } from '../ns.ts';

export const ELR_DEFAULTS = /^https?:\/\/www\.esma\.europa\.eu\/xbrl\/role\/cor\/ifrs-dim_role-990000$/;
export const ELR_UNQUALIFIED = /^https?:\/\/www\.esma\.europa\.eu\/xbrl\/role\/cor\/esef_role-999999$/;
const DIMENSIONAL = new Set<string>([AR.all, AR.notAll, AR.hypercubeDimension, AR.dimensionDomain, AR.domainMember, AR.dimensionDefault]);
const LINKS = { presentationLink: { suffix: 'pre', what: 'presentation' }, calculationLink: { suffix: 'cal', what: 'calculation' }, definitionLink: { suffix: 'def', what: 'definition' }, labelLink: { suffix: 'lab', what: 'label' }, referenceLink: { suffix: 'ref', what: 'reference' } } as const;
type LinkName = keyof typeof LINKS;
const G = (n: string) => `ESEF Reporting Manual G${n}`, RTS = (p: string) => `RTS on ESEF Annex IV paragraph ${p}`;

const file = (uri: string) => uri.startsWith(PKG) ? pkgPath(uri) : uri;
const baseName = (uri: string) => file(uri).split('/').pop()!;
/** Element name without the prefix, also for a locator whose taxonomy is not bundled ("…esef_cor.xsd#esef_cor_Foo"). */
export const plain = (key: string) => { const l = kLocal(key); return /\.xsd#/.test(key) ? l.replace(/^(esef_cor|[^_]+)_/, '') : l; };

const day = 86400000;
/** The financial year reported on: the latest date many facts end on, with the most used start for that end. */
export function reportingPeriod(c: Pick<Ctx, 'inst'>): { start?: string; end?: string } {
  const ends = new Map<string, number>(), starts = new Map<string, Map<string, number>>();
  for (const f of c.inst.facts) { const e = f.ctx?.instant ?? f.ctx?.end; if (!e) continue; const end = e.slice(0, 10); ends.set(end, (ends.get(end) ?? 0) + 1);
    const s = f.ctx?.start?.slice(0, 10); if (s) { const m = starts.get(end) ?? new Map<string, number>(); m.set(s, (m.get(s) ?? 0) + 1); starts.set(end, m); } }
  const top = Math.max(0, ...ends.values()), end = [...ends].filter(([, n]) => n >= top * 0.3).map(([e]) => e).sort().pop();
  return { end, start: end ? [...starts.get(end) ?? []].sort((a, b) => b[1] - a[1])[0]?.[0] : undefined };
}
/** Oldest ESEF taxonomy accepted for a financial year, by its first day. */
const OLDEST: [from: string, version: string][] = [['2025-01-01', '2024-03-27'], ['2023-01-01', '2022-03-24'], ['2022-01-01', '2021-03-24'], ['2021-01-01', '2020-03-16'], ['2020-01-01', '2019-03-27']];

/** Follows domain-member arcs (and xbrldt:targetRole) from starting points; returns every element reached. */
function descend(c: Ctx, seeds: [key: string, elr: string][]): Set<string> {
  const out = new Set<string>(), seen = new Set<string>(), st = [...seeds];
  while (st.length) { const [k, elr] = st.pop()!, id = `${elr} ${k}`; if (seen.has(id)) continue; seen.add(id); out.add(k); for (const a of c.dts.from(AR.domainMember, k, elr)) st.push([a.to, a.attrs.targetRole || elr]); }
  return out;
}

export const esefTaxonomy: RuleSet = { name: 'esef-taxonomy', run(c: Ctx) {
  if (!c.tagged || !c.inst.facts.length) return; // An untagged report has its own finding; its taxonomy says nothing yet.
  const { dts } = c, lang = c.lang?.toLowerCase().split('-')[0];
  const arcs = dts.arcs.filter(a => c.isExt(a.doc)), rels = (ar: string) => dts.rels(ar).filter(a => c.isExt(a.doc));
  const extConcepts = [...dts.concepts.values()].filter(x => x.sg && c.isExt(x.doc)); const isExtKey = (k: string) => { const x = dts.concepts.get(k); return !!x && c.isExt(x.doc); };
  const sum = [...rels(AR.summation), ...rels(AR.summation11)], pre = rels(AR.parentChild), def = [...new Set(arcs.filter(a => a.linkEl === 'definitionLink').map(a => a.arcrole))].flatMap(rels).filter(a => a.linkEl === 'definitionLink');
  const wn = def.filter(a => a.arcrole === AR.widerNarrower);

  const say = (code: string, severity: Severity, ref: string, message: string, at: { el?: XEl; arc?: Arc; arcs?: Arc[]; file?: string; source?: Source } = {}) => {
    const evidence: Evidence[] | undefined = at.arc || at.arcs ? (at.arcs ?? [at.arc!]).slice(0, 5).map(a => { const d = dts.docs.get(a.doc); return { file: file(a.doc), line: d?.lineAt(a.pos), shown: d?.source.slice(a.pos, a.pos + 160) }; }) : undefined;
    c.add({ code, severity, ref, message, el: at.el, evidence, file: at.file, source: at.source });
  };
  /** How a person knows the element: its label, then its technical name. */
  const name = (k: string) => { if (isExtKey(k)) { const ls = dts.labels(k).filter(l => l.role === LR.std), l = ls.find(x => x.lang.toLowerCase().split('-')[0] === lang) ?? ls[0]; return l ? `"${l.text.trim()}" (${plain(k)})` : plain(k); } return `${/ifrs/.test(kNs(k)) ? 'ifrs-full' : 'esef_cor'}:${plain(k)}`; };
  const role = (u: string) => { const d = dts.roles.get(u)?.find(r => r.definition)?.definition; return d ? `"${d}"` : u.split('/').pop()!; };
  const list = (xs: string[], n = 6) => { const u = [...new Set(xs)]; return u.slice(0, n).join(', ') + (u.length > n ? ` and ${u.length - n} more` : ''); };

  const used = new Set(c.inst.facts.map(f => f.key)), usedDims = new Set<string>(); for (const x of new Set(c.inst.facts.map(f => f.ctx))) if (x) for (const [d, m] of Object.entries(x.dims)) usedDims.add(d).add(m);
  const members = descend(c, def.filter(a => a.arcrole === AR.dimensionDomain || a.arcrole === AR.dimensionDefault).map(a => [a.to, a.attrs.targetRole || a.elr])); for (const x of c.inst.contexts.values()) for (const m of Object.values(x.dims)) members.add(m);
  const isMember = (k: string) => members.has(k) || dts.concepts.get(k)?.kind === 'domain';
  const isAxisOrTable = (k: string) => { const s = dts.concepts.get(k)?.sg; return s === 'dimension' || s === 'hypercube'; };
  const isLineItem = (x: Concept | undefined): x is Concept => !!x && x.sg === 'item' && !x.abstract && !isMember(x.key);

  files(); entryPoint(); elements(); labels(); presentation(); calculation(); definition(); anchoring(); usage(); // G3.5.1 (external files) is in esef-report.ts

  function files() {
    const linksOf = (d: XDoc) => new Set([...d.root.walk()].filter(e => e.ns === NS.link && e.local in LINKS).map(e => e.local as LinkName));
    const filled = (d: XDoc, l: LinkName) => [...d.root.elements()].some(e => e.local === l && [...e.elements()].some(x => x.attr('type', NS.xlink) === 'arc'));
    if (!c.extSchemas.length) { say('extensionTaxonomyWrongFilesStructure', 'error', G('3.1.1'), 'The report package has no extension taxonomy schema (.xsd) that the report points to. Add the schema and its linkbases to the package.'); return; }
    // An issuer that created no element of its own has nothing to label.
    const need: LinkName[] = ['presentationLink', 'calculationLink', 'definitionLink', ...(extConcepts.length ? ['labelLink' as const] : [])];
    for (const l of need) if (!c.extLinkbases.some(d => filled(d, l))) { const empty = c.extLinkbases.find(d => linksOf(d).has(l)), inside = c.extSchemas.find(d => linksOf(d).has(l));
      say('extensionTaxonomyWrongFilesStructure', 'error', G('3.1.1'), `The extension taxonomy has no ${LINKS[l].what} linkbase${empty ? `: ${baseName(empty.uri)} contains no relationships` : inside ? ` file: it is written inside the schema ${baseName(inside.uri)}` : ''}. Provide it as a separate file and refer to it from the schema.`, { file: file((empty ?? inside ?? c.extSchemas[0]!).uri) }); }
    for (const d of [...c.extSchemas, ...c.extLinkbases]) { const ls = [...linksOf(d)], what = ls.map(l => LINKS[l].what).join(', '); if (d.root.local === 'schema' ? ls.length : ls.length > 1) say('linkbasesNotSeparateFiles', 'error', G('3.1.1'), d.root.local === 'schema' ? `The ${what} linkbase is written inside the schema ${baseName(d.uri)}. Move each linkbase type to its own file.` : `${baseName(d.uri)} holds several linkbase types (${what}). Split it into one file per type.`, { file: file(d.uri) }); }
    const { end } = reportingPeriod(c);
    for (const d of [...c.extSchemas, ...c.extLinkbases]) {
      const n = baseName(d.uri), schema = d.root.local === 'schema', ls = [...linksOf(d)], tail = schema ? '\\.xsd' : ls.length !== 1 ? '_[A-Za-z][\\w-]*\\.xml' : ls[0] === 'labelLink' ? '_lab-[a-z]{2}\\.xml' : `_${LINKS[ls[0]!].suffix}\\.xml`;
      const m = new RegExp(`^(.+)-(\\d{4}-\\d\\d-\\d\\d)${tail}$`).exec(n), want = `{company}-{period end YYYY-MM-DD}${schema ? '.xsd' : ls.length !== 1 ? '_{type}.xml' : ls[0] === 'labelLink' ? '_lab-{language}.xml' : `_${LINKS[ls[0]!].suffix}.xml`}`;
      if (!m || !realDate(m[2]!)) { say('extensionTaxonomyDocumentNameDoesNotFollowNamingConvention', 'warning', G('3.1.5'), `Rename ${n}: the file name should be ${want}.`, { file: file(d.uri) }); continue; }
      if (m[1]!.length > 20) say('baseComponentInNameOfTaxonomyFileExceedsTwentyCharacters', 'warning', G('3.1.5'), `In ${n} the company part "${m[1]}" has ${m[1]!.length} characters; the maximum is 20. Use the LEI or a shorter name.`, { file: file(d.uri) });
      if (end && schema && Math.abs(Date.parse(m[2]!) - Date.parse(end)) > 3 * day) say('taxonomyFileDateDiffersFromPeriodEnd', 'info', G('3.1.5'), `${n} carries the date ${m[2]}, but the reported period ends on ${end}. Use the period end in the taxonomy file names.`, { file: file(d.uri) });
    }
  }

  function entryPoint() {
    const refs = dts.imports.filter(i => c.isExt(i.from)), cor = refs.flatMap(i => { const m = i.kind === 'import' ? /^https?:\/\/www\.esma\.europa\.eu\/taxonomy\/(\d{4}-\d\d-\d\d)\/esef_cor\.xsd$/.exec(i.to) : null; return m ? [{ ...i, version: m[1]! }] : []; });
    if (!c.extSchemas.length) return; const f = file(c.extSchemas[0]!.uri);
    if (!cor.length) { const other = refs.find(i => i.kind === 'import' && /esma\.europa\.eu|ifrs\.org/.test(i.to)); say('requiredEntryPointNotImported', 'error', G('3.1.2'), `The extension schema does not import ESMA's entry point esef_cor.xsd${other ? `; it imports ${other.to}` : ''}. Import https://www.esma.europa.eu/taxonomy/{version}/esef_cor.xsd.`, { file: f }); }
    const { start, end } = reportingPeriod(c), oldest = start && OLDEST.find(([from]) => start >= from)?.[1];
    if (oldest) for (const v of new Set(cor.map(i => i.version))) if (v < oldest) say('incorrectEsefTaxonomyVersionUsed', 'error', G('3.1.2'), `The report covers ${start} to ${end} but uses the ESEF taxonomy ${v}. The oldest version accepted for this period is ${oldest}.`, { file: f });
    // IFRS 18 guidance IG 1: only "element definitions" entry points, of one standard.
    const seen = new Set<string>(); const ig = (code: string, severity: Severity, message: string, at: string) => { if (!seen.has(message)) { seen.add(message); say(code, severity, 'ESMA IFRS 18 implementation guidance IG 1', message, { file: file(at), source: 'ifrs18' }); } };
    const std = new Map<'IAS 1' | 'IFRS 18', string>();
    for (const i of refs) {
      const v = /\/taxonomy\/(\d{4})-\d\d-\d\d\//.exec(i.to)?.[1]; if (!v || +v < 2025) continue;
      if (/esma\.europa\.eu\/.*\/esef_(ias_1|ifrs_18)(\.xsd|-(gen|pre|cal|def)\b.*\.xml)$/.test(i.to) || /xbrl\.ifrs\.org\/.*\/(pre|cal|def)_[^/]*\.xml$/.test(i.to)) ig('relationshipsEntryPointReferenced', 'error', `${baseName(i.from)} refers to ${i.to}, which belongs to a "relationships" entry point meant only for browsing. Refer only to the "element definitions" entry point (esef_cor.xsd and its label files).`, i.from);
      const s = /\/esef_ias_1|\/(lab|doc|in|pre|cal|def)_ias_1[-_]/.test(i.to) ? 'IAS 1' : /\/esef_ifrs_18|\/(lab|doc|in)_ifrs_18[-_]/.test(i.to) ? 'IFRS 18' : undefined; if (s && !std.has(s)) std.set(s, i.to);
    }
    if (std.size === 2) ig('ias1AndIfrs18TaxonomyFilesMixed', 'error', `The extension taxonomy refers to both IAS 1 and IFRS 18 taxonomy files (${std.get('IAS 1')} and ${std.get('IFRS 18')}). Keep only the files of the standard the financial statements apply; otherwise the same element carries the labels of both.`, c.extSchemas[0]!.uri);
  }

  function elements() {
    const dtr = c.version && c.version < '2024' ? 'http://www.xbrl.org/dtr/type/2020-01-21' : 'http://www.xbrl.org/dtr/type/2022-03-31';
    const core = new Map<string, Concept[]>(); for (const x of dts.concepts.values()) if (x.sg && !c.isExt(x.doc)) { const l = core.get(x.local); if (l) l.push(x); else core.set(x.local, [x]); }
    for (const x of extConcepts) {
      const same = core.get(x.local)?.find(y => y.periodType === x.periodType && y.balance === x.balance && y.sg === x.sg);
      if (same) say('extensionElementDuplicatesCoreElement', 'error', `${RTS('4')}; ${G('1.4.1')}`, `The extension element ${name(x.key)} repeats the core element ${name(same.key)}: same name, period type and balance. Use the core element.`, { el: x.el });
      // A net amount may have no balance (G1.6.1); an anchor without one shows that it is such an amount.
      const net = wn.some(a => { const k = a.from === x.key ? a.to : a.to === x.key ? a.from : '', y = dts.concepts.get(k); return !!y && !isExtKey(k) && y.kind === 'monetary' && !y.balance; });
      if (x.kind === 'monetary' && !x.balance && !x.abstract && !net) say('monetaryConceptWithoutBalance', 'warning', RTS('4'), `The monetary extension element ${name(x.key)} has no debit or credit balance. Set it, unless neither fits (for example a net cash flow).`, { el: x.el });
      if (x.sg === 'dimension' && x.typedDomainRef) say('typedDimensionDefinitionInExtensionTaxonomy', 'error', G('3.2.3'), `The extension axis ${name(x.key)} is a typed dimension. Replace it with an axis whose members are explicit elements.`, { el: x.el });
      if (x.sg === 'item' && members.has(x.key) && !(kLocal(x.type) === 'domainItemType' && (kNs(x.type) === dtr || !c.base))) say('domainMemberWrongDataType', 'error', G('3.2.2'), `The extension member ${name(x.key)} has the data type ${kLocal(x.type) || 'none'}${kLocal(x.type) === 'domainItemType' ? ` of ${kNs(x.type)}` : ''}. Members must use domainItemType of ${dtr}.`, { el: x.el });
      if (!x.el?.attr('type')) for (const t of x.el?.elements() ?? []) if (t.local === 'complexType') customType(t, `the element ${name(x.key)}`, '');
    }
    for (const d of c.extSchemas) for (const e of d.root.elements()) if (e.ns === NS.xsd && (e.local === 'complexType' || e.local === 'simpleType')) customType(e, `the data type "${e.attr('name')}"`, e.attr('name') ?? '');
  }
  /** A custom type that narrows nothing, or takes the name of a registry type, duplicates a standard one. */
  function customType(e: XEl, what: string, local: string) {
    const std = (ns: string) => /^http:\/\/(www\.)?xbrl\.org\//.test(ns); const r = [...e.walk()].find(x => x.local === 'restriction' || x.local === 'extension'), q = r?.attr('base') ? r.qname(r.attr('base')!) : undefined;
    const twin = local && [...dts.types.keys()].find(k => std(kNs(k)) && kLocal(k) === local);
    const adds = r && [...r.elements()].some(x => !['annotation', 'attributeGroup', 'attribute', 'anyAttribute'].includes(x.local)); const copy = q && std(q[0]) && !adds;
    if (twin || copy) say('customDataTypeDuplicatingXbrlOrDtrEntry', 'error', `${RTS('11')}; ${G('3.2.2')}`, `The extension taxonomy defines ${what} as a custom type, but the standard type ${twin ? kLocal(twin) : q![1]} (${twin ? kNs(twin) : q![0]}) already means the same. Use the standard type.`, { el: e });
  }

  function labels() {
    const custom = new Map<string, string[]>(), groups = new Map<string, Arc[]>();
    for (const a of arcs) {
      if (a.arcrole === AR.conceptLabel || a.arcrole === AR.elementLabel || a.arcrole === AR.conceptRef || a.arcrole === AR.elementRef) { const isLabel = a.arcrole === AR.conceptLabel || a.arcrole === AR.elementLabel;
        if (a.use === 'prohibited') { if (!isExtKey(a.from)) say(isLabel ? 'coreTaxonomyLabelModification' : 'coreTaxonomyReferenceModification', 'error', `${RTS('8')}; ${G('3.4.5')}`, `The extension taxonomy switches off a published ${isLabel ? 'label' : 'reference'} of the core element ${name(a.from)}. Core ${isLabel ? 'labels' : 'references'} must stay as published; ${isLabel ? 'add your own wording under another label role' : 'remove this change'}.`, { arc: a }); continue; }
        if (!isLabel || !a.res) continue;
        if (!/^http:\/\/www\.xbrl\.org\/\d{4}\/role\//.test(a.res.role) && a.res.role) (custom.get(a.res.role) ?? custom.set(a.res.role, []).get(a.res.role)!).push(a.from);
        const k = `${a.from} ${a.res.role} ${a.res.lang.toLowerCase()}`, g = groups.get(k); if (!g) groups.set(k, [a]); else if (!g.some(x => x.res!.el === a.res!.el)) g.push(a);
      }
    }
    for (const [r, ks] of custom) say('taxonomyElementLabelCustomRole', 'warning', G('3.4.5'), `Labels use the custom role ${r} on ${list(ks.map(name))}. Use a label role from the XBRL specification or its Link Role Registry.`, { arcs: arcs.filter(a => a.res?.role === r) });
    const again = new Map<string, Arc[]>(), switchedOff = new Set(arcs.filter(a => a.use === 'prohibited').map(a => a.from));
    for (const [, g] of groups) { const a = g[0]!, r = a.res!, rl = r.role.split('/').pop();
      if (g.length > 1) say('taxonomyElementDuplicateLabels', 'error', G('3.4.5'), `${name(a.from)} has ${g.length} labels with the role "${rl}" in language "${r.lang}": ${list(g.map(x => `"${x.res!.text.trim()}"`))}. Keep one.`, { arcs: g });
      // ESMA publishes a standard label of every core element in each EU language.
      else if (r.role === LR.std && !isExtKey(a.from) && !switchedOff.has(a.from)) { const l = r.lang.toLowerCase().split('-')[0]!; if (EU.has(l)) (again.get(l) ?? again.set(l, []).get(l)!).push(a); } }
    for (const [l, as] of again) { const linked = l === 'en' || dts.imports.some(i => c.isExt(i.from) && i.to.endsWith(`-lab-${l}.xml`)), what = as.length === 1 ? `the core element ${name(as[0]!.from)}` : `${as.length} core elements (${list(as.map(a => name(a.from)), 3)})`;
      say('taxonomyElementDuplicateLabels', linked ? 'error' : 'warning', `${G('3.4.5')}; ${RTS('8')}`, linked ? `The extension taxonomy gives ${what} a second standard label in "${l}", for example "${as[0]!.res!.text.trim()}". Remove it, or give it another role such as verboseLabel.` : `The extension taxonomy carries its own standard labels in "${l}" for ${what}. ESMA publishes these labels: refer to its file esef_cor-lab-${l}.xml instead.`, { arcs: as }); }
    const wanted = new Map<string, Set<string>>(); for (const a of pre) if (a.preferredLabel && a.preferredLabel !== LR.std) { const s = wanted.get(a.to) ?? new Set<string>(); s.add(a.preferredLabel); wanted.set(a.to, s); }
    for (const x of extConcepts) { const ls = dts.labels(x.key), std = ls.filter(l => l.role === LR.std), inLang = (l: { lang: string }) => l.lang.toLowerCase().split('-')[0] === lang;
      if (!ls.length) say('extensionConceptNoLabel', 'error', `${RTS('4')}; ${G('3.4.5')}`, `The extension element ${plain(x.key)} has no label. Add a standard label in the language of the report${lang ? ` (${lang})` : ''}.`, { el: x.el });
      else if (!std.length) say('extensionConceptNoStandardLabel', 'error', `${RTS('4')}; ${G('3.4.5')}`, `The extension element ${plain(x.key)} has no standard label, only ${list(ls.map(l => l.role.split('/').pop()!))}. Add one in the language of the report${lang ? ` (${lang})` : ''}.`, { el: x.el });
      if (lang && !std.some(inLang)) say('missingLabelForRoleInReportLanguage', 'error', `${RTS('4')}; ${G('1.1.1')}`, `The report is in "${lang}" but the extension element ${name(x.key)} has no standard label in that language${std.length ? ` (only ${list(std.map(l => l.lang))})` : ''}.`, { el: x.el });
      else if (lang) for (const r of wanted.get(x.key) ?? []) if (!ls.some(l => l.role === r && inLang(l))) say('missingLabelForRoleInReportLanguage', 'warning', `${G('3.4.4')}; ${G('1.1.1')}`, `The presentation shows the extension element ${name(x.key)} with its "${r.split('/').pop()}", but that label does not exist in "${lang}".`, { el: x.el }); }
  }

  function presentation() {
    const by = new Map<string, Arc[]>(); for (const a of pre) { const k = `${a.elr} ${a.from} ${a.to} ${a.preferredLabel ?? ''}`, g = by.get(k); if (g) g.push(a); else by.set(k, [a]); }
    for (const g of by.values()) if (g.length > 1) { const a = g[0]!; say('missingPreferredLabelRole', 'warning', G('3.4.4'), `${name(a.to)} appears ${g.length} times under ${name(a.from)} in ${role(a.elr)} ${a.preferredLabel ? `with the same label role "${a.preferredLabel.split('/').pop()}"` : 'without a preferred label'}. Give each occurrence its own label role, for example period start and period end.`, { arcs: g }); }
    const elrs = [...new Set(pre.map(a => a.elr))], stmts = new Map(elrs.map(e => [e, statements(e)])), holding = elrs.filter(e => stmts.get(e)!.length);
    if (holding.length === 1 && stmts.get(holding[0]!)!.length > 1) say('singleExtendedLinkRoleUsedForAllPFSs', 'warning', G('3.4.7'), `All primary financial statements (${stmts.get(holding[0]!)!.join(', ')}) are in the single section ${role(holding[0]!)}. Create one extended link role per statement.`, { arc: pre.find(a => a.elr === holding[0]) });
    for (const e of new Set([...pre, ...sum, ...def].map(a => a.elr))) { const own = dts.roles.get(e)?.filter(r => c.isExt(r.doc)); if (own?.length && !own.some(r => r.definition)) say('extendedLinkRoleWithoutDefinition', 'warning', G('3.4.7'), `The section ${e} has no readable description. Add a definition to the role so readers know which statement it is.`, { file: file(own[0]!.doc) }); }
  }
  /** Which primary statements a presentation section shows, recognised by the totals only they contain. */
  function statements(elr: string): string[] {
    const n = new Set(pre.filter(a => a.elr === elr).flatMap(a => [a.from, a.to]).filter(k => !isExtKey(k)).map(plain)), has = (...x: string[]) => x.filter(y => n.has(y)).length, out: string[] = [];
    if (has('Assets') && has('EquityAndLiabilities', 'Liabilities')) out.push('financial position');
    if (has('ProfitLoss', 'ProfitLossBeforeTax', 'IncomeTaxExpenseContinuingOperations', 'BasicEarningsLossPerShare', 'BasicEarningsLossPerShareFromContinuingOperations', 'OtherComprehensiveIncome', 'ComprehensiveIncome') > 1 && !has('ComponentsOfEquityAxis', 'SegmentsAxis', 'SegmentConsolidationItemsAxis', 'CashFlowsFromUsedInOperatingActivities')) out.push('profit or loss');
    if (has('ComponentsOfEquityAxis', 'StatementOfChangesInEquityTable') && has('Equity')) out.push('changes in equity');
    if (has('CashFlowsFromUsedInOperatingActivities') && has('CashFlowsFromUsedInInvestingActivities', 'CashFlowsFromUsedInFinancingActivities')) out.push('cash flows');
    return out;
  }

  function calculation() {
    if (c.version && c.version < '2024') return; // Calculations 1.1 came with the 2024 taxonomy.
    const old = arcs.filter(a => a.arcrole === AR.summation);
    for (const d of new Set(old.map(a => a.doc))) { const l = old.filter(a => a.doc === d); say('IncorrectSummationItemArcroleUsed', 'error', G('3.4.1'), `${baseName(d)} defines ${l.length} calculation relationships the old way (XBRL 2.1). Use the Calculations 1.1 arcrole ${AR.summation11}.`, { arcs: l }); }
  }

  function definition() {
    for (const a of def) { const closed = a.attrs.closed === 'true' || a.attrs.closed === '1';
      if (a.arcrole === AR.notAll) { say('notAllArcroleUsedInDefinitionLinkbase', 'error', G('3.4.2'), `${role(a.elr)} excludes the table ${name(a.to)} with a "notAll" relationship. Describe the allowed combinations with "all" tables only.`, { arc: a }); if (closed) say('closedNegativeHypercubeInDefinitionLinkbase', 'error', G('3.4.2'), `The excluding table ${name(a.to)} in ${role(a.elr)} is closed. A "notAll" relationship must have xbrldt:closed="false".`, { arc: a }); }
      else if (a.arcrole === AR.all && !closed) say('openPositiveHypercubeInDefinitionLinkbase', 'error', G('3.4.2'), `The table ${name(a.to)} in ${role(a.elr)} is open, so it accepts axes it does not list. Set xbrldt:closed="true".`, { arc: a }); }
    const defaults = new Map<string, string>(); if (c.base) { const b = c.base, key = (i: number) => `${b.ns[b.concepts[i]![0]]}#${b.concepts[i]![1]}`; for (const [d, m] of b.defaults) defaults.set(key(d), key(m)); }
    const touched = new Map<string, Arc[]>(); for (const a of arcs) if (a.arcrole === AR.dimensionDefault && !isExtKey(a.from) && (a.use === 'prohibited' || (defaults.has(a.from) && defaults.get(a.from) !== a.to))) { const g = touched.get(a.from); if (g) g.push(a); else touched.set(a.from, [a]); }
    for (const [d, g] of touched) { const other = g.find(a => a.use !== 'prohibited'); say('extensionTaxonomyOverridesDefaultMembers', 'error', G('3.4.3'), `The extension taxonomy ${other ? `replaces the default member of the ESEF axis ${name(d)} with ${name(other.to)}` : `removes the default member of the ESEF axis ${name(d)}`}. Defaults of ESEF axes must stay as published${defaults.has(d) ? ` (${name(defaults.get(d)!)})` : ''}.`, { arcs: g }); }
    for (const x of extConcepts) if (x.sg === 'dimension' && !x.typedDomainRef) { const l = def.filter(a => a.arcrole === AR.dimensionDefault && a.from === x.key);
      if (!l.some(a => ELR_DEFAULTS.test(a.elr))) say('extensionTaxonomyDimensionNotAssignedDefaultMemberInDedicatedPlaceholder', 'error', G('3.4.3'), l.length ? `The default member of the extension axis ${name(x.key)} is set in ${role(l[0]!.elr)}. Move it to the section "[990000] Axis - Defaults".` : `The extension axis ${name(x.key)} has no default member. Assign one in the section "[990000] Axis - Defaults".`, l.length ? { arcs: l } : { el: x.el }); }
  }

  function anchoring() {
    const anchored = new Set<string>(), tried = new Set<string>(), dim = new Set(def.filter(a => DIMENSIONAL.has(a.arcrole)).map(a => a.elr)); const other = new Map<string, Arc[]>();
    for (const a of def) {
      if (a.arcrole === AR.widerNarrower) {
        if ([a.from, a.to].some(isAxisOrTable)) { say('anchoringRelationshipsForDimensionsDefinedUsingWiderNarrowerArcrole', 'error', G('3.3.1'), `${name(a.from)} and ${name(a.to)} are linked with "wider-narrower", which is only for line items. Place an extension axis under its table instead.`, { arc: a }); continue; }
        if ([a.from, a.to].some(isMember)) { say('anchoringRelationshipsForDomainMembersDefinedUsingWiderNarrowerArcrole', 'error', G('3.3.1'), `${name(a.from)} and ${name(a.to)} are linked with "wider-narrower", which is only for line items. Place an extension member under or above the core member in the axis instead.`, { arc: a }); continue; }
        const [e, k] = isExtKey(a.from) ? [a.from, a.to] : [a.to, a.from]; if (isExtKey(k)) tried.add(a.from).add(a.to); else if (isExtKey(e)) { anchored.add(e);
          const x = dts.concepts.get(e)!, y = dts.concepts.get(k); if (y && family(x) !== family(y)) say('anchoringToElementOfDifferentDataType', 'info', G('1.4.1'), `${name(e)} (${kLocal(x.type)}) is anchored to ${name(k)} (${kLocal(y.type)}). Anchor it to a core element of the same data type.`, { arc: a }); }
      } else if (!DIMENSIONAL.has(a.arcrole)) { const g = other.get(a.arcrole); if (g) g.push(a); else other.set(a.arcrole, [a]); }
    }
    for (const elr of new Set(wn.map(a => a.elr))) if (dim.has(elr)) { const l = wn.filter(a => a.elr === elr && ![a.from, a.to].some(k => isAxisOrTable(k) || isMember(k))); if (l.length) say('anchoringRelationshipsForConceptsDefinedInElrContainingDimensionalRelationships', 'error', G('3.3.2'), `The anchoring of ${list(l.flatMap(a => [a.from, a.to]).filter(isExtKey).map(name))} is in ${role(elr)}, which also describes tables and axes. Move it to a section of its own, for example ".../Anchoring".`, { arcs: l }); }
    for (const [ar, l] of other) { const short = ar.split('/').pop();
      say('disallowedDefinitionArcrole', 'error', G('3.3.1'), `The definition linkbase uses the relationship type "${short}" ${l.length} time${l.length > 1 ? 's' : ''}. Only the table and axis relationships and "wider-narrower" are allowed.`, { arcs: l });
      const w = l.filter(a => isExtKey(a.from) !== isExtKey(a.to)); for (const a of w) anchored.add(isExtKey(a.from) ? a.from : a.to);
      if (w.length) say('anchoringWrongArcrole', 'error', `${RTS('9')}; ${G('3.3.1')}`, `${list(w.map(a => name(isExtKey(a.from) ? a.from : a.to)))} ${w.length > 1 ? 'are' : 'is'} linked to core elements with "${short}". Anchoring must use ${AR.widerNarrower}.`, { arcs: w }); }
    const primary = new Map([...new Set(pre.map(a => a.elr))].map(e => [e, statements(e)] as const).filter(([, s]) => s.length));
    for (const x of extConcepts) { if (!isLineItem(x) || !used.has(x.key) || x.kind === 'textBlock' || anchored.has(x.key)) continue;
      const at = pre.filter(a => primary.has(a.elr) && (a.to === x.key || a.from === x.key)); if (!at.length) continue; // Notes need no anchor (G1.4.1).
      if (sum.some(a => a.from === x.key) || at.some(a => a.to === x.key && /total/i.test(a.preferredLabel ?? ''))) continue; // Subtotals need none (paragraph 10).
      say('extensionConceptsNotAnchored', 'error', `${RTS('9')}; ${G('1.4.1')}`, `The extension element ${name(x.key)}, used in the statement of ${primary.get(at[0]!.elr)!.join(', ')}, is not anchored to ${tried.has(x.key) ? 'a core element, only to another extension element' : 'any core element'}. Link it to the closest wider core element, or, if it is a subtotal, show its parts in the calculation linkbase.`, { el: x.el }); }
  }

  function usage() {
    const where = new Map<string, Set<string>>(), nodes = (l: Arc[], kind: string) => { const s = new Set<string>(); for (const a of l) for (const k of [a.from, a.to]) { s.add(k); if (!used.has(k)) (where.get(k) ?? where.set(k, new Set()).get(k)!).add(`${kind} of ${role(a.elr)}`); } return s; };
    const inPre = nodes(pre, 'presentation'); nodes(sum, 'calculation'); const inDef = nodes(def.filter(a => DIMENSIONAL.has(a.arcrole)), 'definition');
    for (const [k, w] of where) if (isLineItem(dts.concepts.get(k))) say('UsableConceptsNotAppliedByTaggedFacts', 'warning', G('3.4.6'), `${name(k)} is in the taxonomy (${list([...w], 3)}) but no figure or text in the report is tagged with it. Remove it, or tag the value it stands for.`, { arc: [...pre, ...sum, ...def].find(a => a.from === k || a.to === k) });
    const linked = descend(c, [...def.filter(a => a.arcrole === AR.all).map(a => [a.from, a.elr] as [string, string]), ...def.filter(a => ELR_UNQUALIFIED.test(a.elr) && plain(a.from) === 'LineItemsNotDimensionallyQualifiedPlaceholder').map(a => [a.from, a.elr] as [string, string])]);
    const own = new Set<string>(); const facts = new Map(c.inst.facts.map(f => [f.key, f]));
    for (const [k, f] of facts) { const x = f.concept; if (!x || x.sg !== 'item') continue; const ext = isExtKey(k), el = ext ? x.el : f.el, sev: Severity = ext ? 'error' : 'warning'; own.add(k);
      if (!inPre.has(k)) say('UsableConceptsNotIncludedInPresentationLink', sev, RTS('5'), `${name(k)} is used to tag the report but is not in any presentation section of the extension taxonomy. Add it where the item appears.`, { el });
      if (!inDef.has(k)) say('UsableConceptsNotIncludedInDefinitionLink', sev, RTS('5'), `${name(k)} is used to tag the report but is not in the definition linkbase (anchoring does not count). Add it to a table or to "[999999] Line items not dimensionally qualified".`, { el });
      if (!linked.has(k)) say('extensionTaxonomyLineItemNotLinkedToAnyHypercube', 'error', G('3.4.2'), `${name(k)} is used to tag the report but no table (hypercube) covers it. If it needs no axis, link it to "[999999] Line items not dimensionally qualified".`, { el }); }
    for (const k of usedDims) if (isExtKey(k) && !own.has(k)) { const el = dts.concepts.get(k)!.el; if (!inPre.has(k)) say('UsableConceptsNotIncludedInPresentationLink', 'error', RTS('5'), `The extension ${isAxisOrTable(k) ? 'axis' : 'member'} ${name(k)} is used in the report but is not in any presentation section of the extension taxonomy.`, { el }); if (!inDef.has(k)) say('UsableConceptsNotIncludedInDefinitionLink', 'error', RTS('5'), `The extension ${isAxisOrTable(k) ? 'axis' : 'member'} ${name(k)} is used in the report but is not in the definition linkbase.`, { el }); }
    const broken = new Map<string, Arc>(); for (const a of arcs) for (const k of [a.from, a.to]) { const i = k.indexOf('.xsd#'); if (i > 0 && !dts.concepts.has(k) && (dts.docs.has(k.slice(0, i + 4)) || (c.base && dts.baseDocs.has(k.slice(0, i + 4)) && c.base.docs.includes(k.slice(0, i + 4))))) broken.set(k, a); }
    for (const [k, a] of broken) say('taxonomyLocatorBroken', 'error', 'XBRL 2.1 section 3.5.3.7', `${baseName(a.doc)} points to the element "${k.slice(k.indexOf('#') + 1)}", which does not exist in ${k.slice(0, k.indexOf('#'))}.`, { arc: a, source: 'xbrl' });
  }
} };

const EU = new Set(['bg', 'cs', 'da', 'de', 'el', 'en', 'es', 'et', 'fi', 'fr', 'ga', 'hr', 'hu', 'it', 'lt', 'lv', 'mt', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sv']);
const realDate = (d: string) => { const t = Date.parse(d); return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === d; };
/** Data types that can share an anchor: a restricted type may be anchored to the wider one. */
const family = (x: Concept) => x.kind === 'textBlock' || x.kind === 'string' ? 'text' : x.kind;
