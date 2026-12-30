/** From an amending act to a list of changes of law, one for each article, saying what really differs. */
import { createHash } from 'node:crypto';
import { applyAll } from '../apply.ts';
import { canon } from '../compare.ts';
import { entryIntoForce } from '../dates.ts';
import { readEdits, type Edit, type Step } from '../directives.ts';
import type { Act, Article, Node } from '../model.ts';
import { actName } from './client-cite.ts';
import type { ActInfo, LawChange, LegalPath, Substance, Touch } from './domain.ts';

const KIND = { comma: 'comma', letter: 'lettera', number: 'numero', sub: 'numero', rubric: 'rubrica', alinea: 'alinea', period: 'periodo', article: 'articolo' } as const;
export const pathLabel = (p: LegalPath): string => p.map(s => s.kind === 'rubric' || s.kind === 'alinea' ? KIND[s.kind]
  : s.num === '#-1' ? `ultimo ${KIND[s.kind]}` : `${KIND[s.kind]} ${s.num.replace('#', '')}${s.kind === 'letter' || s.kind === 'number' ? ')' : ''}`).join(', ');

interface Unit { key: string; path: LegalPath; text: string; kids: string[]; all: string }
const RANK = { rubric: 0, comma: 1, letter: 2, number: 3, sub: 4 } as const;
const whole = (n: Node): string => [n.label, n.text, ...n.kids.map(whole), n.tail].filter(Boolean).join(' ');
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
/**
 * Two slips of the article tree that would show as changes nobody made.
 * A sentence that begins with a figure ("... n. 231. In caso di ...") may be
 * read as a comma of its own: it goes back to the item before it. And an
 * article without a heading may have its only paragraph read as the heading.
 */
function mend(nodes: Node[], parent?: Node, note?: () => void): Node[] {
  const out: Node[] = [];
  let top = 0;
  // Real numbering goes on after a jump; a stray figure is followed by the old sequence, or by almost nothing.
  const later = nodes.map(n => n.kind === 'comma' ? parseInt(n.num, 10) || Infinity : Infinity);
  for (let i = later.length - 2; i >= 0; i--) later[i] = Math.min(later[i]!, later[i + 1]!);
  for (const [at, n0] of nodes.entries()) {
    const n = { ...n0, kids: [] as Node[] };
    n.kids = mend(n0.kids, n, note);
    const last = out[out.length - 1];
    const base = parseInt(n.num, 10), jump = !parent && n.kind === 'comma' && base > top + 9 && !!last && last.kind === 'comma' && ((later[at + 1] ?? Infinity) <= top + 9 || nodes.length - at <= 3);
    if (!parent && n.kind === 'comma' && !jump && base) top = base;
    if (jump || parent && RANK[n.kind] <= RANK[parent.kind]) {
      // The sentence was cut after "n.": the item that ends there is its owner, even if another came between.
      const cut = out.findLastIndex(o => /\bn\.$/.test(whole(o).trim())), to = cut < 0 ? out.length - 1 : cut;
      if (to < out.length - 1) note?.();
      if (last) out[to] = { ...out[to]!, tail: squash(`${out[to]!.tail} ${whole(n)}`) };
      else if (parent) parent.text = squash(`${parent.text} ${whole(n)}`);
    } else out.push(n.kind === 'rubric' && n.text.split(' ').length > 30 && /\.$/.test(n.text) ? { ...n, kind: 'comma' } : n);
  }
  return out;
}
const own = (n: Node) => squash(`${n.text} ${n.tail}`);
/** The article as a flat list of units, each with its own words only. */
function units(a: Article | undefined): Unit[] {
  const out: Unit[] = [];
  let loose = 0;
  const walk = (n: Node, up: LegalPath) => {
    const num = n.num || (n.kind === 'comma' ? String(++loose) : '');
    const path: LegalPath = [...up, { kind: n.kind, num }];
    out.push({ key: path.map(s => `${s.kind}:${s.num}`).join('/'), path, text: own(n), kids: n.kids.map(k => `${k.kind}:${k.num}`), all: squash([n.text, ...n.kids.map(whole), n.tail].join(' ')) });
    n.kids.forEach(k => walk(k, path));
  };
  if (a) mend(a.nodes).forEach(n => walk(n, []));
  return out;
}

const words = (s: string): string[] => s.replace(/([aeiouAEIOU])'(?=[\s,;.:)]|$)/g, '$1').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().match(/[\p{L}\p{N}]+(?:[-/.][\p{L}\p{N}]+)*/gu) ?? [];
/** Words taken out and put in, by longest common run. */
export function wordDiff(a: string, b: string): { out: string[]; in: string[] } {
  let x = words(a), y = words(b), i = 0;
  while (i < x.length && x[i] === y[i]) i++;
  x = x.slice(i); y = y.slice(i);
  while (x.length && y.length && x[x.length - 1] === y[y.length - 1]) { x.pop(); y.pop(); }
  if (!x.length || !y.length || x.length * y.length > 1e6) return { out: x, in: y };
  const w = y.length + 1, L = new Uint32Array((x.length + 1) * w);
  for (let p = x.length - 1; p >= 0; p--) for (let q = y.length - 1; q >= 0; q--)
    L[p * w + q] = x[p] === y[q] ? L[(p + 1) * w + q + 1]! + 1 : Math.max(L[(p + 1) * w + q]!, L[p * w + q + 1]!);
  const gone: string[] = [], came: string[] = [];
  let p = 0, q = 0;
  while (p < x.length || q < y.length) {
    if (p < x.length && q < y.length && x[p] === y[q]) { p++; q++; }
    else if (q >= y.length || p < x.length && L[(p + 1) * w + q]! >= L[p * w + q + 1]!) gone.push(x[p++]!);
    else came.push(y[q++]!);
  }
  return { out: gone, in: came };
}

const EMPTY = new Set('il lo la i gli le l un uno una di a da in con su per tra fra del dello della dei degli delle dell al allo alla ai agli alle all dal dallo dalla dai dagli dalle dall nel nello nella nei negli nelle nell sul sulla sui e ed'.split(' '));
/** Names of offices: when only these change, the rule stays the same. */
const OFFICE = new Set('ministero ministro ministeri ministri dipartimento sviluppo economico economia finanze imprese made italy politiche sociali lavoro salute interno universita ricerca istruzione merito transizione ecologica ambiente sicurezza energetica sovranita alimentare foreste agricole forestali infrastrutture trasporti mobilita sostenibili beni attivita culturali turismo cultura mare territorio tutela'.split(' '));
const CITE = new Set('articolo articoli comma commi lettera lettere numero numeri legge decreto decreti legislativo regolamento direttiva ue ce codice cui presente medesimo successive modificazioni convertito n gennaio febbraio marzo aprile maggio giugno luglio agosto settembre ottobre novembre dicembre presidente repubblica bis ter quater quinquies sexies septies octies'.split(' '));

/** How much a change of wording matters. When in doubt, "sostanziale". */
export function substanceOf(before: string, after: string): Substance {
  const d = wordDiff(before, after), all = [...d.out, ...d.in].filter(w => !EMPTY.has(w));
  if (!all.length) return /\bnon\b|\bo\b/.test([...d.out, ...d.in].join(' ')) ? 'sostanziale' : 'formale';
  if (all.every(w => OFFICE.has(w)) && /minister|ministr/i.test(before) && /minister|ministr/i.test(after)) return 'formale';
  // Same law cited with another number or date: both sides must hold only citation words.
  const cite = (w: string) => CITE.has(w) || /^\d+(?:[-/.]\w+)*$/.test(w) || /^[a-z](?:-\w+)?$/.test(w);
  const cited = (s: string) => /\b(?:articol|legge|decreto|comma|commi|letter|direttiva|regolamento)/i.test(s);
  if (all.every(cite) && d.out.length && d.in.length && cited(before) && cited(after) && !figures(before, after)) return 'rinvio';
  return 'sostanziale';
}
/** Amounts and terms: a number followed by a measure is never only a citation. */
function figures(a: string, b: string): boolean {
  const f = (s: string) => (s.match(/\d[\d.,]*(?= (?:euro|giorni|mesi|anni|ore|per cento|lire|dipendenti|lavoratori|unita))|(?<=euro )\d[\d.,]*/gi) ?? []).join('|');
  return f(a) !== f(b);
}

const GONE = /^\[(?:COMMA|LETTERA|NUMERO|PERIODO|ARTICOLO|RUBRICA) ABROGATO\]$/;
const isGone = (t: string) => GONE.test(t) || /^\(+\s*(?:COMMA|LETTERA|NUMERO|ARTICOLO)[^a-z]*(?:ABROGAT|SOPPRESS)[^a-z]*$/.test(t);

/** Compare two states of an article, unit by unit. */
export function touchesOf(before: Article | undefined, after: Article | undefined): Touch[] {
  let a = units(before), b = units(after);
  const out: Touch[] = [];
  // A unit rewritten from a list to plain words, or the reverse, is one change and is shown whole.
  const right = new Map(b.map(u => [u.key, u]));
  for (const u of a) {
    const v = right.get(u.key);
    if (!v || u.kids.length + v.kids.length === 0 || u.kids.length && v.kids.length || u.text === v.text) continue;
    if (!u.text && !u.kids.length || isGone(v.text)) continue;
    const under = (x: Unit) => !x.key.startsWith(`${u.key}/`);
    a = a.filter(under).map(x => x === u ? { ...x, text: x.all, kids: [] } : x); b = b.filter(under).map(x => x === v ? { ...x, text: x.all, kids: [] } : x);
  }
  const A = new Map(a.map(u => [u.key, u])), B = new Map(b.map(u => [u.key, u]));
  const put = (path: LegalPath, kind: Touch['kind'], x: string, y: string, substance: Substance) => out.push({ path, label: pathLabel(path) || 'articolo', kind, before: x, after: y, substance });
  const seen = new Map<string, string>();
  const bare = (s: string) => { let v = seen.get(s); if (v === undefined) seen.set(s, v = words(s).join(' ')); return v; };
  const left = a.filter(u => !B.has(u.key) || bare(B.get(u.key)!.text) !== bare(u.text));
  const fresh = b.filter(u => !A.has(u.key) || bare(A.get(u.key)!.text) !== bare(u.text));
  // The same words under another number: renumbered. Short texts prove nothing.
  const moved = new Map<Unit, Unit>(), used = new Set<Unit>();
  for (const u of left) if (words(u.text).length >= 6) {
    const to = fresh.find(v => !used.has(v) && v.key !== u.key && bare(v.text) === bare(u.text));
    if (to) { moved.set(u, to); used.add(to); }
  }
  for (const u of left) {
    const to = moved.get(u), same = B.get(u.key);
    if (to) { put(u.path, 'rinumerato', u.text, `ora ${pathLabel(to.path)}`, 'formale'); if (!same || used.has(same)) continue; }
    if (isGone(u.text)) continue;
    if (!same || isGone(same.text)) { if (!to) put(u.path, 'abrogato', u.text, '', 'sostanziale'); }
    else if (!used.has(same)) put(u.path, to ? 'aggiunto' : 'modificato', to ? '' : u.text, same.text, to ? 'sostanziale' : u.path[0]!.kind === 'rubric' ? 'formale' : substanceOf(u.text, same.text));
  }
  for (const v of fresh) if (!A.has(v.key) && !used.has(v) && !isGone(v.text)) put(v.path, 'aggiunto', '', v.text, v.path[0]!.kind === 'rubric' ? 'formale' : 'sostanziale');
  // A unit repealed or added whole speaks for the pieces inside it.
  const inside = (p: LegalPath, q: LegalPath) => q.length < p.length && q.every((s, i) => s.kind === p[i]!.kind && s.num === p[i]!.num);
  return out.filter(t => !out.some(o => o !== t && o.kind === t.kind && (t.kind === 'abrogato' || t.kind === 'aggiunto') && inside(t.path, o.path)));
}

export function actInfo(act: Act): Omit<ActInfo, 'ownArticles'> {
  const start = entryIntoForce(act);
  const transitional = act.articles.filter(a => !a.annex && a.nodes.some(n => n.kind === 'rubric' && /transitor|decorrenz|efficacia|applicazione nel tempo/i.test(n.text)))
    .map(a => `art. ${a.id}`);
  return { urn: act.urn, name: actName(act.urn), title: squash(act.title), published: act.published, start: start.effect ?? start.date, transitional, doubts: start.doubts };
}

export interface ActChanges { act: ActInfo; changes: LawChange[]; /** Instructions the engine could not tie to an article. */ unplaced: string[] }
/**
 * Read an act and work out every change it makes. Uses only the act's own
 * words, never the editors' list, which does not exist on publication day.
 * `before` gives an article as it stood before the change: "unknown" when
 * its text could not be had, undefined when it did not exist. It is asked for
 * the day before `entry`, when the act came into force: an act may take effect
 * months later, and by then the published text may already show its edits.
 */
export async function changesOf(act: Act, before: (urn: string, annex: string, article: string, entry: string, start: string) => Promise<Article | undefined | 'unknown'>): Promise<ActChanges> {
  const edits = readEdits(act), info = { ...actInfo(act), ownArticles: 0 }, day = entryIntoForce(act).date;
  const groups = new Map<string, Edit[]>(), unplaced: string[] = [];
  const editing = new Set(edits.map(e => e.from.article));
  info.ownArticles = act.articles.filter(a => !a.annex && !editing.has(a.id)).length;
  for (const e of edits) {
    if (!e.target || !e.article) { unplaced.push(`art. ${e.from.article}: ${squash(e.clause).slice(0, 300)}`); continue; }
    const k = `${e.target.urn}|${e.target.annex}|${e.article}`;
    groups.set(k, [...groups.get(k) ?? [], e]);
  }
  const changes: LawChange[] = [];
  for (const edits of groups.values()) {
    const { target, article } = edits[0]!, { urn, annex } = target!;
    const days = [...new Set(edits.map(e => e.effective && e.effective > day ? e.effective : info.start))].sort(), start = days[0]!;
    const doubts: string[] = [];
    if (days.length > 1) doubts.push(`decorrenze diverse nello stesso articolo: ${days.join(', ')}`);
    const old = await before(urn, annex || target!.book || '', article!, day < start ? day : start, start);
    let touches: Touch[] = [], after: Article | undefined, log: LawChange['edits'], kind: LawChange['kind'] = 'modifica';
    if (old === 'unknown') {
      doubts.push('testo precedente non disponibile: la modifica è descritta dalla sola istruzione');
      log = edits.map(e => ({ clause: squash(e.clause), from: `art. ${e.from.article}, ${e.from.path}`, ok: false, doubts: e.doubts }));
    } else {
      const r = applyAll(old, edits);
      after = r.article;
      log = r.edits.map(x => ({ clause: squash(x.edit.clause), from: `art. ${x.edit.from.article}, ${x.edit.from.path}`, ok: x.ok, doubts: x.doubts }));
      if (r.repealed) { kind = 'abrogazione'; touches = [{ path: [], label: 'articolo', kind: 'abrogato', before: canon(old), after: '', substance: 'sostanziale' }]; }
      else if (!old && after) { kind = 'articolo nuovo'; touches = [{ path: [], label: 'articolo', kind: 'aggiunto', before: '', after: canon(after), substance: 'sostanziale' }]; }
      else touches = touchesOf(old, after);
    }
    log.forEach((l, i) => {
      if (l.ok) return;
      const t = unread(edits[i]!), same = touches.find(o => o.order === t.order);
      // One instruction read as several edits is shown once, at the widest place it names.
      if (!same) touches.push(t);
      else if (t.path.length < same.path.length) touches[touches.indexOf(same)] = t;
    });
    if (after) mend(after.nodes, undefined, () => { doubts.push('il testo nuovo è stato spezzato dal motore dopo una cifra: verificare l\'ordine dei commi'); });
    if (log.every(l => !l.ok)) kind = 'non letta';
    else if (!touches.length) doubts.push('il testo di partenza contiene già la modifica: non si vede che cosa è cambiato');
    doubts.push(...log.flatMap(l => l.doubts));
    const substance: Substance = touches.some(t => t.substance === 'sostanziale') ? 'sostanziale' : touches.some(t => t.substance === 'rinvio') ? 'rinvio' : 'formale';
    changes.push({
      id: createHash('sha1').update(`${act.urn}|${urn}|${annex}|${article}`).digest('hex').slice(0, 10), act: info, target: urn, annex, targetName: actName(urn, annex), article: article!,
      kind, before: old && old !== 'unknown' ? canon(old) : undefined, after: kind === 'non letta' ? undefined : canon(after), start, substance, touches, edits: log, doubts: [...new Set(doubts)],
    });
  }
  return { act: info, changes, unplaced };
}

/** An instruction that could not be applied still points at a place in the law. */
function unread(e: Edit): Touch {
  const op = e.op, units: Step[] = op && 'units' in op ? op.units.slice(0, 1) : [];
  const path = [...e.path, ...units].filter(s => s.kind !== 'article' && s.kind !== 'period' && s.kind !== 'alinea').map(s => ({ ...s, num: s.num.replace(/^#(\d+)$/, '$1') }));
  return { path, label: pathLabel(path) || 'articolo', kind: 'non letto', before: '', after: '', substance: 'sostanziale', order: squash(e.clause) };
}
