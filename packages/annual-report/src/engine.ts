import { parseXml, type XDoc, type XEl } from './xml.ts';
import { openPackage, packageStore, pkgUri, PKG, type ReportPackage, type ReportSet } from './package.ts';
import { Dts, norm, type Store } from './dts.ts';
import { applyBase, type BaseTaxonomy } from './base.ts';
import { bind, extract, type Instance } from './ixbrl.ts';
import type { Evidence, Finding, Severity, Source } from './findings.ts';
import { EventLog } from './events.ts';
import { RULE_SETS } from './rules/index.ts';

export interface BaseProvider { versions: string[]; load(version: string): BaseTaxonomy | undefined; store?: Store }
/** Everything a rule may read. One per Inline XBRL Document Set. */
export interface Ctx {
  pkg: ReportPackage; set?: ReportSet; docs: XDoc[]; inst: Instance; dts: Dts; base?: BaseTaxonomy; version?: string;
  /** Documents that belong to the issuer's extension (schema and linkbases in the package). */
  extSchemas: XDoc[]; extLinkbases: XDoc[]; isExt(uri: string): boolean;
  /** Tagged consolidated IFRS report, as opposed to a stand-alone XHTML. */
  tagged: boolean; lang?: string;
  add(f: { code: string; severity?: Severity; source?: Source; message: string; ref?: string; el?: XEl; evidence?: Evidence[]; confidence?: number; file?: string }): void;
}
export interface RuleSet { name: string; run(ctx: Ctx): void }
export interface Result { ctx: Ctx; findings: Finding[] }
export interface Report { pkg: ReportPackage; results: Result[]; findings: Finding[]; log: EventLog }

export function fileOf(uri: string): string { return uri.startsWith(PKG) ? decodeURIComponent(uri.slice(PKG.length)) : uri; }

export function check(name: string, bytes: Uint8Array, bases: BaseProvider, opt: { siblings?: Map<string, Uint8Array>; ruleSets?: RuleSet[]; log?: EventLog } = {}): Report {
  const log = opt.log ?? new EventLog(); log.append({ type: 'ReportReceived', name, bytes: bytes.length });
  const pkg = openPackage(name, bytes, opt.siblings); log.append({ type: 'PackageOpened', files: pkg.files.size, reports: pkg.reports.length, problems: pkg.problems.length });
  const sets: (ReportSet | undefined)[] = pkg.reports.length ? pkg.reports : [undefined]; const results = sets.map(s => one(pkg, s, bases, opt.ruleSets ?? RULE_SETS, log));
  return { pkg, results, findings: results.flatMap(r => r.findings), log };
}
function one(pkg: ReportPackage, set: ReportSet | undefined, bases: BaseProvider, rules: RuleSet[], log: EventLog): Result {
  const docs = (set?.files ?? []).map(f => parseXml(f.bytes, pkgUri(f.path))); const inst = extract(docs);
  const ext = [...pkg.files].filter(([p]) => p.endsWith('.xsd')).map(([, b]) => new TextDecoder().decode(b)).join('\n');
  const version = bases.versions.find(v => ext.includes(`/${v}/`)) ?? /esma\.europa\.eu\/taxonomy\/(\d{4}-\d\d-\d\d)/.exec(ext)?.[1]; const base = version ? bases.load(version) : undefined;
  const dts = new Dts(packageStore(pkg, bases.store)); if (base) applyBase(dts, base);
  for (const r of [...inst.schemaRefs, ...inst.linkbaseRefs]) { const uri = norm(new URL(r.href, docs[r.file]!.uri).href); dts.imports.push({ from: docs[r.file]!.uri, to: uri.split('#')[0]!, kind: 'schemaRef' }); dts.load(uri); }
  bind(inst, dts); log.append({ type: 'TaxonomyResolved', version, extension: [...dts.docs.keys()].map(fileOf), missing: [...dts.missing.keys()] }); log.append({ type: 'FactsExtracted', facts: inst.facts.length, contexts: inst.contexts.size, hidden: inst.facts.filter(f => f.hidden).length });
  const isExt = (u: string) => dts.docs.has(u) && !/^https?:\/\/(www\.)?(esma\.europa\.eu|xbrl\.ifrs\.org|xbrl\.org|w3\.org)\//.test(u) && !/^https?:\/\/www\.esma\.europa\.eu\//.test(u); const extDocs = [...dts.docs.values()].filter(d => isExt(d.uri));
  const findings: Finding[] = []; const ctx: Ctx = { pkg, set, docs, inst, dts, base, version, extSchemas: extDocs.filter(d => d.root.local === 'schema'), extLinkbases: extDocs.filter(d => d.root.local === 'linkbase'), isExt, tagged: inst.facts.length > 0 || inst.schemaRefs.length > 0, lang: docs[0]?.root.lang(),
    add(f) { const ev = f.evidence ?? []; if (f.el && !ev.length) ev.push({ file: fileOf(f.el.doc.uri), line: f.el.line(), elementId: f.el.attr('id'), shown: f.el.source() }); else if (f.file && !ev.length) ev.push({ file: f.file }); findings.push({ code: f.code, severity: f.severity ?? 'error', source: f.source ?? 'esef', message: f.message, ref: f.ref, evidence: ev, confidence: f.confidence ?? 1, el: f.el }); } };
  for (const r of rules) { const t = Date.now(), n = findings.length; try { r.run(ctx); } catch (e) { log.append({ type: 'RuleFailed', ruleSet: r.name, error: String((e as Error).stack ?? e).slice(0, 600) }); } log.append({ type: 'RuleSetCompleted', ruleSet: r.name, findings: findings.length - n, ms: Date.now() - t }); }
  return { ctx, findings };
}
