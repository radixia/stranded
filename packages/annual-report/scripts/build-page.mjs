// Bundles the browser engine and gathers page data into $AR_DATA/page (never committed: it holds a real report and licensed labels).
import { build } from 'esbuild'; import { cpSync, mkdirSync, readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
const DATA = process.env.AR_DATA ?? '/home/user/ar-data', out = `${DATA}/page`; mkdirSync(`${out}/data`, { recursive: true });
await build({ entryPoints: ['src/worker.ts'], bundle: true, format: 'iife', target: 'es2022', outfile: `${out}/engine.js`, legalComments: 'none' });
for (const f of ['index.html', 'style.css', 'app.js', 'status.js']) cpSync(`page/${f}`, `${out}/${f}`);
for (const v of ['2025-03-27', '2024-03-27', '2022-03-24', '2021-03-24']) { const p = `${DATA}/base/${v}.json`; if (!existsSync(p)) continue; cpSync(p, `${out}/data/${v}.json`); for (const l of ['en', 'it']) { const j = JSON.parse(readFileSync(`${DATA}/base/${v}-ias1-${l}.json`, 'utf8')); writeFileSync(`${out}/data/${v}-labels-${l}.json`, JSON.stringify({ version: v, framework: 'ias1', lang: l, std: j.std })); } }
const demo = process.env.AR_DEMO; if (demo) { const f = readdirSync(`${DATA}/dev/packages`).find(x => x.includes(demo)); writeFileSync(`${out}/example.json`, `[\n${JSON.stringify({ name: 'example.zip', data: readFileSync(`${DATA}/dev/packages/${f}`).toString('base64') })}\n]`); }
