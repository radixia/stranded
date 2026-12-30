// Which repairs of the export does the site's own page confirm? node tools/web-check.ts <every nth act> <max articles> <year...>
// LIST=<file> gives the articles instead, one "urn<TAB>article<TAB>date" a line. SHOW=1 prints each case.
// Takes articles whose text changes when repaired, reads the article body of the page at the same date, a request at a time, and looks at each place.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { asPrinted, parseAkn } from '../src/akn.ts';
import { BUILD_CUTOFF, MissingError, Normattiva, NotCachedError, sleep } from '../src/fetcher.ts';
import type { Article, Node } from '../src/model.ts';
import { pickArt, scoreAct } from '../src/score.ts';
import { decode } from '../src/xml.ts';
const [step, max, ...years] = process.argv.slice(2);
const n = new Normattiva({ dir: '.data/build', offline: true }); mkdirSync('.data/web', { recursive: true });
/** Only the article body is kept: the rest of the page may name later laws. */
const page = async (urn: string, art: string, date: string): Promise<string> => {
  if (date > BUILD_CUTOFF) throw new Error('after the cutoff');
  const f = `.data/web/${`${urn}~${art}@${date}`.replace(/[^\w.;-]/g, '_')}.txt`; if (existsSync(f)) return readFileSync(f, 'utf8');
  const u = `https://www.normattiva.it/uri-res/N2Ls?${urn}~art${art.replaceAll('-', '')}!vig=${date}`;
  await sleep(1500);
  const html = await new Promise<string>(r => execFile('curl', ['-sSL', '--retry', '4', '--retry-all-errors', '-m', '40', '--compressed', '-b', '.data/web/jar', '-c', '.data/web/jar', '-A', 'Mozilla/5.0 (compatible; law-engine-research)', u], { maxBuffer: 1 << 28 }, (_e, b) => r(b)));
  appendFileSync('.data/build/requests.log', `${new Date().toISOString()}\tweb\t${html.length}\t${u}\n`);
  const body = /<div[^>]*class="[^"]*bodyTesto[^"]*"[^>]*>([\s\S]*?)<div[^>]*(?:id="aggiornamenti|class="[^"]*(?:footer|art_aggiornamento))/.exec(html)?.[1] ?? '';
  const E: Record<string, string> = { agrave: "a'", egrave: "e'", igrave: "i'", ograve: "o'", ugrave: "u'", eacute: "e'", nbsp: ' ', laquo: '«', raquo: '»', deg: '°' };
  const t = decode(body.replace(/<[^>]+>/g, ' ').replace(/&(\w+);/g, (m, e: string) => E[e] ?? m)); if (t) writeFileSync(f, t); return t;
};
const tight = (s: string) => s.replace(/\(\(|\)\)/g, '').replace(/à/g, "a'").replace(/[èé]/g, "e'").replace(/ì/g, "i'").replace(/ò/g, "o'").replace(/ù/g, "u'").replace(/\s+/g, '');
type Case = { kind: string; needle: string; fixed: string; raw: string };
const rows = (a: Article) => { const out: { s: string; head: boolean }[] = []; const walk = (x: Node) => { out.push({ s: `${x.label} ${x.text}`.trim(), head: x.kind === 'rubric' }); x.kids.forEach(walk); if (x.tail) out.push({ s: x.tail, head: false }); }; a.nodes.forEach(walk); return out; };
const bare = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '');
/** Places where the repaired text and the export differ. */
function cases(o: Article, p: Article, forgotten: string[]): Case[] {
  const mine = rows(o), out: Case[] = [], had = new Map(rows(p).map(t => [bare(t.s), t]));
  for (const f of forgotten) if (bare(f).length > 12) out.push({ kind: "unita' dimenticata", needle: tight(f).replace(/[.;:,]+$/, '').slice(-60), fixed: '', raw: f.slice(0, 60) });
  for (const m of mine) {
    const t = had.get(bare(m.s)), raw = m.s.slice(-60); if (!t) continue;
    const a = tight(m.s), b = tight(t.s); if (a === b) continue;
    if (m.head && b.endsWith('.') && !a.endsWith('.')) out.push({ kind: 'rubrica: ").", punto tolto', needle: b.slice(-121, -1), fixed: '', raw });
    if (m.head && a[0] === '(' && b[0] !== '(') out.push({ kind: 'rubrica: parentesi rimessa', needle: b.slice(0, 40), fixed: '(', raw: t.s.slice(0, 60) });
    if (!m.head && a.length === b.length + 1 && a.startsWith(b)) out.push({ kind: `fine: "${a.slice(-1)}" rimesso${forgotten.some(f => bare(f) === bare(m.s)) ? " dopo un'unita' dimenticata" : ''}`, needle: b.slice(-120), fixed: a.slice(-1), raw });
  }
  return out;
}
const table = new Map<string, { repair: number; export: number; absent: number; arts: Set<string> }>();
const note = (kind: string, how: 'repair' | 'export' | 'absent', art: string) => { const t = table.get(kind) ?? { repair: 0, export: 0, absent: 0, arts: new Set() }; t[how]++; t.arts.add(art); table.set(kind, t); };
let seen = 0, empty = 0, row = 0; const done = new Set<string>();
async function check(target: string, id: string, date: string) {
  const key = `${target}~${id}@${date}`; if (done.has(key) || !/^\d+(-\w+)?$/.test(id)) return false;
  let act; try { act = parseAkn(await n.akn(await n.resolve(target), date), new Set([id])); } catch (e) { if (e instanceof MissingError || e instanceof NotCachedError) return false; throw e; }
  const o = pickArt(act, '', id), p = o && asPrinted.get(o)?.(); if (!o || !p) return false;
  const cs = cases(o, p.article, p.forgotten); if (!cs.length) return false;
  done.add(key); const web = tight(await page(target, id, date)); if (!web) { empty++; return false; }
  seen++;
  // The page of a very long article holds only its first part.
  const whole = web.length > tight(rows(p.article).map(x => x.s).join('')).length * 0.9;
  for (const c of cs) {
    const i = web.lastIndexOf(c.needle); let how: 'repair' | 'export' | 'absent';
    if (c.kind.startsWith('unita')) how = i >= 0 ? 'repair' : whole ? 'export' : 'absent';
    else if (i < 0) how = 'absent';
    else if (c.kind.startsWith('rubrica: "')) how = web[i + c.needle.length] === '.' ? 'export' : 'repair';
    else if (c.fixed === '(') how = web[i - 1] === '(' ? 'repair' : 'export';
    else how = web[i + c.needle.length] === c.fixed ? 'repair' : 'export';
    note(c.kind, how, key); if (process.env.SHOW) console.log(how, '|', c.kind, '|', key, '|', c.raw);
  }
  return true;
}
if (process.env.LIST) { for (const l of readFileSync(process.env.LIST, 'utf8').split('\n')) { const [t, a, d] = l.split('\t'); if (d && seen < +max!) await check(t!, a!, d); } }
else out: for (const y of years) for (const l of readFileSync(`.data/build/acts-${y}.tsv`, 'utf8').split('\n')) {
  const [, urn, gu, code] = l.split('\t'); if (!code || row++ % +step!) continue;
  let units; try { units = (await scoreAct(n, { urn: urn!, gu: gu!, code })).units; } catch { continue; }
  let few = 0;
  for (const u of units) if (few < 2 && u.status !== 'unscorable' && u.status !== 'missed' && !u.annex) { if (await check(u.target, u.article, u.date)) few++; if (seen >= +max!) break out; }
}
console.log({ articles: seen, empty }); console.table([...table].map(([k, v]) => ({ repair: k, 'page agrees with the repair': v.repair, 'page agrees with the export': v.export, 'place not found': v.absent, articles: v.arts.size })));
