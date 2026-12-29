/** Opens an ESEF submission: .xbri/.zip report package, or a stand-alone .xhtml/.html. */
import { unzipSync } from 'fflate';
import { parseXml, type XDoc } from './xml.ts';
import { NS } from './ns.ts';
import { norm, resolveUri, type Store } from './dts.ts';

export interface PackageProblem { code: string; message: string; file?: string }
export interface ReportFile { path: string; bytes: Uint8Array }
export interface ReportSet { dir: string; files: ReportFile[] }
export interface ReportPackage {
  name: string; ext: string; container: 'zip' | 'file' | 'unreadable'; files: Map<string, Uint8Array>; root: string; topLevel: string[];
  packageMeta?: XDoc; catalog?: XDoc; rewrites: { from: string; to: string }[]; entryPoints: { name: string; hrefs: string[] }[]; reportPackageJson?: string;
  /** Each entry is one Inline XBRL Document Set (or one stand-alone XHTML). */
  reports: ReportSet[]; /** Name of the outer ZIP, when the filed package was found inside one. */ wrapper?: string; problems: PackageProblem[];
}
export const isHtml = (p: string) => /\.(xhtml|html|htm)$/i.test(p);
export const PKG = 'package:/';

export function openPackage(name: string, bytes: Uint8Array, siblings?: Map<string, Uint8Array>): ReportPackage {
  const ext = (/\.([^.\/]+)$/.exec(name)?.[1] ?? '').toLowerCase();
  const p: ReportPackage = { name, ext, container: 'zip', files: new Map(), root: '', topLevel: [], rewrites: [], entryPoints: [], reports: [], problems: [] };
  if (isHtml(name)) { p.container = 'file'; const n = name.split('/').pop()!; p.files.set(n, bytes); for (const [k, v] of siblings ?? []) p.files.set(k, v); p.reports.push({ dir: '', files: [{ path: n, bytes }] }); return p; }
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b)) { p.container = 'unreadable'; p.problems.push({ code: 'notAZip', message: `${name} is not a ZIP archive` }); return p; }
  try { for (const [k, v] of Object.entries(unzipSync(bytes))) if (!k.endsWith('/')) p.files.set(k.replace(/\\/g, '/'), v); } catch (e) { p.container = 'unreadable'; p.problems.push({ code: 'corruptZip', message: String(e) }); return p; }
  // National storage sites sometimes serve the filed package inside a wrapper ZIP, next to viewers or previews. The filed package is what counts.
  const own = [...p.files.keys()].some(f => /^[^/]+\/META-INF\//.test(f));
  for (const [f, b] of p.files) if (/\.xbri$/i.test(f) || !own && /\.zip$/i.test(f)) {
    const inner = openPackage(f.split('/').pop()!, b); if (inner.packageMeta && inner.reports.length) { inner.wrapper = name; return inner; } }
  const paths = [...p.files.keys()].filter(f => !/(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$)/.test(f)); p.topLevel = [...new Set(paths.map(f => f.split('/')[0]!))];
  const meta = paths.find(f => /^[^/]+\/META-INF\/taxonomyPackage\.xml$/.test(f)) ?? paths.find(f => /^[^/]+\/META-INF\//.test(f)) ?? paths.find(f => /^[^/]+\/reports\//.test(f));
  p.root = meta ? meta.split('/')[0]! + '/' : p.topLevel.length === 1 && paths.some(f => f.includes('/')) ? p.topLevel[0]! + '/' : '';
  const g = (x: string) => p.files.get(p.root + x); const xml = (x: string): XDoc | undefined => { const b = g(x); return b && parseXml(b, PKG + p.root + x); };
  p.packageMeta = xml('META-INF/taxonomyPackage.xml'); p.catalog = xml('META-INF/catalog.xml'); const j = g('META-INF/reportPackage.json'); if (j) p.reportPackageJson = new TextDecoder().decode(j);
  if (p.catalog) for (const r of p.catalog.root.find('rewriteURI')) p.rewrites.push({ from: norm(r.attr('uriStartString') ?? ''), to: resolveUri(PKG + encodePath(p.root) + 'META-INF/catalog.xml', r.attr('rewritePrefix') ?? '') });
  if (p.packageMeta) for (const e of p.packageMeta.root.find('entryPoint')) p.entryPoints.push({ name: e.child('name')?.text().trim() ?? '', hrefs: [...e.find('entryPointDocument')].map(x => x.attr('href') ?? '') });
  const inReports = paths.filter(f => f.startsWith(p.root + 'reports/') && isHtml(f)); const sets = new Map<string, ReportFile[]>();
  for (const f of inReports.sort()) { const rel = f.slice((p.root + 'reports/').length), d = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : `=${rel}`; const a = sets.get(d) ?? []; a.push({ path: f, bytes: p.files.get(f)! }); sets.set(d, a); }
  // Stand-alone XHTML with companions zipped without a reports/ folder.
  if (!sets.size) for (const f of paths.filter(isHtml)) sets.set(`=${f}`, [{ path: f, bytes: p.files.get(f)! }]);
  p.reports = [...sets].map(([dir, files]) => ({ dir, files })); return p;
}
const encodePath = (s: string) => s.split('/').map(encodeURIComponent).join('/');
export const pkgUri = (path: string) => PKG + encodePath(path);
export const pkgPath = (uri: string) => { try { return decodeURIComponent(uri.slice(PKG.length)); } catch { return uri.slice(PKG.length); } };

/** Longest catalogue prefix wins; anything else falls through to the base store. */
export function packageStore(p: ReportPackage, base?: Store): Store {
  const rw = [...p.rewrites].sort((a, b) => b.from.length - a.from.length);
  return { get(uri) { const at = (u: string) => u.startsWith(PKG) ? p.files.get(pkgPath(u)) : undefined; const r = rw.find(x => x.from && uri.startsWith(x.from)); return at(uri) ?? (r && at(r.to + uri.slice(r.from.length))) ?? base?.get(uri); } };
}
void NS;
