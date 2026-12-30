// How well instructions are read, before anything is applied: node tools/reading.ts [--show miss|unread|extra] <urn | year>...
// MISS: the editors list the article, the engine read nothing for it. EXTRA: read, but not listed by the editors.
import { readFileSync } from 'node:fs';
import { officialEdits, parseAkn } from '../src/akn.ts';
import { readEdits } from '../src/directives.ts';
import { MissingError, Normattiva, NotCachedError, type ActKey } from '../src/fetcher.ts';
const args = process.argv.slice(2); let show = '';
if (args[0] === '--show') { args.shift(); show = args.shift()!; }
const n = new Normattiva({ dir: '.data/build', offline: true }), keys: ActKey[] = [];
for (const a of args) if (/^\d{4}$/.test(a)) {
  for (const l of readFileSync(`.data/build/acts-${a}.tsv`, 'utf8').split('\n')) { const [, urn, gu, code] = l.split('\t'); if (code) keys.push({ urn: urn!, gu: gu!, code }); }
} else keys.push(await n.resolve(a));
const t = { acts: 0, listed: 0, read: 0, miss: 0, missWarned: 0, edits: 0, extra: 0, unread: 0 };
for (const k of keys) {
  let x: string;
  try { x = await n.original(k); } catch (e) { if (e instanceof NotCachedError || e instanceof MissingError) continue; throw e; }
  const act = parseAkn(x), es = readEdits(act), id = k.urn.split(':').slice(-2).join(':');
  const key = (u: string | undefined, a: string | undefined) => `${u}|${a}`;
  const mine = new Set(es.flatMap(e => e.op?.t === 'repealAct' || e.everywhere ? [key(e.target?.urn, '*')] : [key(e.target?.urn, e.article)]));
  const listed = new Map(officialEdits(x).map(o => [key(o.toUrn, o.toArticle), o]));
  t.acts++; t.edits += es.length;
  for (const [q, o] of listed) {
    if (/convertit|conversione/i.test(o.note) || !o.toArticle) continue;
    t.listed++;
    if (mine.has(q) || mine.has(key(o.toUrn, '*'))) { t.read++; continue; }
    t.miss++;
    // The instruction was seen, but not placed: a person is warned.
    const warned = es.some(e => e.doubts.length && (!e.target || !e.article || !e.op) && (!e.target || e.target.urn === o.toUrn));
    if (warned) t.missWarned++;
    if (show === 'miss') console.log(id, warned ? 'miss' : 'MISS', o.toUrn.slice(14), o.toArticle, '<-', o.note.slice(0, 200));
  }
  for (const e of es) {
    if (!e.target || !e.article && e.op?.t !== 'repealAct' && !e.everywhere || !e.op) {
      t.unread++;
      if (show === 'unread') console.log(id, 'UNREAD', e.from.article, e.from.path, e.doubts.join(), e.target?.urn.slice(14), e.article, '\n   ', e.clause.slice(0, 420));
    } else if (listed.size && e.op.t !== 'repealAct' && !e.everywhere && !listed.has(key(e.target.urn, e.article))) {
      t.extra++;
      if (show === 'extra') console.log(id, 'EXTRA', e.from.article, e.from.path, e.target.urn.slice(14), e.article, e.op.t, '\n   ', e.clause.slice(0, 300));
    }
  }
}
console.log(JSON.stringify(t));
