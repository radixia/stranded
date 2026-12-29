/** ESEF rules about the container: file type, Report Package 1.0 and Taxonomy Package 1.0 structure, file names. */
import type { Ctx, RuleSet } from '../engine.ts';
import { isHtml } from '../package.ts';
import { NS } from '../ns.ts';

const RPKG = 'https://xbrl.org/report-package/2023', SPEC = 'Report Package 1.0', G263 = 'ESEF Reporting Manual G2.6.3';
/** A stand-alone XHTML report: nothing tagged and nothing in the container that says it should be (ESEF Reporting Manual section 4). */
export function standAlone(c: Ctx): boolean {
  return !c.tagged && !oldInline(c) && (c.pkg.container === 'file' || (!c.pkg.packageMeta && !/^xbri?$/.test(c.pkg.ext) && ![...c.pkg.files.keys()].some(f => f.endsWith('.xsd'))));
}
/** The rules see one report at a time; a package may hold more, and the first need not be the tagged one. */
const othersTagged = (c: Ctx) => c.pkg.reports.length > 1 && c.pkg.reports.some(r => r !== c.set && r.files.some(f => new TextDecoder().decode(f.bytes.subarray(0, 65536)).includes('/inlineXBRL"')));
/** Tagged with the withdrawn Inline XBRL 1.0 namespace, so no fact is recognised. */
export const oldInline = (c: Ctx) => c.docs.some(d => Object.values(d.root.nsmap).includes('http://www.xbrl.org/2008/inlineXBRL'));
export const validDate = (s: string) => { const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(+d) && d.toISOString().slice(0, 10) === s; };
/** What is wrong with a {base}-{date}-{version}-{lang} name; empty if nothing. The caller decides whether version 0 is allowed. */
export function nameProblem(stem: string, zero: boolean): string {
  const m = /^(.*?)-(\d{4}-\d\d-\d\d)(.*)$/.exec(stem); if (!m) return 'it has no reporting date written as YYYY-MM-DD'; const [, base, date, rest] = m as unknown as [string, string, string, string];
  if (!base) return 'it does not start with the LEI or name of the company'; if (base.length > 20) return `the company part "${base}" is longer than 20 characters`; if (!validDate(date)) return `${date} is not a date`;
  const v = /^-([^-]*)(?:-(.*))?$/.exec(rest); if (!v || (v[2] === undefined && /^[a-z]{2}$/i.test(v[1]!))) return 'the version digit between the date and the language is missing';
  if (!(zero ? /^\d$/ : /^[1-9]$/).test(v[1]!)) return zero ? `the version "${v[1]}" is not a single digit` : `the version is "${v[1]}", and the first submission is 1, the next 2, and so on`;
  return v[2] !== undefined && /^[a-z]{2}$/i.test(v[2]) ? '' : `it does not end with a two-letter language code`;
}

export const esefPackage: RuleSet = { name: 'esef-package', run(c: Ctx) {
  if (c.set && c.set !== c.pkg.reports[0]) return; const p = c.pkg, alone = standAlone(c) && !othersTagged(c);
  if (p.container === 'unreadable') {
    if (/^(zip|xbri?)$/.test(p.ext)) c.add({ code: 'rpe:invalidArchiveFormat', message: `${p.name} cannot be opened as a ZIP file. Create the package again and check that it is not encrypted.`, ref: SPEC + ' section 3', file: p.name });
    else c.add({ code: 'InvalidSubmissionFormat', message: `${p.name} cannot be submitted. Submit a tagged report as an .xbri or .zip package, and an untagged one as an .xhtml or .html file (or both it and its images in a .zip).`, ref: 'ESEF Reporting Manual G4.1.1', file: p.name });
    return;
  }
  const inner = [...p.files.keys()].filter(f => /\.(xbri?|zip)$/i.test(f)).sort((a, b) => +/zip$/i.test(a) - +/zip$/i.test(b))[0];
  if (inner && p.container === 'zip' && !p.packageMeta) { c.add({ code: 'packageInsidePackage', severity: 'warning', message: `${p.name} wraps another package, ${inner.split('/').pop()}. Check and submit that one: what was found here may come from the extra files around it.`, ref: SPEC + ' section 3', file: inner }); return; }
  for (const set of p.reports) for (const f of set.files) {
    const name = f.path.split('/').pop()!, ext = /\.([^.]+)$/.exec(name)![1]!;
    if (!/^(xhtml|html)$/.test(ext)) c.add({ code: 'incorrectFileExtension', message: `${name} must end in .xhtml or .html, not .${ext}.`, ref: 'RTS on ESEF Article 3', file: f.path });
    // A report made of several files needs one that carries its name.
    const problem = (n: string) => nameProblem(n.split('/').pop()!.replace(/\.[^.]+$/, ''), alone), why = problem(name);
    if (why && (set.files.length === 1 || (f === set.files[0] && set.files.every(x => problem(x.path))))) c.add({ code: 'incorrectNamingConventionReportPackageReportFile', severity: 'warning', message: `${name} should be named {company}-{reporting date}-{version}-{language}, for example LEI-2025-12-31-1-en.xhtml: ${why}.`, ref: alone ? 'ESEF Reporting Manual G4.1.5' : G263, file: f.path });
  }
  if (p.container === 'file') { if (c.tagged) c.add({ code: 'missingOrInvalidTaxonomyPackage', message: `${p.name} is tagged, so it must be submitted inside a report package together with the company's taxonomy files, not on its own.`, ref: 'RTS on ESEF Annex III paragraph 3', file: p.name }); return; }
  if (!/^(zip|xbri?)$/.test(p.ext) || (p.name.endsWith(p.ext.toUpperCase()) && p.ext !== 'zip')) { c.add({ code: alone ? 'InvalidSubmissionFormat' : 'rpe:unsupportedFileExtension', message: `${p.name} must end in .xbri${alone ? ' or .zip' : ' (or .zip)'}, not .${p.ext}.`, ref: alone ? 'ESEF Reporting Manual G4.1.1' : SPEC + ' section 3.1.1', file: p.name }); return; }
  if (alone) return;
  const stem = p.name.replace(/\.[^.]+$/, ''), why = nameProblem(stem, false);
  if (why) c.add({ code: 'incorrectNamingConventionReportPackageReportFile', severity: 'info', message: `If ${p.name} is the name you will submit, it should be {company}-{reporting date}-{version}-{language}.xbri: ${why}.`, ref: G263, file: p.name });

  // One top-level directory
  const all = [...p.files.keys()], root = p.root, loose = all.filter(f => !f.includes('/'));
  if (p.topLevel.length !== 1 || !root || root === 'META-INF/') c.add({ code: 'rpe:invalidDirectoryStructure', message: !root || root === 'META-INF/' ? `${p.name} must hold a single folder, with META-INF and reports inside it.` : `${p.name} must hold a single folder; it holds ${p.topLevel.slice(0, 4).join(', ')}${p.topLevel.length > 4 ? ' and more' : ''}.${loose.length ? ' It may be a download that wraps the real package: check the package itself.' : ''}`, ref: SPEC + ' section 3.2', file: p.name });
  if (all.some(f => f.split('/').some(x => x === '.' || x === '..' || x === ''))) c.add({ code: 'rpe:invalidDirectoryStructure', message: `${p.name} holds file paths that are not allowed ("." , ".." or an empty folder name).`, ref: SPEC + ' section 3', file: p.name });

  // reportPackage.json
  const rp = root + 'META-INF/reportPackage.json', bytes = p.files.get(rp); let type = RPKG;
  if (bytes) {
    let j: unknown, ok = true; try { j = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); } catch { ok = false; c.add({ code: 'rpe:invalidJSON', message: 'META-INF/reportPackage.json is not valid JSON.', ref: SPEC + ' section 8', file: rp }); }
    const t = (j as { documentInfo?: { documentType?: unknown } } | null)?.documentInfo?.documentType; if (ok && typeof t !== 'string') { ok = false; c.add({ code: 'rpe:invalidJSONStructure', message: 'META-INF/reportPackage.json does not state the documentType under documentInfo.', ref: SPEC + ' section 3.4', file: rp }); }
    if (ok) { type = t as string; const want: Record<string, string> = { [RPKG]: 'zip', [RPKG + '/xbri']: 'xbri', [RPKG + '/xbr']: 'xbr' };
      if (!want[type]) c.add({ code: 'rpe:unsupportedReportPackageVersion', message: `META-INF/reportPackage.json declares "${type}", which is not a known report package type.`, ref: SPEC + ' section 3.4', file: rp });
      else if (want[type] !== p.ext) c.add({ code: 'rpe:documentTypeFileExtensionMismatch', severity: 'warning', confidence: 0.7, message: `The package declares itself an ${want[type] === 'zip' ? 'unconstrained' : want[type] === 'xbri' ? 'Inline XBRL' : 'other XBRL'} report package, whose file name ends in .${want[type]}, but ${p.name} ends in .${p.ext}. If this is the file you will submit, rename it, or correct documentType in META-INF/reportPackage.json.`, ref: SPEC + ' section 3.1.1', file: rp }); }
  } else if (p.ext !== 'zip') c.add({ code: 'rpe:documentTypeFileExtensionMismatch', message: `The .${p.ext} package must hold META-INF/reportPackage.json; it is missing.`, ref: SPEC + ' section 3.4', file: p.name });

  // Reports: files directly in reports/, or one document set per sub-folder.
  const dir = root + 'reports/', inside = all.filter(f => f.startsWith(dir)), isReport = (f: string) => isHtml(f) || /\.(xbrl|json)$/i.test(f);
  if (!inside.length) c.add({ code: 'rpe:missingReportsDirectory', message: `${p.name} has no "reports" folder inside its top folder; the report belongs there.`, ref: SPEC + ' section 3.6', file: p.name });
  else {
    const top = inside.filter(f => !f.slice(dir.length).includes('/') && isReport(f)), subs = new Map<string, string[]>(); let count = top.length;
    if (!count) { for (const f of inside) { const r = f.slice(dir.length).split('/'); if (r.length === 2 && isReport(f)) subs.set(r[0]!, [...subs.get(r[0]!) ?? [], f]); } count = subs.size; for (const [d, fs] of subs) if (fs.length > 1 && !fs.every(isHtml)) c.add({ code: 'rpe:multipleReportsInSubdirectory', message: `reports/${d} holds more than one report. Keep only the XHTML files of one report there.`, ref: SPEC + ' section 4.2', file: fs[0] }); }
    if (!count) c.add({ code: 'rpe:missingReport', message: 'The "reports" folder holds no report file (.xhtml or .html).', ref: SPEC + ' section 4.2', file: p.name });
    else if (type !== RPKG && count > 1) c.add({ code: 'rpe:multipleReports', message: `A package of this type holds one report; the "reports" folder holds ${count}: ${(top.length ? top : [...subs.keys()]).map(f => f.split('/').pop()).slice(0, 4).join(', ')}. Remove the others. A report made of several XHTML files goes in one sub-folder of "reports".`, ref: SPEC + ' section 4.2.1', file: (top[0] ?? [...subs.values()][0]![0])! });
    if (type === RPKG + '/xbri' && count === 1 && !(top[0] ?? '').match(/html?$/i) && !subs.size) c.add({ code: 'rpe:incorrectReportType', message: `${top[0]!.split('/').pop()} is not an XHTML report.`, ref: SPEC + ' section 4.2.1', file: top[0] });
  }

  // Taxonomy package
  const tax = (message: string, file = p.name) => c.add({ code: 'missingOrInvalidTaxonomyPackage', message, ref: 'RTS on ESEF Annex III paragraph 3; ESEF Reporting Manual G3.1.3', file }); const meta = root + 'META-INF/taxonomyPackage.xml';
  const nested = all.find(f => /^[^/]+\/.+\/META-INF\/taxonomyPackage\.xml$/.test(f));
  if (!p.packageMeta) tax(nested ? `The package folder is nested: META-INF must sit directly inside the top folder, but it is at ${nested.replace(/taxonomyPackage\.xml$/, '')}.` : 'META-INF/taxonomyPackage.xml is missing, so software cannot find the taxonomy of the company.');
  else {
    const r = p.packageMeta.root; if (p.packageMeta.errors.length) tax(`META-INF/taxonomyPackage.xml is not well-formed: ${p.packageMeta.errors[0]!.message}.`, meta);
    else if (r.local !== 'taxonomyPackage' || r.ns !== NS.tp) tax('META-INF/taxonomyPackage.xml is not a Taxonomy Package 1.0 description (wrong root element).', meta); else if (!r.child('identifier', NS.tp)?.text().trim()) tax('META-INF/taxonomyPackage.xml has no identifier.', meta);
    const cat = root + 'META-INF/catalog.xml'; if (p.catalog && (p.catalog.errors.length || p.catalog.root.local !== 'catalog' || p.catalog.root.ns !== NS.cat)) tax('META-INF/catalog.xml is not a valid catalogue of file locations.', cat);
    const from = new Set<string>(); for (const w of p.rewrites) { if (from.has(w.from)) tax(`META-INF/catalog.xml maps ${w.from} twice.`, cat); from.add(w.from); }
  }
} };
