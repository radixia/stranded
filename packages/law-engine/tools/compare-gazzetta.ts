// Edits read from the Gazzetta against those read from Normattiva, for the same acts:
//   node tools/compare-gazzetta.ts [--offline] [--every 20] [--from 0] [--out f.json] <year | year;number>...
// Set SHOW=n to print differences. Refuses 2020, the validation year.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseAkn } from '../src/akn.ts';
import { applyAll } from '../src/apply.ts';
import { canon, firstDiff } from '../src/compare.ts';
import { conversionOf, convert, eve, readConversion, type DecreeEdit } from '../src/conversion.ts';
import { addDays, entryIntoForce } from '../src/dates.ts';
import { readEdits, type Edit } from '../src/directives.ts';
import { CutoffError, MissingError, Normattiva, NotCachedError } from '../src/fetcher.ts';
import { Gazzetta } from '../src/gazzetta.ts';
import type { Act } from '../src/model.ts';
import { pickArt } from '../src/score.ts';

const args = process.argv.slice(2), opt = (n: string) => { const i = args.indexOf(n); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const every = +(opt('--every') ?? 20), from = +(opt('--from') ?? 0), out = opt('--out'), off = args.indexOf('--offline');
if (off >= 0) args.splice(off, 1);
const offline = off >= 0, nm = new Normattiva({ dir: '.data/build', offline, worker: 'gazzetta' }), gu = new Gazzetta({ dir: '.data/gazzetta', offline });
let show = +(process.env.SHOW ?? 0);

const key = (e: Edit) => JSON.stringify([e.from.article, e.target, e.article, e.path, e.op, e.effective, e.doubts]);
/** The same, with line breaks and spaces inside quoted law counted as equal. */
const words = (e: Edit) => key(e).replace(/(?:\\n|\s)+/g, ' ');
const where = (e: Edit) => JSON.stringify([e.from.article, e.target, e.article, e.path]);
/** Items of `a` without a partner in `b`. */
const minus = <T>(a: T[], b: T[], k: (t: T) => string) => {
  const n = new Map<string, number>(); for (const x of b) n.set(k(x), (n.get(k(x)) ?? 0) + 1);
  return a.filter(x => { const c = n.get(k(x)) ?? 0; if (c) n.set(k(x), c - 1); return !c; });
};
const bodyText = (a: Act) => new Map(a.articles.filter(x => !x.annex).map(x => [x.id, x.raw.join('').replace(/\s+/g, '')]));

/** Apply both readings to each target already downloaded, and compare the two results and the official text. */
async function outcome(a: Edit[], b: Edit[], act: Act, published: string) {
  const local = new Normattiva({ dir: '.data/build', offline: true, worker: 'gazzetta' });
  act.published ||= published;
  const s = entryIntoForce(act), base = s.effect ?? s.date, n = { applied: 0, appliedSame: 0, exactG: 0, exactN: 0 };
  const id = (e: Edit) => `${e.target?.urn}|${e.target?.annex}|${e.article}`;
  for (const k of new Set([...a, ...b].filter(e => e.target && e.article).map(id))) {
    const g = a.filter(e => id(e) === k), m = b.filter(e => id(e) === k), one = (g[0] ?? m[0])!;
    const days = [...g, ...m].map(e => e.effective && e.effective > s.date ? e.effective : base).sort();
    try {
      const t = await local.resolve(one.target!.urn);
      const at = async (d: string) => pickArt(parseAkn(await local.akn(t, d)), one.target!.annex, one.article!);
      const before = await at(addDays(days[0]!, -1)), after = await at(days[days.length - 1]!);
      const rg = canon(applyAll(before, g).article), rn = canon(applyAll(before, m).article), off = canon(after);
      n.applied++; if (rg === rn) n.appliedSame++; if (rg === off) n.exactG++; if (rn === off) n.exactN++;
      if (rg !== rn && show-- > 0) { const d = firstDiff(rg, rn)!; console.log(`   applied differs ${k} (${rg === off ? 'Gazzetta exact' : rn === off ? 'Normattiva exact' : 'neither exact'})\n      G ${d.mine}\n      N ${d.official}`); }
    } catch (e) { if (!(e instanceof NotCachedError || e instanceof MissingError || e instanceof CutoffError)) throw e; }
  }
  return n;
}

/** The changes to the decree-law, read from both sources, and the text of its articles after each reading. */
async function conversion(g: Act, m: Act, published: string) {
  const law = conversionOf(m), other = conversionOf(g);
  if (!law) return undefined;
  const a = law.amended && other ? readConversion(g, other.urn) : [], b = law.amended ? readConversion(m, law.urn) : [];
  const k = (d: DecreeEdit) => JSON.stringify([d.at, d.edit.article, d.edit.path, d.edit.op, d.edit.doubts]).replace(/(?:\\n|\s)+/g, ' ');
  const n = { decree: law.urn, same: other?.urn === law.urn && other.amended === law.amended, gazzetta: a.length, normattiva: b.length, agree: 0, articles: 0, articlesSame: 0, onlyG: minus(a, b, k), onlyN: minus(b, a, k) };
  n.agree = a.length - n.onlyG.length;
  try {
    const local = new Normattiva({ dir: '.data/build', offline: true, worker: 'gazzetta' }), d = await local.resolve(law.urn), first = parseAkn(await local.original(d));
    let prev: Act | undefined; try { prev = parseAkn(await local.akn(d, published)); } catch (e) { if (!(e instanceof MissingError || e instanceof NotCachedError)) throw e; }
    const text = (e: DecreeEdit[]) => new Map(convert(eve(prev, first), e).act.articles.map(x => [`${x.annex}|${x.id}`, canon(x)])), x = text(a), y = text(b);
    for (const id of new Set([...x.keys(), ...y.keys()])) { n.articles++; if (x.get(id) === y.get(id)) n.articlesSame++; }
  } catch (e) { if (!(e instanceof NotCachedError || e instanceof MissingError)) throw e; }
  return n;
}

const annexText = (a: Act) => a.articles.filter(x => x.annex).map(x => x.raw.join('')).join('').replace(/\s+/g, '');

const rows: { urn: string; gu: string; code: string }[] = [];
for (const a of args) {
  const [year, num] = a.split(';') as [string, string?];
  if (!['2021', '2022', '2023'].includes(year)) throw new Error(`${year}: only 2021-2023 may be compared`);
  const all = readFileSync(`.data/build/acts-${year}.tsv`, 'utf8').split('\n').map(l => l.split('\t')).filter(c => c[3] && c[2]! <= '2023-12-31');
  all.forEach((c, i) => { if (num ? c[0] === num : i % every === from) rows.push({ urn: c[1]!, gu: c[2]!, code: c[3]! }); });
}
const res = [], conv: NonNullable<Awaited<ReturnType<typeof conversion>>>[] = [];
for (const r of rows) {
  try {
    const official = parseAkn(await nm.original(r));
    const entry = (await Promise.all((await gu.issuesOn(r.gu)).map(i => gu.issue(i)))).flatMap(i => i.acts).find(e => e.code === r.code);
    if (!entry) { console.log(`${r.urn}\tNOT LISTED in the issue of ${r.gu}`); res.push({ ...r, listed: false }); continue; }
    const { act, doubts, pages } = await gu.act(entry);
    const a = readEdits(act), b = readEdits(official), onlyG = minus(a, b, key), onlyN = minus(b, a, key), sameWords = a.length - minus(a, b, words).length;
    const applied = await outcome(a, b, official, r.gu);
    const ta = bodyText(act), tb = bodyText(official), same = [...tb].filter(([id, t]) => ta.get(id) === t).length;
    const x = { urn: official.urn, listed: true, urnRight: entry.urn === official.urn, pages, gazzetta: a.length, normattiva: b.length,
      agree: a.length - onlyG.length, sameWords, ...applied, onlyG: onlyG.length, onlyN: onlyN.length, articles: tb.size, articlesG: ta.size, sameText: same, annex: annexText(official) ? 1 : 0, annexSame: annexText(official) && annexText(act) === annexText(official) ? 1 : 0, doubts };
    res.push(x);
    console.log(`${x.urn}\turn ${x.urnRight ? 'ok' : `WRONG ${entry.urn}`}\tedits G${x.gazzetta} N${x.normattiva} agree ${x.agree} words ${x.sameWords}\tapplied ${x.appliedSame}/${x.applied}\tarticles G${ta.size} N${tb.size} same text ${same}${x.annex ? ` annex ${x.annexSame ? 'same' : 'differs'}` : ''}\t${doubts.join('; ')}`);
    const c = await conversion(act, official, r.gu);
    if (c) {
      conv.push(c);
      console.log(`   converts ${c.decree} ${c.same ? 'same' : 'DIFFERS'}\tedits G${c.gazzetta} N${c.normattiva} agree ${c.agree}\tarticles the same ${c.articlesSame}/${c.articles}`);
      for (const [tag, xs] of [['G', c.onlyG], ['N', c.onlyN]] as const) for (const e of xs) if (show-- > 0) console.log(`   only ${tag} ${e.edit.article} ${JSON.stringify(e.at)}\n      ${JSON.stringify(e.edit.op)?.slice(0, 400)} ${e.edit.doubts}\n      ${e.edit.clause.slice(0, 200)}`);
    }
    const print = (tag: string, e: Edit) => { if (show-- > 0) console.log(`   ${tag} ${e.from.article} ${e.from.path} ${where(e)}\n      ${JSON.stringify(e.op)?.slice(0, 600)} ${e.effective ?? ''} ${e.doubts}\n      ${e.clause.slice(0, 300)}`); };
    for (const e of onlyG) {
      const j = onlyN.findIndex(o => where(o) === where(e) && o.op?.t === e.op?.t), o = j < 0 ? undefined : onlyN.splice(j, 1)[0];
      if (!o) { print('only G', e); continue; }
      const g = key(e), n = key(o); let i = 0; while (g[i] === n[i]) i++;
      if (show-- > 0) console.log(`   differs ${e.from.article} ${e.from.path} -> ${e.target?.urn} ${e.article} @${i}\n      G ${g.slice(Math.max(0, i - 60), i + 90)}\n      N ${n.slice(Math.max(0, i - 60), i + 90)}`);
    }
    onlyN.forEach(e => print('only N', e));
    if (process.env.TEXT) for (const [id, t] of tb) if (ta.get(id) !== t) { const g = ta.get(id) ?? ''; let i = 0; while (i < t.length && g[i] === t[i]) i++; console.log(`   text art. ${id} @${i}\n      G ${g.slice(Math.max(0, i - 40), i + 80)}\n      N ${t.slice(Math.max(0, i - 40), i + 80)}`); }
  } catch (e) { if (e instanceof NotCachedError || e instanceof MissingError) console.log(`${r.urn}\tskipped, not at Normattiva or not downloaded: ${e.message}`); else { console.log(`${r.urn}\tFAILED ${e}`); } }
}
const done = res.filter(x => 'agree' in x) as { agree: number; sameWords: number; applied: number; appliedSame: number; exactG: number; exactN: number; onlyG: number; onlyN: number; urnRight: boolean; articles: number; sameText: number; annex: number; annexSame: number; normattiva: number }[];
const sum = (f: (x: (typeof done)[0]) => number) => done.reduce((s, x) => s + f(x), 0);
console.log(JSON.stringify({ acts: done.length, actsWithEdits: done.filter(x => x.normattiva).length, notListed: res.filter(x => !x.listed).length, urnRight: done.filter(x => x.urnRight).length,
  actsIdentical: done.filter(x => !x.onlyG && !x.onlyN).length, edits: sum(x => x.normattiva), agree: sum(x => x.agree), sameWords: sum(x => x.sameWords), appliedArticles: sum(x => x.applied), appliedSame: sum(x => x.appliedSame),
  exactFromGazzetta: sum(x => x.exactG), exactFromNormattiva: sum(x => x.exactN), onlyGazzetta: sum(x => x.onlyG), onlyNormattiva: sum(x => x.onlyN),
  articles: sum(x => x.articles), sameText: sum(x => x.sameText), actsWithAnnex: sum(x => x.annex), annexSame: sum(x => x.annexSame) }));
if (conv.length) { const t = (k: 'gazzetta' | 'normattiva' | 'agree' | 'articles' | 'articlesSame') => conv.reduce((s, c) => s + c[k], 0);
  console.log(JSON.stringify({ conversions: conv.length, sameDecree: conv.filter(c => c.same).length, edits: t('normattiva'), editsGazzetta: t('gazzetta'), agree: t('agree'), articles: t('articles'), articlesSame: t('articlesSame') })); }
if (out) writeFileSync(out, JSON.stringify(res, null, 1));
