// Builds the *builders'* corpus from filings.xbrl.org.
// Companies whose sha256(salt+LEI) falls in the sealed 30% are dropped before anything is written,
// so no builder process ever stores their names, metadata or reports.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const SEAL_SALT = 'annual-report/holdout/v1:';
export const isSealed = (lei: string) =>
  createHash('sha256').update(SEAL_SALT + lei.toUpperCase()).digest().readUInt32BE(0) % 100 < 30;

const BASE = 'https://filings.xbrl.org';
const DATA = process.env.AR_DATA ?? '/home/user/ar-data';
export function get(url: string, out?: string): Buffer {
  const args = ['-sSL', '--fail', '--connect-timeout', '8', '-m', '240', '--retry', '40', '--retry-all-errors', '--retry-delay', '1', url];
  if (out) args.push('-o', out);
  return execFileSync('curl', args, { maxBuffer: 1 << 29, stdio: ['ignore', 'pipe', 'ignore'] });
}
export interface Filing { id: string; lei: string; name?: string; country: string; periodEnd: string; added: string; errors: number; warnings: number; packageUrl: string; reportUrl?: string; sha256?: string }

export function fetchIndex(from: number, to: number, size = 200): { kept: Filing[]; sealed: number } {
  const kept: Filing[] = []; let sealed = 0;
  for (let p = from; p <= to; p++) {
    const j = JSON.parse(get(`${BASE}/api/filings?page%5Bsize%5D=${size}&page%5Bnumber%5D=${p}&include=entity&sort=-date_added`).toString());
    const ents = new Map<string, any>((j.included ?? []).map((e: any) => [e.id, e.attributes]));
    for (const f of j.data) {
      const a = f.attributes, ent = ents.get(f.relationships?.entity?.data?.id) ?? {};
      const lei = ent.identifier ?? String(a.fxo_id).slice(0, 20);
      if (isSealed(lei)) { sealed++; continue; }
      if (!a.package_url) continue;
      kept.push({ id: a.fxo_id, lei, name: ent.name, country: a.country, periodEnd: a.period_end, added: a.date_added, errors: a.error_count, warnings: a.warning_count, packageUrl: BASE + a.package_url, reportUrl: a.report_url ? BASE + a.report_url : undefined, sha256: a.sha256 });
    }
    process.stderr.write(`page ${p}: kept ${kept.length}, sealed ${sealed}, total ${j.meta?.count}\n`);
    writeFileSync(join(DATA, 'dev', `index-${from}.json`), JSON.stringify(kept, null, 1));
  }
  return { kept, sealed };
}
export function download(f: Filing): string {
  const dir = join(DATA, 'dev', 'packages'); mkdirSync(dir, { recursive: true });
  const out = join(dir, f.id + (f.packageUrl.endsWith('.xbri') ? '.xbri' : '.zip'));
  if (!existsSync(out) || statSync(out).size === 0) get(f.packageUrl, out);
  return out;
}
if (import.meta.main ?? process.argv[1]?.endsWith('corpus.ts')) {
  const [cmd, a, b] = process.argv.slice(2);
  if (cmd === 'index') fetchIndex(+a, +b);
  else if (cmd === 'get') { // get <indexfile> <n> [country,...]
    const idx: Filing[] = JSON.parse(readFileSync(a, 'utf8')); const cc = process.argv[5]?.split(',');
    let n = 0; for (const f of idx) { if (cc && !cc.includes(f.country)) continue; if (n >= +b) break; try { console.log(download(f)); n++; } catch { console.log('FAILED', f.id); } }
  } else console.error('corpus.ts index <fromPage> <toPage> | get <index.json> <n> [countries]');
}
