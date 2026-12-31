// Assemble the page: engine as plain JavaScript, page and data, into .data/page
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const out = '.data/page'; mkdirSync(`${out}/engine`, { recursive: true });
for (const f of ['directives', 'apply', 'structure', 'compare', 'cite', 'quotes', 'model', 'dates', 'novella', 'places', 'checks', 'refs', 'coverage', 'annex', 'annex-read', 'annex-rules', 'impact/approval'])
  writeFileSync(`${out}/engine/${f.replace('impact/', '')}.js`, stripTypeScriptTypes(readFileSync(`src/${f}.ts`, 'utf8')).replace(/from '\.\/([\w-]+)\.ts'/g, "from './$1.js'"));
copyFileSync('page/index.html', `${out}/index.html`);
const t: Record<string, number> = {}, why: Record<string, number> = {}, acts: { id: string; pack?: number }[] = [];
for (const f of readdirSync(out)) if (/^part-\d+\.json$/.test(f)) {
  const p = JSON.parse(readFileSync(`${out}/${f}`, 'utf8'));
  for (const [from, to] of [[p.totals, t], [p.why, why]]) for (const [k, v] of Object.entries(from as Record<string, number>)) if (typeof v === 'number') to[k] = (to[k] ?? 0) + v;
  acts.push(...p.acts);
}
// Acts travel in forty packs, so a page update is always the same short list of files.
mkdirSync(`${out}/packs`, { recursive: true });
type Shown = { before: string; mine: string; official?: string; edits: { clause: string }[] };
/** The page is for reading: clauses are cut where it cuts them, very long texts are shortened, and unread edits have no text to compare. */
const LONG = 5000;
const slim = (u: Shown): Shown => {
  const first = (a: string, b: string) => { let i = 0; while (i < a.length && a[i] === b[i]) i++; return i; };
  // Start a little before the first change, so that shortening never hides it.
  const at = Math.max(0, Math.min(first(u.before, u.mine), u.official === undefined ? Infinity : first(u.mine, u.official)) - 800);
  const cut = (t: string) => t.length > LONG ? `${at ? '[…] ' : ''}${t.slice(at, at + LONG)}${t.length > at + LONG ? ' [… shortened on this page]' : ''}` : t;
  const edits = u.edits.map(e => ({ ...e, clause: e.clause.slice(0, 701) }));
  if (!u.edits.length) { const { official: _, ...rest } = u; return { ...rest, before: '', mine: '', edits }; }
  return { ...u, before: cut(u.before), mine: cut(u.mine), ...(u.official === undefined ? {} : { official: cut(u.official) }), edits };
};
const packs: [string, unknown][][] = Array.from({ length: 40 }, () => []), sizes = packs.map(() => 0);
for (const a of acts) {
  const body = JSON.stringify((JSON.parse(readFileSync(`${out}/acts/${a.id}.json`, 'utf8')) as Shown[]).map(slim)), k = sizes.indexOf(Math.min(...sizes));
  a.pack = k; sizes[k]! += body.length + 1; packs[k]!.push([a.id, JSON.parse(body)]);
}
packs.forEach((p, k) => writeFileSync(`${out}/packs/${k}.json`, JSON.stringify(Object.fromEntries(p))));
writeFileSync(`${out}/index.json`, JSON.stringify({ totals: t, acts }));
const page = JSON.parse(readFileSync('page/page.json', 'utf8'));
const pct = (a = 0, b = 1) => `${(Math.floor(1000 * a / b) / 10).toFixed(1)}%`;
page.nums = [
  [pct(t.exact, t.edits), `of ${t.edits!.toLocaleString("en")} ordered edits give exactly the official text as Normattiva shows it (goal 95%)`, 1],
  ...(page.check ? [page.check] : []),
  [pct(t.level, t.edits), 'match once Normattiva\'s layout habits for new text, mostly a missing full stop, are set aside on both sides'],
  [pct(t.silent! + t.unseen!, t.edits), 'are wrong or missed without a flag (goal under 0.5%)'],
  [pct(t.flagged, t.edits), 'are not proved exact, and flagged for a person'],
  [pct(t.unproven, t.edits), 'are unproven and unflagged: the official text already had the change, so our date is in doubt'],
  [String(t.acts), 'real acts read, all published before 2024'],
];
page.why = Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 10);
writeFileSync(`${out}/page.json`, JSON.stringify(page));

// Client alerts, from tools/impact.ts --out .data/impact.json, on invented documents only.
if (existsSync('.data/impact.json')) {
  type Impact = { id: string; clauseId: string; documentId: string };
  const j = JSON.parse(readFileSync('.data/impact.json', 'utf8')) as { counts: unknown; documents: { id: string; invented: boolean }[]; alerts: unknown[]; suppressed: (Impact & { rule: string; why?: string; basis: { quote: string; actName: string; article: string } })[] };
  if (j.documents.some(d => !d.invented)) throw new Error('real client documents must not go on this page');
  writeFileSync(`${out}/clients.json`, JSON.stringify({ counts: j.counts, documents: j.documents.map(d => ({ ...d, clauses: undefined })), alerts: j.alerts,
    left: j.suppressed.map(s => ({ doc: s.documentId, clause: s.clauseId.split('#')[1], rule: s.rule, quote: s.basis.quote, law: s.basis.actName, article: s.basis.article })) }));
}
