// Does the site's own page agree with the repairs made to its export? node tools/web-check.ts <every nth act> <max> <year...>
// Takes articles that are exact only after repairs, reads the article body of the page at the same date, and compares all but spacing.
import { execFile } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { asPrinted, parseAkn } from '../src/akn.ts';
import { canon } from '../src/compare.ts';
import { BUILD_CUTOFF, Normattiva } from '../src/fetcher.ts';
import { pickArt, scoreAct } from '../src/score.ts';
import { decode } from '../src/xml.ts';
const [step, max, ...years] = process.argv.slice(2);
const n = new Normattiva({ dir: '.data/build', offline: true }); mkdirSync('.data/web', { recursive: true });
/** Only the article body is kept: the rest of the page may name later laws. */
const page = async (urn: string, art: string, date: string): Promise<string> => {
  if (date > BUILD_CUTOFF) throw new Error('after the cutoff');
  const f = `.data/web/${`${urn}~${art}@${date}`.replace(/[^\w.;-]/g, '_')}.txt`; if (existsSync(f)) return readFileSync(f, 'utf8');
  const u = `https://www.normattiva.it/uri-res/N2Ls?${urn}~art${art.replaceAll('-', '')}!vig=${date}`;
  const html = await new Promise<string>(r => execFile('curl', ['-sSL', '--retry', '4', '--retry-all-errors', '-m', '40', '--compressed', '-b', '.data/web/jar', '-c', '.data/web/jar', '-A', 'Mozilla/5.0 (compatible; law-engine-research)', u], { maxBuffer: 1 << 28 }, (_e, b) => r(b)));
  appendFileSync('.data/build/requests.log', `${new Date().toISOString()}\tweb\t${html.length}\t${u}\n`);
  const body = /<div[^>]*class="[^"]*bodyTesto[^"]*"[^>]*>([\s\S]*?)<div[^>]*(?:id="aggiornamenti|class="[^"]*(?:footer|art_aggiornamento))/.exec(html)?.[1] ?? '';
  const E: Record<string, string> = { agrave: "a'", egrave: "e'", igrave: "i'", ograve: "o'", ugrave: "u'", eacute: "e'", nbsp: ' ', laquo: '«', raquo: '»', deg: '°' };
  const t = decode(body.replace(/<[^>]+>/g, ' ').replace(/&(\w+);/g, (m, e: string) => E[e] ?? m)); if (t) writeFileSync(f, t); return t;
};
const tight = (s: string) => s.replace(/\(\(|\)\)/g, '').replace(/à/g, "a'").replace(/[èé]/g, "e'").replace(/ì/g, "i'").replace(/ò/g, "o'").replace(/ù/g, "u'").replace(/\s+/g, '');
let seen = 0, repaired = 0, printed = 0, neither = 0, row = 0;
out: for (const y of years) for (const l of readFileSync(`.data/build/acts-${y}.tsv`, 'utf8').split('\n')) {
  const [, urn, gu, code] = l.split('\t'); if (!code || row++ % +step!) continue;
  let units; try { units = (await scoreAct(n, { urn: urn!, gu: gu!, code })).units; } catch { continue; }
  let few = 0;
  for (const u of units) if (u.status === 'exact' && !u.printed && !u.annex && /^\d+(-\w+)?$/.test(u.article) && few++ < 2) {
    const o = pickArt(parseAkn(await n.akn(await n.resolve(u.target), u.date)), '', u.article); if (!o) continue;
    const mine = canon(o), bare = canon(asPrinted.get(o)?.()); if (/ABROGAT/.test(mine)) continue;
    const web = tight(await page(u.target, u.article, u.date)); if (!web) continue;
    seen++; const a = web.includes(tight(mine)), b = web.includes(tight(bare));
    if (a) repaired++; else if (b) printed++; else { neither++; if (process.env.SHOW) { const m = tight(mine); let k = m.length; while (k > 0 && !web.includes(m.slice(0, k))) k--; console.log(u.target, u.article, u.date, '|', m.slice(Math.max(0, k - 40), k + 30), '| web', web.slice(web.indexOf(m.slice(0, k)) + k - 20).slice(0, 60)); } }
    if (seen >= +max!) break out;
  }
}
console.log({ seen, pageAgreesWithRepairs: repaired, pageAgreesWithExportAsPrinted: printed, neither });
