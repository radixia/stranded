// Assemble the page: engine as plain JavaScript, page and data, into .data/page
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
const out = '.data/page'; mkdirSync(`${out}/engine`, { recursive: true });
for (const f of ['directives', 'apply', 'structure', 'compare', 'cite', 'quotes', 'model', 'dates', 'novella'])
  writeFileSync(`${out}/engine/${f}.js`, stripTypeScriptTypes(readFileSync(`src/${f}.ts`, 'utf8')).replace(/from '\.\/(\w+)\.ts'/g, "from './$1.js'"));
copyFileSync('page/index.html', `${out}/index.html`); const t = JSON.parse(readFileSync(`${out}/index.json`, 'utf8')).totals, page = JSON.parse(readFileSync('page/page.json', 'utf8'));
const pct = (a: number, b: number) => `${(Math.floor(1000 * a / b) / 10).toFixed(1)}%`;
page.nums = [
  [pct(t.exact, t.edits), `of ${t.edits} ordered edits give exactly the official text (goal 95%)`, 1],
  [pct(t.silent, t.edits), 'are wrong without a flag (goal under 0.5%)'],
  [pct(t.flagged, t.edits), 'are wrong or unread, and flagged for a person'],
  [String(t.acts), 'real acts applied, all published before 2024'],
];
writeFileSync(`${out}/page.json`, JSON.stringify(page));
