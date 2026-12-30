// Instructions behind the misses of one act: node tools/missed.ts <act urn>
import { officialEdits, parseAkn } from '../src/akn.ts';
import { readEdits } from '../src/directives.ts';
import { Normattiva } from '../src/fetcher.ts';
const n = new Normattiva({ dir: '.data/build', offline: true });
const k = await n.resolve(process.argv[2]!), x = await n.original(k), a = parseAkn(x), es = readEdits(a);
const mine = new Set(es.map(e => `${e.target?.urn}|${e.article}`));
for (const o of officialEdits(x)) if (!mine.has(`${o.toUrn}|${o.toArticle}`)) console.log('MISS', o.toUrn.slice(14), o.toArticle, '<-', o.note.slice(0, 200));
for (const e of es) if (!e.target || !e.article || !e.op) console.log('UNREAD', e.from.article, e.from.path, e.doubts.join(), e.target?.urn, '\n   ', e.clause.slice(0, 400));
