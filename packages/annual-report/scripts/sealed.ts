// Sealed test: method only. The store (AR_SEALED) holds the reports; this file must never name one.
//   sealed.ts check                 engine crash count and total seconds
//   sealed.ts tag [--again "why"]   tagging score; a second look leaks the test, so it needs the lead's reason
//   sealed.ts strip-selftest        invented page only: proves that stripping leaves no tag behind
// Prints totals only. Every run is written to <store>/runs.log before it starts.
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { check } from '../src/engine.ts';
import { nodeBases } from './node-bases.ts';
import { openPackage, packageStore, pkgUri } from '../src/package.ts';
import { parseXml, type XDoc } from '../src/xml.ts';
import { extract, type Fact } from '../src/ixbrl.ts';
import { Dts, norm } from '../src/dts.ts';
import { applyBase } from '../src/base.ts';

const IX = /^http:\/\/www\.xbrl\.org\/(2013|2008)\/inlineXBRL$/;
const say = (s: string) => process.stdout.write(s + '\n');

/* ---------- stripping ---------- */
export interface Stripped { text: string; /** source offset of an ix element -> its content range in `text` */ range: Map<number, [number, number]> }
const attrRe = /\s+([^\s=\/>]+)(?:\s*=\s*("[^"]*"|'[^']*'))?/g;
/** Removes ix:header with everything in it, every other ix tag (content stays), XBRL namespaces, comments, and ids or attributes that could name a fact. */
export function stripTags(src: string): Stripped {
  const prefixes = new Set<string>(); let ixDefault = false;
  for (const m of src.matchAll(/xmlns(?::([\w.-]+))?\s*=\s*["']([^"']*)["']/g)) if (IX.test(m[2]!)) { if (m[1]) prefixes.add(m[1]); else ixDefault = true; }
  if (ixDefault) throw new Error('ix is the default namespace');
  const linked = new Set([...src.matchAll(/\bhref\s*=\s*["']#([^"']+)["']/g)].map(m => m[1]!));
  const out: string[] = []; let len = 0; const put = (s: string) => { if (s) { out.push(s); len += s.length; } };
  const range = new Map<number, [number, number]>(), open: number[] = []; let header = 0, i = 0; const n = src.length;
  while (i < n) {
    const lt = src.indexOf('<', i); if (lt < 0) { if (!header) put(src.slice(i)); break; }
    if (!header) put(src.slice(i, lt));
    if (src.startsWith('<!--', lt)) { const e = src.indexOf('-->', lt + 4); i = e < 0 ? n : e + 3; continue; }
    if (src.startsWith('<![CDATA[', lt)) { const e = src.indexOf(']]>', lt + 9), z = e < 0 ? n : e + 3; if (!header) put(src.slice(lt, z)); i = z; continue; }
    let k = lt + 1; for (let q = ''; k < n; k++) { const c = src[k]!; if (q) { if (c === q) q = ''; } else if (c === '"' || c === "'") q = c; else if (c === '>') break; }
    const tag = src.slice(lt, k + 1); i = k + 1; const m = /^<(\/?)(?:([\w.-]+):)?([\w.-]+)/.exec(tag);
    if (!m) { if (!header) put(tag); continue; }
    const close = m[1] === '/', self = tag.endsWith('/>');
    if (m[2] !== undefined && prefixes.has(m[2])) {
      if (m[3] === 'header') { if (close) header--; else if (!self) header++; continue; }
      if (header) continue;
      if (close) { const s = open.pop(); if (s !== undefined) range.get(s)![1] = len; } else { range.set(lt, [len, len]); if (!self) open.push(lt); }
      continue;
    }
    if (header) continue;
    if (close) { put(tag); continue; }
    put(m[0] + tag.slice(m[0].length, self ? -2 : -1).replace(attrRe, (a, name: string, v?: string) => {
      if (name.startsWith('xmlns:')) return /w3\.org/.test(v ?? '') ? a : '';
      if (name === 'id' || name === 'name') return linked.has((v ?? '').slice(1, -1)) ? a : '';
      if (name.startsWith('data-') || name === 'title' || (name.includes(':') && !/^(xml|xlink):/.test(name))) return '';
      if (name === 'style') return a.replace(/-[\w-]*(ix|xbrl)[\w-]*\s*:[^;"']*;?/gi, '');
      if (name === 'class') return a.replace(/[^\s"']*(ix-|ixbrl|xbrl|ifrs)[^\s"']*/gi, '');
      return a;
    }) + (self ? '/>' : '>'));
  }
  return { text: out.join(''), range };
}

/* ---------- the thin interface to the tagger ---------- */
export interface Proposed {
  /** index of the stripped document, and the source range there of the element or text that holds the number */
  file: number; pos: number; end: number;
  /** number as displayed; tells two numbers in one element apart */ shown?: string;
  /** "namespace#local" of a standard concept; for an extension, any key */ concept: string; extension?: boolean; /** wider standard anchor of an extension */ anchor?: string;
  instant?: string; start?: string; end_?: string; dims?: Record<string, string>; negated?: boolean; scale?: number; /** full value, sign and scale applied */ value?: number;
}
export type Tagger = (docs: XDoc[]) => Proposed[] | Promise<Proposed[]>;
/** Expected export: src/tagger/index.ts or src/tagger.ts, `tagForScore(docs)` in the form above. */
async function loadTagger(): Promise<Tagger | undefined> {
  for (const p of ['../src/tagger/score.ts', '../src/tagger/index.ts', '../src/tagger.ts']) { const u = new URL(p, import.meta.url); if (!existsSync(u)) continue; const m = await import(u.href) as Record<string, unknown>; if (typeof m.tagForScore === 'function') return m.tagForScore as Tagger; }
  return undefined;
}

/* ---------- comparison ---------- */
const isStd = (k: string) => /esma\.europa\.eu|xbrl\.ifrs\.org|ifrs\.org\/taxonomy/.test(k);
const digits = (s: string) => s.replace(/\D/g, '').replace(/^0+(?=\d)/, '');
/** An extension member or axis has no name the tagger could know: it only has to be one too. */
const dimKey = (d: Record<string, string> = {}) => Object.entries(d).map(([a, m]) => `${isStd(a) ? a : 'ext'}=${isStd(m) ? m : 'ext'}`).sort().join('|');
const near = (a: number, b: number) => a === b || Math.abs(a - b) <= 1e-9 * Math.max(Math.abs(a), Math.abs(b));
interface Tot { filed: number; proposed: number; concept: number; std: number; stdOk: number; ext: number; extOk: number; extAnchor: number; kindOk: number; period: number; sign: number; scale: number; value: number; dims: number; full: number; extra: number; text: number; textOk: number; reports: number }
const zero = (): Tot => ({ filed: 0, proposed: 0, concept: 0, std: 0, stdOk: 0, ext: 0, extOk: 0, extAnchor: 0, kindOk: 0, period: 0, sign: 0, scale: 0, value: 0, dims: 0, full: 0, extra: 0, text: 0, textOk: 0, reports: 0 });
const pc = (a: number, b: number) => b ? `${(100 * a / b).toFixed(1)}% (${a}/${b})` : 'n/a';

const local = (k: string) => k.slice(k.lastIndexOf('#') + 1);
interface Option { concept: string; extension: boolean; period: string; dims: string[]; negated: boolean; scale: number; value?: number }
const showP = (i?: string, s?: string, e?: string) => i ?? `${s} to ${e}`;
const showD = (d: Record<string, string> = {}) => Object.entries(d).map(([a, m]) => `${local(a)} = ${isStd(m) ? local(m) : 'own member'}`).sort();
const excerpt = (t: string, a: number, b: number) => { const plain = (x: string) => x.replace(/<(style|script)[\s\S]*?<\/\1>/gi, ' ').replace(/^[^<]*>/, '').replace(/<[^>]*$/, '').replace(/<[^>]+>/g, ' ').replace(/data:[^\s]+/g, '').replace(/\s+/g, ' '); return `${plain(t.slice(Math.max(0, a - 6000), a)).slice(-500)} [[${plain(t.slice(a, b)).trim()}]] ${plain(t.slice(b, b + 3000)).slice(0, 200)}`; };

interface Item { excerpt: string; a: Option; b: Option }
export function score(filed: Fact[], strip: Stripped[], props: Proposed[], anchors: Map<string, string[]>, T: Tot, diffs: { excerpt: string; filed: Option; ours: Option }[]) {
  const used = new Set<Proposed>(), byFile = strip.map((_, i) => props.filter(p => p.file === i).sort((a, b) => a.pos - b.pos));
  const longest = byFile.map(ps => ps.reduce((m, p) => Math.max(m, p.end - p.pos), 0));
  const over = (file: number, s: number, e: number): Proposed[] => { const ps = byFile[file]!; let lo = 0, hi = ps.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ps[m]!.pos < s - longest[file]!) lo = m + 1; else hi = m; } const r: Proposed[] = []; for (; lo < ps.length && ps[lo]!.pos < Math.max(e, s + 1); lo++) if (ps[lo]!.end > s) r.push(ps[lo]!); return r; };
  const numeric = filed.filter(f => f.kind === 'nonFraction' && !f.hidden && !f.nil && f.num !== undefined && strip[f.file]!.range.has(f.el.pos));
  // One number can carry several facts: each proposal is used once, best concept match first.
  const cand = numeric.map(f => { const [s, e] = strip[f.file]!.range.get(f.el.pos)!; return { f, s, e, c: over(f.file, s, e).filter(p => p.shown === undefined || digits(p.shown) === digits(f.shown)) }; });
  const pick = new Map<Fact, Proposed>();
  for (const exact of [true, false]) for (const { f, c } of cand) { if (pick.has(f)) continue; const p = c.find(x => !used.has(x) && (!exact || x.concept === f.key)); if (p) { used.add(p); pick.set(f, p); } }
  for (const { f, s, e } of cand) {
    const std = isStd(f.key), p = pick.get(f); T.filed++; if (std) T.std++; else T.ext++; if (!p) continue; T.proposed++;
    const pExt = p.extension ?? !isStd(p.concept), kind = pExt === !std, concept = std ? !pExt && p.concept === f.key : pExt;
    const period = f.ctx?.instant ? p.instant === f.ctx.instant : p.start === f.ctx?.start && p.end_ === f.ctx?.end, zeroV = f.num === 0;
    const sign = zeroV || !!p.negated === f.negated, scale = zeroV || (p.scale ?? 0) === f.scale, value = p.value !== undefined && near(p.value, f.num!), dims = dimKey(p.dims) === dimKey({ ...f.ctx?.dims, ...f.ctx?.typed });
    if (kind) T.kindOk++; if (concept) { T.concept++; if (std) T.stdOk++; else { T.extOk++; if (p.anchor && anchors.get(f.key)?.includes(p.anchor)) T.extAnchor++; } }
    if (period) T.period++; if (sign) T.sign++; if (scale) T.scale++; if (value) T.value++; if (dims) T.dims++;
    if (concept && period && value && dims) T.full++;
    else diffs.push({ excerpt: excerpt(strip[f.file]!.text, s, e), filed: { concept: local(f.key), extension: !std, period: showP(f.ctx?.instant, f.ctx?.start, f.ctx?.end), dims: showD({ ...f.ctx?.dims, ...f.ctx?.typed }), negated: f.negated, scale: f.scale, value: f.num }, ours: { concept: local(p.concept), extension: pExt, period: showP(p.instant, p.start, p.end_), dims: showD(p.dims), negated: !!p.negated, scale: p.scale ?? 0, value: p.value } });
  }
  for (const f of filed) if (f.kind === 'nonNumeric' && !f.hidden && strip[f.file]!.range.has(f.el.pos)) { const [s, e] = strip[f.file]!.range.get(f.el.pos)!; T.text++; const hit = over(f.file, s, e).filter(p => p.concept === f.key); if (hit.length) { T.textOk++; for (const h of hit) used.add(h); } }
  T.extra += props.filter(p => !used.has(p)).length; T.reports++;
}
function show(name: string, t: Tot) {
  say(`${name}: ${t.reports} reports, ${t.filed} filed numbers`);
  say(`  coverage         ${pc(t.proposed, t.filed)}  left untagged ${t.filed - t.proposed}  proposed but not in the filing ${t.extra}`);
  say(`  concept          ${pc(t.concept, t.proposed)} of proposed, ${pc(t.concept, t.filed)} of all`);
  say(`  standard concept ${pc(t.stdOk, t.std)}   extension recognised ${pc(t.extOk, t.ext)}, with the filed anchor ${pc(t.extAnchor, t.ext)}   standard/extension decision ${pc(t.kindOk, t.proposed)}`);
  say(`  period ${pc(t.period, t.proposed)}  sign ${pc(t.sign, t.proposed)}  scale ${pc(t.scale, t.proposed)}  value ${pc(t.value, t.proposed)}  dimensions ${pc(t.dims, t.proposed)}`);
  say(`  everything right ${pc(t.full, t.filed)} of all   text facts found ${pc(t.textOk, t.text)}`);
}

/* ---------- runs ---------- */
const store = () => { const s = process.env.AR_SEALED; if (!s || !existsSync(join(s, 'packages'))) throw new Error('store'); return s; };
const files = (s: string) => readdirSync(join(s, 'packages')).filter(f => /\.(zip|xbri)$/i.test(f)).sort();
const note = (s: string, o: object) => appendFileSync(join(s, 'runs.log'), JSON.stringify({ at: new Date().toISOString(), ...o }) + '\n', { mode: 0o600 });
/** Product code must not be able to print a report's text. */
const mute = () => { for (const k of ['log', 'info', 'warn', 'error', 'debug', 'trace', 'dir', 'table'] as const) console[k] = () => {}; };
const errText = (e: unknown) => String((e as Error)?.stack ?? e).slice(0, 2000);

function runCheck(s: string) {
  const fs = files(s); note(s, { run: 'check', reports: fs.length }); let threw = 0, rules = 0, reportsHit = 0; const t0 = Date.now();
  for (const f of fs) {
    try { const r = check(f, readFileSync(join(s, 'packages', f)), nodeBases); const bad = r.log.events.filter(e => e.type === 'RuleFailed'); rules += bad.length; if (bad.length) { reportsHit++; note(s, { crash: f, events: bad }); } } catch (e) { threw++; note(s, { crash: f, error: errText(e) }); }
  }
  const o = { reports: fs.length, crashed: threw, ruleSetCrashes: rules, reportsWithARuleSetCrash: reportsHit, seconds: Math.round((Date.now() - t0) / 1000) }; note(s, { result: 'check', ...o });
  say(`check: ${o.reports} reports, ${o.crashed} crashed, ${o.ruleSetCrashes} rule-set crashes in ${o.reportsWithARuleSetCrash} reports, ${o.seconds} s`);
}

async function runTag(s: string, again: string | undefined) {
  const log = join(s, 'runs.log'), before = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(l => l.includes('"run":"tag"')).length : 0;
  if (before && !again) { say(`tag: already run ${before} time(s). Another look leaks the test; the lead must ask, then use --again "reason".`); process.exitCode = 2; return; }
  const tagger = await loadTagger(); if (!tagger) { say('tag: no tagger yet (tagForScore is not exported). Nothing was run.'); process.exitCode = 3; return; }
  const fs = files(s), look = before + 1; note(s, { run: 'tag', look, reason: again, reports: fs.length });
  const T = zero(), langs = new Map<string, Tot>(), diffs: { excerpt: string; filed: Option; ours: Option; report: string }[] = []; let crashed = 0, unread = 0; const t0 = Date.now();
  for (const name of fs) {
    let filed: Fact[], strips: Stripped[], docs: XDoc[], lang: string, clean: XDoc[]; const anchors = new Map<string, string[]>();
    try {
      const pkg = openPackage(name, readFileSync(join(s, 'packages', name))); docs = (pkg.reports[0]?.files ?? []).map(f => parseXml(f.bytes, pkgUri(f.path)));
      const inst = extract(docs); filed = inst.facts; if (!filed.length) throw new Error('no facts');
      lang = (docs[0]!.root.lang() ?? filed.find(f => f.lang)?.lang ?? '??').slice(0, 2).toLowerCase();
      const dts = new Dts(packageStore(pkg, nodeBases.store)); const ext = [...pkg.files].filter(([p]) => p.endsWith('.xsd')).map(([, b]) => new TextDecoder().decode(b)).join('\n'); const v = nodeBases.versions.find(x => ext.includes(`/${x}/`)), base = v ? nodeBases.load(v) : undefined; if (base) applyBase(dts, base);
      for (const r of [...inst.schemaRefs, ...inst.linkbaseRefs]) dts.load(norm(new URL(r.href, docs[r.file]!.uri).href).split('#')[0]!);
      for (const [from, to] of dts.rels('http://www.esma.europa.eu/xbrl/esef/arcrole/wider-narrower').map(a => [a.from, a.to] as const)) for (const [a, b] of [[from, to], [to, from]] as const) if (!isStd(a) && isStd(b)) anchors.set(a, [...anchors.get(a) ?? [], b]);
      strips = docs.map(d => stripTags(d.source)); clean = strips.map((x, i) => parseXml(new TextEncoder().encode(x.text.replace(/^(\s*<\?xml[^>]*encoding\s*=\s*["'])[\w.-]+/, '$1utf-8')), `package:/document-${i}.xhtml`));
      // A tag that survives would make the score worthless.
      if (clean.some(d => [...d.root.walk()].some(e => IX.test(e.ns) || e.attr('contextRef') !== undefined))) throw new Error('strip left tags');
    } catch (e) { unread++; note(s, { unread: name, error: errText(e) }); continue; }
    try {
      // The encoding rewrite and the parser's own decoding may move offsets by a constant at the head of the file only.
      const shift = clean.map((d, i) => d.source.length - strips[i]!.text.length); const props = (await tagger(clean)).map(p => ({ ...p, pos: p.pos - shift[p.file]!, end: p.end - shift[p.file]! }));
      const L = langs.get(lang) ?? zero(); langs.set(lang, L); const mine: { excerpt: string; filed: Option; ours: Option }[] = []; const one = zero(); score(filed, strips, props, anchors, one, mine);
      for (const k of Object.keys(one) as (keyof Tot)[]) { T[k] += one[k]; L[k] += one[k]; }
      for (const d of mine) diffs.push({ ...d, report: name });
    } catch (e) { crashed++; note(s, { taggerCrash: name, error: errText(e) }); }
  }
  say(`tag, look ${look}: ${fs.length} reports, ${unread} unreadable, tagger crashed on ${crashed}, ${Math.round((Date.now() - t0) / 1000)} s`); show('all', T);
  let small = 0; for (const [l, t] of [...langs].sort((a, b) => b[1].reports - a[1].reports)) if (t.reports >= 10) show(`language ${l}`, t); else small += t.reports; if (small) say(`languages with fewer than 10 reports: ${small} reports, included in "all" only`);
  note(s, { result: 'tag', look, totals: T }); say(`judgement file: ${judge(s, look, diffs)} differences drawn from ${diffs.length}`);
}
/** Blinded: which option is the filed one is written only to the key. Same number of draws per report, so that long reports do not dominate. */
function judge(s: string, look: number, all: { excerpt: string; filed: Option; ours: Option; report: string }[]): number {
  const max = +(process.env.AR_JUDGE_MAX ?? 400), pools = new Map<string, typeof all>(); for (const d of all) { const p = pools.get(d.report); if (p) p.push(d); else pools.set(d.report, [d]); }
  const got: typeof all = []; while (got.length < max && pools.size) for (const [k, p] of pools) { if (got.length >= max) break; got.push(p.splice(randomInt(p.length), 1)[0]!); if (!p.length) pools.delete(k); }
  for (let i = got.length - 1; i > 0; i--) { const j = randomInt(i + 1); [got[i], got[j]] = [got[j]!, got[i]!]; }
  const items: ({ item: number; judgement: string } & Item)[] = [], key: object[] = []; got.forEach((d, i) => { const filedIsA = randomInt(2) === 0; items.push({ item: i + 1, excerpt: d.excerpt, a: filedIsA ? d.filed : d.ours, b: filedIsA ? d.ours : d.filed, judgement: '' }); key.push({ item: i + 1, filed: filedIsA ? 'A' : 'B', report: d.report }); });
  for (const [dir, name, rows] of [['judgement', `look-${look}.json`, items], ['judgement-key', `look-${look}.json`, key]] as const) { const d = join(s, dir); mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); writeFileSync(join(d, name), JSON.stringify(rows, null, 1), { mode: 0o600 }); } return got.length;
}

function selftest() {
  const src = `<?xml version="1.0" encoding="utf-8"?><html xmlns="http://www.w3.org/1999/xhtml" xmlns:ix="http://www.xbrl.org/2013/inlineXBRL" xmlns:x="http://invented.example/x"><head><title>t</title></head><body><!-- ifrs-full:Revenue --><div style="display:none"><ix:header><ix:hidden><ix:nonNumeric name="x:a" contextRef="c">HIDE</ix:nonNumeric></ix:hidden></ix:header></div><p id="fact_Revenue">Revenue <span title="a>b" style="-ix-hidden:f1;color:red">(<ix:nonFraction name="ifrs-full:Revenue" contextRef="c" unitRef="e" scale="3" sign="-">1.234</ix:nonFraction>)</span></p></body></html>`;
  const s = stripTags(src), at = src.indexOf('<ix:nonFraction'), r = s.range.get(at)!, ok = s.text.slice(...r) === '1.234' && !/ix:|HIDE|ifrs|fact_|-ix-|invented/.test(s.text) && parseXml(new TextEncoder().encode(s.text), 'package:/t').errors.length === 0; say(ok ? 'strip self-test passed' : 'strip self-test FAILED'); if (!ok) process.exitCode = 1;
}

if (import.meta.main ?? process.argv[1]?.endsWith('sealed.ts')) {
  const [cmd, flag, why] = process.argv.slice(2); mute();
  // An error message can carry a file name: say only that it failed; details are in the store's log.
  try { if (cmd === 'check') runCheck(store()); else if (cmd === 'tag') await runTag(store(), flag === '--again' ? why : undefined); else if (cmd === 'strip-selftest') selftest(); else say('sealed.ts check | tag [--again "reason"] | strip-selftest'); }
  catch (e) { try { note(store(), { failed: cmd, error: errText(e) }); } catch { /* no store */ } say('failed; details, if any, are in the log of the sealed store (is AR_SEALED set?)'); process.exitCode = 1; }
}
