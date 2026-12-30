// Download what scoring needs: node tools/fetch-corpus.ts <dir> <cutoff> <shard>/<shards> <year...>
// ONLY=decree limits it to decree-laws and the laws that convert them.
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { parseAkn } from '../src/akn.ts';
import { conversionOf } from '../src/conversion.ts';
import { MissingError, Normattiva } from '../src/fetcher.ts';
import { needs } from '../src/score.ts';
const [dir, cutoff, shard, ...years] = process.argv.slice(2) as [string, string, string, ...string[]];
const [me, of] = shard.split('/').map(Number) as [number, number];
const n = new Normattiva({ dir, cutoff, worker: `corpus${process.env.ONLY ?? ''}${me}`, gapMs: 250 });
for (const y of years) {
  const f = `${dir}/acts-${y}.tsv`; if (!existsSync(f)) continue;
  for (const line of readFileSync(f, 'utf8').split('\n')) {
    const [i, urn, gu, code] = line.split('\t');
    if (!code || +i! % of !== me) continue;
    try {
      const key = { urn: urn!, gu: gu!, code };
      if (process.env.ONLY === 'decree') { const a = parseAkn(await n.original(key)); if (!/decreto\.legge/.test(a.urn) && !conversionOf(a)) continue; }
      const list = await needs(n, key);
      for (const { urn: t, date } of list) {
        try { await n.akn(await n.resolve(t), date); }
        catch (e) { if (!(e instanceof MissingError)) appendFileSync(`${dir}/failed.log`, `${t}\t${date}\t${e}\n`); }
      }
      appendFileSync(`${dir}/done-${process.env.ONLY ?? ''}${me}.log`, `${urn}\t${list.length}\n`);
    } catch (e) { appendFileSync(`${dir}/failed.log`, `${urn}\t${e}\n`); }
  }
}
