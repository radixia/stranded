// Assemble the page: engine as plain JavaScript, page and data, into .data/page
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const out = '.data/page'; mkdirSync(`${out}/engine`, { recursive: true });
for (const f of ['directives', 'apply', 'structure', 'compare', 'cite', 'quotes', 'model', 'dates', 'novella'])
  writeFileSync(`${out}/engine/${f}.js`, stripTypeScriptTypes(readFileSync(`src/${f}.ts`, 'utf8')).replace(/from '\.\/(\w+)\.ts'/g, "from './$1.js'"));
copyFileSync('page/index.html', `${out}/index.html`);
const t: Record<string, number> = {}, why: Record<string, number> = {}, acts: { id: string; pack?: number }[] = [];
for (const f of readdirSync(out)) if (/^part-\d+\.json$/.test(f)) {
  const p = JSON.parse(readFileSync(`${out}/${f}`, 'utf8'));
  for (const [from, to] of [[p.totals, t], [p.why, why]]) for (const [k, v] of Object.entries(from as Record<string, number>)) if (typeof v === 'number') to[k] = (to[k] ?? 0) + v;
  acts.push(...p.acts);
}
// Acts travel in sixteen packs, so a page update is always the same short list of files.
mkdirSync(`${out}/packs`, { recursive: true });
const packs: [string, unknown][][] = Array.from({ length: 16 }, () => []), sizes = packs.map(() => 0);
for (const a of acts) {
  const body = readFileSync(`${out}/acts/${a.id}.json`, 'utf8'), k = sizes.indexOf(Math.min(...sizes));
  a.pack = k; sizes[k]! += body.length + 1; packs[k]!.push([a.id, JSON.parse(body)]);
}
packs.forEach((p, k) => writeFileSync(`${out}/packs/${k}.json`, JSON.stringify(Object.fromEntries(p))));
writeFileSync(`${out}/index.json`, JSON.stringify({ totals: t, acts }));
const page = JSON.parse(readFileSync('page/page.json', 'utf8'));
const pct = (a = 0, b = 1) => `${(Math.floor(1000 * a / b) / 10).toFixed(1)}%`;
page.nums = [
  [pct(t.exact, t.edits), `of ${t.edits} ordered edits give exactly the official text (goal 95%)`, 1],
  [pct(t.silent, t.edits), 'are wrong without a flag (goal under 0.5%)'],
  [pct(t.flagged, t.edits), 'are wrong or unread, and flagged for a person'],
  [String(t.acts), 'real acts read, all published before 2024'],
];
page.why = Object.entries(why).sort((a, b) => b[1] - a[1]).slice(0, 10);
writeFileSync(`${out}/page.json`, JSON.stringify(page));
