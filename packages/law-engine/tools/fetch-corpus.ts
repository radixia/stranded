// Download what scoring needs: node tools/fetch-corpus.ts <dir> <cutoff> <shard>/<shards> <year...>
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { addDays } from '../src/dates.ts';
import { MissingError, Normattiva } from '../src/fetcher.ts';
import { plan } from '../src/score.ts';
const [dir, cutoff, shard, ...years] = process.argv.slice(2) as [string, string, string, ...string[]];
const [me, of] = shard.split('/').map(Number) as [number, number];
const n = new Normattiva({ dir, cutoff, worker: `corpus${me}`, gapMs: 250 });
for (const y of years) {
  const f = `${dir}/acts-${y}.tsv`; if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const [i, urn, gu, code] = line.split('\t');
    if (!code || +i! % of !== me) continue;
    try {
      const p = plan(await n.original({ urn: urn!, gu: gu!, code }), gu!);
      const need = new Map<string, Set<string>>();
      for (const g of p.groups) if (g.last <= n.cutoff) {
        const s = need.get(g.urn) ?? new Set(); need.set(g.urn, s); s.add(addDays(g.first, -1)); s.add(g.last);
      }
      for (const [t, days] of need) for (const d of days) {
        try { await n.akn(await n.resolve(t), d); }
        catch (e) { if (!(e instanceof MissingError)) appendFileSync(`${dir}/failed.log`, `${t}\t${d}\t${e}\n`); }
      }
      appendFileSync(`${dir}/done-${me}.log`, `${urn}\t${p.groups.length}\t${need.size}\n`);
    } catch (e) { appendFileSync(`${dir}/failed.log`, `${urn}\t${e}\n`); }
  }
}
