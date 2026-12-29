/** ESEF rules about the report document: contexts, facts, footnotes, hidden content, images, scripts, styles and mandatory mark-ups. */
import type { Ctx, RuleSet } from '../engine.ts';
import type { Evidence, Severity } from '../findings.ts';
import { ctxKey, unitKey, type Context, type Fact } from '../ixbrl.ts';
import type { XDoc, XEl } from '../xml.ts';
import { pkgPath, PKG } from '../package.ts';
import { resolveUri } from '../dts.ts';
import { isRecommendation, registryOf } from '../transforms.ts';
import { AR, kLocal, NS } from '../ns.ts';
import { oldInline, standAlone, validDate } from './esef-package.ts';

const G = (n: string) => `ESEF Reporting Manual G${n}`;
const path = (d: XDoc) => d.uri.startsWith(PKG) ? pkgPath(d.uri) : d.uri;
const see = (el: XEl): Evidence => ({ file: path(el.doc), line: el.line(), elementId: el.attr('id'), shown: el.source() });
type Opt = { severity?: Severity; ref?: string; confidence?: number };
/** One finding for a problem that repeats, with the first 20 places. */
function group(c: Ctx, code: string, els: XEl[], message: (n: number) => string, o: Opt) { if (els.length) c.add({ code, message: message(els.length), el: els[0], evidence: els.slice(0, 20).map(see), ...o }); }
const s = (n: number, one: string, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const lang = (l?: string) => (l ?? '').trim().toLowerCase().split('-')[0]!;
const short = (t: string, n = 50) => { const x = t.replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n) + '…' : x; };
const local = (f: Fact) => f.name.replace(/^.*:/, '');
const when = (f: Fact) => f.ctx?.instant ? `at ${f.ctx.instant}` : f.ctx?.start ? `for ${f.ctx.start} to ${f.ctx.end}` : '';
/** Text a reader can read, as opposed to codes, dates and lists of codes. */
const isText = (f: Fact) => f.kind === 'nonNumeric' && (f.concept?.kind === 'string' || f.concept?.kind === 'textBlock');

export const esefReport: RuleSet = { name: 'esef-report', run(c: Ctx) {
  const alone = standAlone(c); if (!c.docs.length) return;
  for (const d of c.docs) if (d.doctype && /^<!DOCTYPE\s+html\b/i.test(d.doctype) && !/XHTML/i.test(d.doctype)) c.add({ code: 'htmlDoctype', message: 'The report declares itself as HTML with <!DOCTYPE html>. Remove that line: the report must be XHTML.', ref: 'RTS on ESEF Article 3', file: path(d), evidence: [{ file: path(d), line: d.lineAt(d.source.indexOf('<!DOCTYPE')), shown: d.doctype.slice(0, 160) }] });
  if (oldInline(c)) for (const d of c.docs) c.add({ code: 'invalidInlineXBRL', message: 'The report is tagged with Inline XBRL 1.0. ESEF needs Inline XBRL 1.1 (namespace http://www.xbrl.org/2013/inlineXBRL).', ref: 'RTS on ESEF Annex III paragraph 1', el: d.root });
  else if (!alone && !c.inst.facts.length) c.add({ code: 'noInlineXbrlTags', message: 'The package holds a report without a single tag. An annual report with IFRS consolidated statements must be tagged; if the company has none, submit the XHTML file without a taxonomy.', ref: 'RTS on ESEF Article 6(a)', file: path(c.docs[0]!) });
  content(c, alone); if (!c.inst.facts.length) return;
  contexts(c); inline(c); facts(c); duplicates(c); languages(c); hidden(c); statements(c);
} };

// ---------------------------------------------------------------- contexts
const oddScenario = (x: Context) => { const h = x.el.child('scenario', NS.xbrli); return !!h && h.children.some(k => typeof k === 'string' ? k.trim() : k.ns !== NS.xbrldi || !/^(explicit|typed)Member$/.test(k.local)); };
function contexts(c: Ctx) {
  const all = [...c.inst.contexts.values()], time: XEl[] = [], zone: XEl[] = [], starts = new Set(all.filter(x => x.start !== x.end).map(x => x.start).filter(Boolean)); // One-day periods open nothing.
  for (const x of all) for (const v of [x.instant, x.start, x.end]) if (v !== undefined) {
    const t = v.includes('T'), z = /(Z|[+-]\d\d:\d\d)$/.test(v); if (t) time.push(x.el); if (z) zone.push(x.el);
    if (!validDate(v.slice(0, 10)) || !/^\d{4}-\d\d-\d\d(T[\d:.]+)?(Z|[+-]\d\d:\d\d)?$/.test(v)) c.add({ code: 'invalidPeriodDate', source: 'xbrl', message: `Context ${x.id} has the date "${v}", which is not a date written as YYYY-MM-DD.`, el: x.el });
  }
  const uniq = (a: XEl[]) => [...new Set(a)];
  group(c, 'periodWithTimeContent', uniq(time), n => `${s(n, 'period')} written with a time of day, for example ${short(uniq(time)[0]!.child('period')!.text())}. Write dates only: YYYY-MM-DD.`, { ref: G('2.1.2') });
  group(c, 'periodWithTimeZone', uniq(zone), n => `${s(n, 'period')} written with a time zone, for example ${short(uniq(zone)[0]!.child('period')!.text())}. Write dates only: YYYY-MM-DD.`, { ref: G('2.1.2') });
  const used = new Set(c.inst.facts.map(f => f.ctx)); const open = all.filter(x => used.has(x) && x.instant && starts.has(x.instant));
  group(c, 'instantAtPeriodStart', open.map(x => x.el), n => `${s(n, 'balance date')} on ${[...new Set(open.map(x => x.instant))].join(', ')}, the first day of a period. An opening balance is tagged with the last day of the period before, for example 31 December.`, { severity: 'warning', ref: G('2.1.2') });
  group(c, 'segmentUsed', all.filter(x => x.hasSegment).map(x => x.el), n => `${s(n, 'context')} put breakdowns in xbrli:segment. Move them to xbrli:scenario.`, { ref: G('2.1.3') });
  const odd = all.filter(oddScenario);
  group(c, 'scenarioContainsNonDimensionalContent', odd.map(x => x.el), n => `${s(n, 'context')} hold something other than a dimension member in xbrli:scenario. Remove it.`, { ref: G('2.1.3') });
  const ids = new Map<string, XEl>(); for (const x of all) { const k = `${x.scheme} ${x.entity.trim()}`; if (!ids.has(k)) ids.set(k, x.el); }
  if (ids.size > 1) c.add({ code: 'multipleIdentifiers', message: `The report must hold data of one issuer only, but its contexts name ${ids.size}: ${[...ids.keys()].slice(0, 4).map(k => k.split(' ').pop()).join(', ')}.`, ref: G('2.1.4'), el: [...ids.values()][1], evidence: [...ids.values()].slice(0, 20).map(see) });
  for (const [k, el] of ids) { const i = k.indexOf(' '), scheme = k.slice(0, i), lei = k.slice(i + 1);
    if (scheme !== 'http://standards.iso.org/iso/17442') c.add({ code: 'invalidIdentifierFormat', message: `The issuer is identified with the scheme "${scheme}". Use the LEI with the scheme http://standards.iso.org/iso/17442.`, ref: G('2.1.1'), el });
    else if (!/^[0-9A-Z]{18}[0-9]{2}$/.test(lei)) c.add({ code: 'invalidIdentifierFormat', message: `"${lei}" is not an LEI: an LEI has 18 capital letters or digits and 2 check digits.`, ref: G('2.1.1'), el });
    else if (!leiValid(lei)) c.add({ code: 'invalidIdentifier', message: `The LEI ${lei} has wrong check digits. Compare it with the company's LEI certificate.`, ref: G('2.1.1'), el }); }
}
/** ISO 17442 check digits (ISO 7064 mod 97-10). */
export function leiValid(lei: string): boolean { let r = 0; for (const ch of lei) { const v = parseInt(ch, 36); r = (r * (v > 9 ? 100 : 10) + v) % 97; } return r === 1; }

// ---------------------------------------------------------------- Inline XBRL 1.1 syntax
const IX = new Set(['continuation', 'denominator', 'exclude', 'footnote', 'fraction', 'header', 'hidden', 'nonFraction', 'nonNumeric', 'numerator', 'references', 'relationship', 'resources', 'tuple']);
const CHILD_OF: Record<string, string> = { hidden: 'header', references: 'header', resources: 'header', relationship: 'resources' };
function inline(c: Ctx) {
  const bad = (el: XEl, message: string) => c.add({ code: 'invalidInlineXBRL', message, el, ref: 'RTS on ESEF Annex III paragraph 1; Inline XBRL 1.1' });
  const conts: XEl[] = [], cited = new Set<string>(), target: XEl[] = [], factIds = new Set(c.inst.facts.map(f => f.id)); let headers = 0;
  for (const d of c.docs) for (const e of d.root.walk()) {
    if (e.ns !== NS.ix) continue; const name = `ix:${e.local}`, id = e.attr('id');
    if (!IX.has(e.local)) { bad(e, `${name} is not an Inline XBRL element.`); continue; }
    const to = e.attr('continuedAt'); if (to) cited.add(to); if (e.attr('target') !== undefined) target.push(e);
    const parent = CHILD_OF[e.local]; if (parent && !(e.parent?.ns === NS.ix && e.parent.local === parent)) bad(e, `${name} must sit directly inside ix:${parent}.`);
    if (e.local === 'header') { headers++; if (e.hasAncestor(a => a.local === 'head' && a.ns === NS.xhtml)) bad(e, 'ix:header must be in the body of the report, not in its head.'); for (const k of ['hidden', 'resources']) if ([...e.elements()].filter(x => x.local === k).length > 1) bad(e, `ix:header holds more than one ix:${k}.`); }
    else if (e.local === 'continuation') { if (id) conts.push(e); else bad(e, 'ix:continuation has no id, so no tag can point to it.'); if (e.hasAncestor(a => a.ns === NS.ix && a.local === 'hidden')) bad(e, 'ix:continuation cannot be inside ix:hidden.'); }
    else if (e.local === 'footnote') { if (!id) bad(e, 'ix:footnote has no id, so no fact can point to it.'); }
    else if (e.local === 'exclude') { if (!e.hasAncestor(a => a.ns === NS.ix && /^(continuation|footnote|nonNumeric)$/.test(a.local))) bad(e, 'ix:exclude is outside any text tag, so it excludes nothing.'); }
    else if (e.local === 'relationship') { const from = (e.attr('fromRefs') ?? '').split(/\s+/).filter(Boolean), tos = (e.attr('toRefs') ?? '').split(/\s+/).filter(Boolean); if (!from.length || !tos.length) bad(e, 'A footnote link does not say what it links.');
      const lost = [...from.filter(x => !factIds.has(x)), ...tos.filter(x => !factIds.has(x) && !c.inst.footnotes.has(x))]; if (lost.length) bad(e, `A footnote link points to "${lost[0]}", which is not a ${from.includes(lost[0]!) ? 'fact' : 'footnote'} of the report.`); }
  }
  for (const e of conts) if (!cited.has(e.attr('id')!)) bad(e, `The text part ${e.attr('id')} belongs to no tag: no tag continues to it.`);
  if (!headers) bad(c.docs[0]!.root, 'The report has no ix:header.'); else if (!c.inst.schemaRefs.length) bad(c.docs[0]!.root, 'The report does not name its taxonomy: ix:references has no schemaRef.');
  group(c, 'targetAttributeUsedForESEFContents', target, n => `${s(n, 'tag')} use a target attribute, so they go to a separate data file. Remove it, unless your national authority asks for it.`, { severity: 'warning', ref: G('2.5.3') });
  for (const f of c.inst.facts) {
    const e = f.el, sign = e.attr('sign'), scale = e.attr('scale'); if (f.kind !== 'tuple' && (!f.name || !f.contextRef)) bad(e, `A tag has no ${f.name ? 'context' : 'element name'}.`); if (f.kind !== 'nonFraction') continue;
    if (sign !== undefined && sign !== '-') bad(e, `${f.name} has sign="${sign}". The only sign allowed is "-"; leave it out for positive numbers.`);
    if (scale !== undefined && !/^\s*[+-]?\d+\s*$/.test(scale)) bad(e, `${f.name} has scale="${scale}", which is not a whole number.`); if (f.decimals !== undefined && !/^\s*(INF|[+-]?\d+)\s*$/.test(f.decimals)) bad(e, `${f.name} has decimals="${f.decimals}". Use a whole number, or INF for exact amounts.`);
    if (f.decimals !== undefined && f.precision !== undefined) bad(e, `${f.name} has both decimals and precision. Keep decimals.`);
    if (f.nil) continue; const kids = [...e.elements()], stray = kids.find(k => k.ns !== NS.ix || k.local !== 'nonFraction');
    if (stray) bad(e, `The number tagged ${f.name} contains <${stray.name}>. A tagged number may contain only its digits: move the formatting outside the tag.`); else if (kids.length > 1 || (kids.length && e.children.some(k => typeof k === 'string' && k.trim()))) bad(e, `${f.name} wraps another tagged number together with other text.`); else if (!e.children.length) bad(e, `${f.name} is empty. Tag the dash or space that is shown, or mark the fact as nil.`);
  }
}

// ---------------------------------------------------------------- facts
function facts(c: Ctx) {
  const F = c.inst.facts, els = (p: (f: Fact) => unknown) => F.filter(p).map(f => f.el);
  group(c, 'precisionAttributeUsed', els(f => f.precision !== undefined), n => `${s(n, 'number')} state accuracy with "precision". Use "decimals" instead.`, { ref: G('2.2.1') });
  const pc = F.filter(f => f.concept?.kind === 'percent' && f.num !== undefined && f.num > 1);
  group(c, 'percentGreaterThan100', pc.map(f => f.el), n => `${s(n, 'percentage')} above 100%, for example ${pc[0]!.name}: shown "${short(pc[0]!.shown)}", tagged as ${+(pc[0]!.num! * 100).toPrecision(12)}%. If the page shows a normal percentage, set scale="-2".`, { severity: 'warning', ref: G('2.2.2') });
  // Registry 5 is asked for since the 2025 manual; registry 4 was the rule for reports on earlier taxonomies.
  const min = c.version && c.version < '2025' ? 4 : 5; const old = F.filter(f => { if (!f.format) return false; const ns = f.el.qname(f.format, false)?.[0]; return ns !== undefined && ((registryOf(ns) ?? 0) < min && !/inlineXBRL\/transformation\/20(2[3-9]|[3-9]\d)-/.test(ns) || registryOf(ns) !== undefined && !isRecommendation(ns)); });
  group(c, 'incorrectTransformationRuleApplied', old.map(f => f.el), n => `${s(n, 'fact')} use number or date formats of an old registry (${old[0]!.el.qname(old[0]!.format!, false)![0]}). Use registry 5: http://www.xbrl.org/inlineXBRL/transformation/2022-02-16.`, { ref: G('2.2.3') });
  for (const f of F) {
    if (f.kind !== 'nonNumeric' || f.nil || f.escape || !isText(f)) continue;
    if (f.concept!.kind === 'textBlock') c.add({ code: 'improperApplicationOfEscapeAttribute', message: `The text block ${local(f)} must have escape="true", or its tables and paragraphs are lost.`, ref: G('2.2.7'), el: f.el });
    else if (!f.format && /[<&]/.test(f.shown)) c.add({ code: 'improperApplicationOfEscapeAttribute', message: `The text "${short(f.shown)}" tagged ${local(f)} contains "${/[<&]/.exec(f.shown)![0]}", so the tag must have escape="true".`, ref: G('2.2.7'), el: f.el });
  }
  group(c, 'missingFactID', els(f => f.id === undefined), n => `${s(n, 'fact')} without an id. Give each tag its own id.`, { severity: 'warning', ref: G('2.2.8') });
  const dup = new Set(c.inst.duplicateIds.map(e => e.doc.uri + ' ' + e.attr('id'))), seen = new Set<string>(), twice: XEl[] = []; for (const f of F) if (f.id !== undefined) { if (seen.has(f.id) || dup.has(f.el.doc.uri + ' ' + f.id)) twice.push(f.el); seen.add(f.id); }
  group(c, 'duplicatedIdAttribute', twice, n => `${s(n, 'fact')} with an id that is used elsewhere in the report, for example "${twice[0]!.attr('id')}". Each id must be unique.`, { ref: G('2.2.8') });
  const ext = (p: (e: XEl) => boolean) => c.extSchemas.flatMap(d => [...d.root.elements()].filter(e => e.local === 'element' && p(e)));
  const sg = (e: XEl) => { const q = e.qname(e.attr('substitutionGroup') ?? ''); return q?.[0] === NS.xbrli ? q[1] : ''; }, type = (e: XEl) => { const q = e.qname(e.attr('type') ?? ''); return q?.[0] === NS.xbrli ? q[1] : ''; };
  group(c, 'tupleElementUsed', [...els(f => f.kind === 'tuple'), ...ext(e => sg(e) === 'tuple')], n => `${s(n, 'tuple')} in the report or its taxonomy. ESEF does not allow tuples: use dimensions.`, { ref: G('2.4.1') });
  group(c, 'fractionElementUsed', [...els(f => f.kind === 'fraction'), ...ext(e => type(e) === 'fractionItemType')], n => `${s(n, 'fraction')} in the report or its taxonomy. ESEF does not allow fractions: tag the ratio as a decimal number.`, { ref: G('2.4.1') });
  currency(c);
}
function currency(c: Ctx) {
  const cur = (f: Fact) => f.concept?.kind === 'monetary' && f.unit?.num.length === 1 && !f.unit.den.length && f.unit.num[0]!.startsWith(NS.iso4217) ? kLocal(f.unit.num[0]!) : ''; const count = new Map<string, number>(); for (const f of c.inst.facts) { const k = cur(f); if (k) count.set(k, (count.get(k) ?? 0) + 1); }
  if (count.size < 2) return; const main = [...count].sort((a, b) => b[1] - a[1])[0]![0]; const at = (f: Fact) => `${f.key}|${ctxKey(f.ctx)}`, have = new Set(c.inst.facts.filter(f => cur(f) === main).map(at)); const only = c.inst.facts.filter(f => { const k = cur(f); return k && k !== main && !have.has(at(f)); });
  group(c, 'factsWithOtherThanDeclaredCurrencyOnly', only.map(f => f.el), n => `${s(n, 'amount')} tagged only in ${[...new Set(only.map(cur))].join(', ')}, while the report is in ${main}: for example ${local(only[0]!)} ${when(only[0]!)}. Tag the same amounts in ${main} too, or correct the unit.`, { severity: 'warning', ref: 'RTS on ESEF Annex II paragraph 1', confidence: 0.8 });
}

// ---------------------------------------------------------------- duplicates
/** Range of true values a rounded number may stand for. */
export function interval(f: Pick<Fact, 'num' | 'decimals'>): [number, number] { const d = (f.decimals ?? 'INF').trim(), h = d === 'INF' ? 0 : 0.5 * 10 ** -Number(d), e = Math.abs(f.num!) * 1e-12; return [f.num! - h - e, f.num! + h + e]; }
function duplicates(c: Ctx) {
  // Contexts with content of their own in the scenario are only equal to themselves.
  const own = new Set([...c.inst.contexts.values()].filter(oddScenario)), when0 = (f: Fact) => own.has(f.ctx!) ? '#' + f.ctx!.id : ctxKey(f.ctx);
  const by = new Map<string, Fact[]>(); const file = (k: string, f: Fact) => { const a = by.get(k); if (a) a.push(f); else by.set(k, [f]); };
  for (const f of c.inst.facts) if (f.ctx && f.transformError === undefined) { const k = `${f.target ?? ''}|${f.key}|${when0(f)}|`; if (f.kind === 'nonFraction') file(k + unitKey(f.unit), f); else if (f.kind === 'nonNumeric' && f.el.parent?.local !== 'tuple' && f.el.attr('tupleRef') === undefined) file(k + (isText(f) ? lang(f.lang) : ''), f); }
  for (const a of by.values()) {
    if (a.length < 2) continue; const first = a[0]!;
    if (first.kind === 'nonFraction') {
      let lo = -Infinity, hi = Infinity, clash: Fact | undefined, other = first; for (const f of a) { if (f.nil !== first.nil) { clash = f; break; } if (f.nil) continue; const [l, h] = interval(f); if (l > hi || h < lo) { clash = f; other = a.find(g => { const [x, y] = interval(g); return x > h || y < l; }) ?? first; break; } lo = Math.max(lo, l); hi = Math.min(hi, h); }
      if (clash) c.add({ code: 'inconsistentDuplicateNumericFactInInlineXbrlDocument', message: `${local(clash)} ${when(clash)} is tagged with two different values: ${other.nil ? 'nil' : other.value} (shown "${short(other.shown)}") and ${clash.nil ? 'nil' : clash.value} (shown "${short(clash.shown)}"). Correct the number, the tag or its period.`, ref: 'RTS on ESEF Annex IV paragraph 12; ' + G('2.2.4'), el: clash.el, evidence: [other, clash].map(f => ({ ...see(f.el), factIdx: f.idx, value: f.value })) });
    } else { // Text is compared as read: spaces and mark-up do not count.
      const read = (f: Fact) => f.nil ? '\u0000nil' : (isText(f) ? f.shown : f.value).replace(/\s+/g, ''); const v = read(first), clash = a.find(f => read(f) !== v);
      if (clash) c.add({ code: 'inconsistentDuplicateNonnumericFactInInlineXbrlDocument', severity: 'warning', message: `${local(clash)} ${when(clash)} is tagged ${a.length} times with different text: "${short(first.shown)}" and "${short(clash.shown)}". Tag it once, and join separate passages with ix:continuation.`, ref: 'RTS on ESEF Annex IV paragraph 12; ' + G('2.2.4'), el: clash.el, evidence: [first, clash].map(f => ({ ...see(f.el), factIdx: f.idx })) });
    }
  }
}

// ---------------------------------------------------------------- languages and footnotes
function languages(c: Ctx) {
  const text = c.inst.facts.filter(f => isText(f) && !f.nil), count = new Map<string, number>(); for (const f of c.inst.facts) if (!f.nil && (isText(f) || (!f.concept && f.kind === 'nonNumeric'))) { const l = lang(f.lang); if (l) count.set(l, (count.get(l) ?? 0) + 1); }
  const own = lang(c.docs[0]!.root.lang()) || lang(c.inst.references.map(r => r.lang()).find(Boolean)), report = own || ([...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '');
  const none = text.filter(f => !lang(f.lang)); group(c, 'undefinedLanguageForTextFact', none.map(f => f.el), n => `${s(n, 'text tag')} without a language. Set xml:lang on the html element of the report.`, { ref: G('2.5.2') });
  if (own) { const has = new Set(text.filter(f => lang(f.lang) === own).map(f => `${f.key}|${ctxKey(f.ctx)}`)), other = text.filter(f => lang(f.lang) && !has.has(`${f.key}|${ctxKey(f.ctx)}`));
    group(c, 'taggedTextFactOnlyInLanguagesOtherThanLanguageOfAReport', other.map(f => f.el), n => `${s(n, 'text tag')} marked only as ${[...new Set(other.map(f => lang(f.lang)))].join(', ')}, while the report is in "${own}": for example ${local(other[0]!)}. Correct xml:lang, or tag the same text in the language of the report.`, { ref: G('2.5.2') }); }
  const notes = c.inst.footnotes; if (!notes.size) return; const linked = new Set<string>(), perFact = new Map<string, Set<string>>();
  for (const r of c.inst.relationships) for (const t of r.to) if (notes.has(t)) { linked.add(t); for (const x of r.from) { const k = `${x}|${r.arcrole}|${r.linkRole}`; perFact.set(k, (perFact.get(k) ?? new Set()).add(t)); } }
  const all = [...notes.values()]; group(c, 'unusedFootnote', all.filter(n => n.text.trim() && !linked.has(n.id)).map(n => n.el), n => `${s(n, 'footnote')} linked to no tagged number. Link it to the number it explains, or remove its tag.`, { severity: 'warning', ref: G('2.3.1') });
  const odd = all.filter(n => !lang(n.lang) || !count.has(lang(n.lang))); group(c, 'footnoteInLanguagesOtherThanLanguageOfContentOfAnyTextualFact', odd.map(n => n.el), n => `${s(n, 'footnote')} ${lang(odd[0]!.lang) ? `marked as "${lang(odd[0]!.lang)}", a language in which no text of the report is tagged` : 'without a language'}. Correct xml:lang.`, { ref: G('2.3.1') });
  const miss = new Set<XEl>(); if (report) for (const ts of perFact.values()) if (![...ts].some(t => lang(notes.get(t)!.lang) === report)) miss.add(notes.get([...ts][0]!)!.el);
  group(c, 'footnoteOnlyInLanguagesOtherThanLanguageOfAReport', [...miss], n => `${s(n, 'footnote')} not provided in "${report}", the language of the report.`, { ref: G('2.3.1') });
}

// ---------------------------------------------------------------- hidden facts
/** Simple selectors that set `display`, e.g. "span.note". */
interface Rule { tag: string; id: string; classes: string[]; none: boolean }
/** Rules that show or hide. Only plain tag/class/id selectors are read: a rule that depends on position or state is no proof that a fact is hidden. */
export function displayRules(css: string): Rule[] {
  const out: Rule[] = []; css = css.replace(/\/\*[\s\S]*?\*\//g, ''); let i = 0;
  while (i < css.length) {
    const a = css.indexOf('{', i); if (a < 0) break; const sel = css.slice(Math.max(i, css.lastIndexOf('}', a) + 1), a).replace(/^[\s\S]*;/, '').trim();
    if (/^@(media|supports|layer)/i.test(sel)) { if (/^@media/i.test(sel) && !/^@media\s+(only\s+)?(screen|all)\s*$/i.test(sel)) { let d = 1, k = a + 1; for (; k < css.length && d; k++) { const ch = css.charCodeAt(k); if (ch === 123) d++; else if (ch === 125) d--; } i = k; } else i = a + 1; continue; }
    const b = css.indexOf('}', a); if (b < 0) break; i = b + 1; const m = /(?:^|;)\s*display\s*:\s*([\w-]+)/i.exec(css.slice(a + 1, b)); if (!m) continue;
    for (const p of sel.split(',')) { const q = /^([\w-]*)((?:[.#][\w-]+)*)$/.exec(p.trim()); if (!q || (!q[1] && !q[2])) continue; const bits = q[2]!.match(/[.#][\w-]+/g) ?? []; out.push({ tag: q[1]!, id: bits.find(x => x[0] === '#')?.slice(1) ?? '', classes: bits.filter(x => x[0] === '.').map(x => x.slice(1)), none: m[1]!.toLowerCase() === 'none' }); }
  }
  return out;
}
const styles = (c: Ctx): string[] => { const out: string[] = []; for (const d of c.docs) for (const e of d.root.find('style')) out.push(e.text()); for (const [p, b] of c.pkg.files) if (/\.css$/i.test(p)) out.push(new TextDecoder().decode(b)); return out; };
function hidden(c: Ctx) {
  const ID = /-(?:esef-)?ix-hidden\s*:\s*([^\s;"'}]+)/g, cited = new Map<string, XEl | undefined>(), css = styles(c); for (const t of css) for (const m of t.matchAll(ID)) cited.set(m[1]!, undefined);
  for (const d of c.docs) if (d.source.includes('ix-hidden')) for (const e of d.root.walk()) { const st = e.attr('style'); if (st && st.includes('ix-hidden')) for (const m of st.matchAll(ID)) cited.set(m[1]!, e); }
  const inHidden = c.inst.facts.filter(f => f.hidden), ids = new Set(inHidden.map(f => f.id));
  for (const [id, el] of cited) if (!ids.has(id)) c.add({ code: 'esefIxHiddenStyleNotLinkingFactInHiddenSection', message: `The page points to the hidden fact "${id}", but the hidden section has no fact with that id.`, ref: G('2.4.1'), el, file: path(c.docs[0]!) });
  const lost = inHidden.filter(f => !f.id || !cited.has(f.id)); group(c, 'factInHiddenSectionNotInReport', lost.map(f => f.el), n => `${s(n, 'hidden fact')} not linked to any text on the page, for example ${local(lost[0]!)}. Mark the text that shows it with style="-esef-ix-hidden:${lost[0]!.id ?? 'id of the fact'}".`, { ref: G('2.4.1') });
  for (const f of inHidden) { const k = f.concept?.kind; if (f.nil || !k) continue; const strong = f.concept!.numeric || k === 'date' || k === 'boolean'; if (strong || isText(f)) c.add({ code: 'transformableElementIncludedInHiddenSection', severity: strong ? 'error' : 'warning', message: `${local(f)} "${short(f.shown)}" is in the hidden section, but it can be tagged where the page shows it. Move the tag there.`, ref: G('2.4.1'), el: f.el }); }

  // display:none around visible facts
  const rules = css.flatMap(displayRules), hiding = rules.some(r => r.none), memo = new Map<XEl, XEl | null>();
  const fits = (r: Rule, e: XEl, cl: string[]) => (!r.tag || r.tag === e.local) && (!r.id || r.id === e.attr('id')) && r.classes.every(x => cl.includes(x));
  const self = (e: XEl): boolean => { const m = /(?:^|;)\s*display\s*:\s*([\w-]+)/i.exec(e.attr('style') ?? ''); if (m) return m[1]!.toLowerCase() === 'none'; if (!hiding) return false; const cl = (e.attr('class') ?? '').split(/\s+/), on = rules.filter(r => fits(r, e, cl)); return on.length > 0 && on.every(r => r.none); };
  const by = (e: XEl): XEl | null => { const path: XEl[] = []; let p: XEl | null = e, r: XEl | null = null; for (; p; p = p.parent) { const k = memo.get(p); if (k !== undefined) { r = k; break; } path.push(p); if (self(p)) { r = p; break; } } for (const x of path) memo.set(x, r); return r; };
  const gone = c.inst.facts.filter(f => !f.hidden && f.parts.some(p => by(p)));
  group(c, 'displayNoneUsedToHideTaggedFacts', gone.map(f => f.el), n => `${s(n, 'tagged fact')} hidden with display:none, for example ${local(gone[0]!)} "${short(gone[0]!.shown)}". Readers cannot see what is tagged: show it, or tag the visible text.`, { ref: G('2.5.4') });
}

// ---------------------------------------------------------------- mandatory mark-ups and statements
/** RTS Annex II table 1. The first seven are always disclosed under IAS 1; the others only if they apply. */
const MARKUPS: [string, string, boolean][] = [['NameOfReportingEntityOrOtherMeansOfIdentification', 'name of the company', true], ['DomicileOfEntity', 'domicile', true], ['LegalFormOfEntity', 'legal form', true], ['CountryOfIncorporation', 'country of incorporation', true], ['AddressOfRegisteredOfficeOfEntity', 'registered office', true], ['PrincipalPlaceOfBusiness', 'principal place of business', true], ['DescriptionOfNatureOfEntitysOperationsAndPrincipalActivities', 'nature of operations and main activities', true],
  ['NameOfParentEntity', 'name of the parent', false], ['NameOfUltimateParentOfGroup', 'name of the ultimate parent', false], ['ExplanationOfChangeInNameOfReportingEntityOrOtherMeansOfIdentificationFromEndOfPrecedingReportingPeriod', 'explanation of a change of name', false]];
/** RTS Annex IV paragraph 7: starting points of the statements. */
const ROOTS: [string, string[]][] = [['statement of financial position', ['StatementOfFinancialPositionAbstract']], ['income statement', ['IncomeStatementAbstract', 'StatementOfProfitOrLossAndOtherComprehensiveIncomeAbstract', 'StatementOfComprehensiveIncomeAbstract']], ['cash flow statement', ['StatementOfCashFlowsAbstract']], ['statement of changes in equity', ['StatementOfChangesInEquityAbstract', 'StatementOfChangesInNetAssetsAvailableForBenefitsAbstract']]];
function statements(c: Ctx) {
  if (!c.dts.concepts.size || !c.extSchemas.length) return; const tagged = new Set(c.inst.facts.map(f => local(f))), file = path(c.docs[0]!), ref2 = 'RTS on ESEF Annex II paragraph 2';
  const must = MARKUPS.filter(m => m[2] && !tagged.has(m[0])), may = MARKUPS.filter(m => !m[2] && !tagged.has(m[0]));
  if (must.length) c.add({ code: 'missingMandatoryMarkups', severity: 'warning', message: `Not tagged: ${must.map(m => `${m[1]} (${m[0]})`).join(', ')}. IFRS statements normally disclose ${must.length === 1 ? 'it' : 'them'}, and what is disclosed must be tagged. Needs the company: check whether the report says it.`, ref: ref2, file, confidence: 0.7 });
  if (may.length) c.add({ code: 'missingMandatoryMarkups', severity: 'info', message: `Needs the company: tag ${may.map(m => m[1]).join(', ')} if the report discloses ${may.length === 1 ? 'it' : 'them'}.`, ref: ref2, file, confidence: 0.3 });
  const used = new Set(c.dts.rels(AR.parentChild).filter(a => c.isExt(a.doc)).flatMap(a => [a.from, a.to].map(k => k.replace(/^.*[#_}]/, '')))), miss = ROOTS.filter(r => !r[1].some(x => used.has(x)));
  if (miss.length) c.add({ code: 'missingPrimaryFinancialStatement', severity: miss.length === ROOTS.length ? 'error' : 'info', message: miss.length === ROOTS.length ? 'The company taxonomy contains none of the primary financial statements: its presentation must start each of them with the element set by the RTS, such as StatementOfFinancialPositionAbstract.' : `The company taxonomy has no ${miss.map(m => m[0]).join(', ')}. If the report contains ${miss.length === 1 ? 'it' : 'them'}, start its presentation with ${miss.map(m => m[1][0]).join(', ')}.`, ref: 'RTS on ESEF Annex II paragraph 1; Annex IV paragraph 7', file: miss.length === ROOTS.length ? pathOf(c) : file, confidence: miss.length === ROOTS.length ? 1 : 0.5 });
}
const pathOf = (c: Ctx) => { const d = c.extLinkbases.find(x => [...x.root.elements()].some(e => e.local === 'presentationLink')) ?? c.extSchemas[0]!; return path(d); };

// ---------------------------------------------------------------- images, scripts, styles, references
type Kind = 'image' | 'other';
/** Real format of an image from its first bytes, as a binary string. */
export function sniff(b: string): string {
  if (b.startsWith('\x89PNG')) return 'png'; if (b.startsWith('\xff\xd8\xff')) return 'jpeg'; if (/^GIF8[79]a/.test(b)) return 'gif'; if (/^BM/.test(b)) return 'bmp'; if (b.startsWith('II*\0') || b.startsWith('MM\0*')) return 'tiff'; if (/^RIFF[\s\S]{4}WEBP/.test(b)) return 'webp'; if (b.startsWith('\0\0\x01\0')) return 'ico'; if (/^[\s\S]{4}ftypavi[fs]/.test(b)) return 'avif'; if (/^[\s\S]{4}ftyp(hei|mif)/.test(b)) return 'heic'; if (b.startsWith('%PDF')) return 'pdf';
  return /<(?:\w+:)?svg[\s>]/i.test(b) ? 'svg' : '';
}
const OK = new Set(['png', 'gif', 'svg', 'jpeg']), MIME: Record<string, string> = { 'image/png': 'png', 'image/gif': 'gif', 'image/jpeg': 'jpeg', 'image/svg+xml': 'svg' }, EXT: Record<string, string> = { jpg: 'jpeg', jpeg: 'jpeg', jpe: 'jpeg', jfif: 'jpeg', tif: 'tiff', svgz: 'svg' };
const binary = (b: Uint8Array) => { let r = ''; for (let i = 0; i < b.length; i += 8192) r += String.fromCharCode(...b.subarray(i, i + 8192)); return r; };
const JS_TYPE = /^(|module|text\/babel|(?:text|application)\/(?:x-)?(?:java|ecma|live|vb|j)script.*)$/i, CODE_MIME = /^(?:text\/html|application\/xhtml\+xml|(?:text|application)\/(?:x-)?(?:java|ecma|vb)script|application\/(?:x-shockwave-flash|java-archive|x-java.*))$/i;
const CSS_CODE = /\bexpression\s*\(|-moz-binding\s*:|\bbehaviou?r\s*:\s*url|javascript\s*:/i, OUTSIDE = /^(?:[a-z][a-z0-9+.-]*:|[\\/]{2})/i;
/** Script inside an SVG image: script elements, on… handlers, javascript: links. */
const SVG_CODE = /<(?:\w+:)?script\b|<[^<>]*\son[a-z]+\s*=\s*["']|["']\s*javascript\s*:/i;

function content(c: Ctx, alone: boolean) {
  const ref = (inlineRef: string, aloneRef: string) => alone ? G(aloneRef) : G(inlineRef); const codeAt: { el: XEl; what: string }[] = [], links = new Map<string, XEl>(), absent = new Map<string, XEl>(), notB64: XEl[] = [], base: XEl[] = [], mail: XEl[] = [], css: { el: XEl; doc: XDoc }[] = [], inlineCss: { el: XEl; doc: XDoc }[] = [];
  const images = new Map<string, { els: XEl[]; why: string }>(), note = (code: string, why: string, el: XEl) => { const k = code + '|' + why, g = images.get(k); if (g) g.els.push(el); else images.set(k, { els: [el], why }); };
  const seenImg = new Set<string>(), readCss = new Set<string>(); const code = (el: XEl, what: string) => { codeAt.push({ el, what }); };
  const svg = (text: string, el: XEl) => { if (SVG_CODE.test(text)) code(el, 'a script inside an SVG image'); if (/href\s*=\s*["'](?:https?:)?\/\//i.test(text)) for (const m of text.matchAll(/<(?!a[\s>])[\w:]+\b[^<>]*?\bhref\s*=\s*["']((?:https?:)?\/\/[^"']*)/gi)) links.set(m[1]!, links.get(m[1]!) ?? el); };
  const checkImage = (b: string, declared: string, how: 'mime' | 'ext', label: string, el: XEl) => {
    const real = sniff(b); if (real === 'svg') svg(b, el);
    if (how === 'mime' && !/^image\/.+/.test(declared)) { note('MIMETypeNotSpecified', `state no image type; write data:image/${real === 'svg' ? 'svg+xml' : real || 'png'};base64`, el); if (!real || OK.has(real)) return; }
    const said = how === 'mime' ? MIME[declared] ?? '' : EXT[declared] ?? declared;
    if (real ? !OK.has(real) : !OK.has(said)) return note('imageFormatNotSupported', `in ${(real || declared || 'an unknown format').toUpperCase()} format`, el);
    if (real !== said) note(how === 'mime' ? 'incorrectMIMETypeSpecified' : 'imageDoesNotMatchItsFileExtension', how === 'mime' ? `declared as ${declared} but ${real ? `${real.toUpperCase()} inside` : 'not readable as such'}` : `named ${label} but ${real ? `${real.toUpperCase()} inside` : 'not readable as such'}`, el);
  };
  const resource = (url: string, el: XEl, kind: Kind, from: string) => {
    const u = url.trim(); if (!u || u[0] === '#' || /^(?:about:blank|blob:)/i.test(u)) return;
    if (/^data:/i.test(u)) {
      const comma = u.indexOf(','), head = u.slice(5, comma < 0 ? 0 : Math.min(comma, 300)).trim(), mime = head.split(';')[0]!.trim().toLowerCase(); if (CODE_MIME.test(mime)) return code(el, `embedded ${mime}`); if (kind !== 'image' && !mime.startsWith('image')) return;
      const k = `${u.length}|${u.slice(comma, comma + 200)}|${u.slice(-40)}|${head}`; if (seenImg.has(k) && u.length > 400) return; seenImg.add(k); const b64 = /;\s*base64\s*$/i.test(head);
      if (!b64) { notB64.push(el); let t = u.slice(comma + 1); try { t = decodeURIComponent(t); } catch { /* keep as written */ } if (/<(?:\w+:)?svg[\s>]/i.test(t)) svg(t, el); return; }
      const full = (a: number, z: number) => { try { const t = u.slice(a, z).replace(/&#(?:x[0-9a-f]+|\d+);|%0[ad]|\s+/gi, ''); return atob(t.slice(0, t.length - (t.length % 4 === 1 ? 1 : 0))); } catch { return ''; } }; let b = full(comma + 1, Math.min(u.length, comma + 1 + 1200)); const r = sniff(b); if (r === 'svg' || (!r && (mime.includes('svg') || /^[\s\ufeff\u00ef\u00bb\u00bf]*</.test(b)))) b = full(comma + 1, u.length); return checkImage(b, mime, 'mime', '', el);
    }
    if (/^javascript:/i.test(u)) return code(el, 'a javascript: address'); if (OUTSIDE.test(u)) { if (!links.has(u)) links.set(u, el); return; }
    const p = pkgPath(resolveUri(from, u).split(/[?#]/)[0]!), f = c.pkg.files.get(p); if (!f) { if (!absent.has(u)) absent.set(u, el); return; }
    const ext = /\.([^./]+)$/.exec(p)?.[1]?.toLowerCase() ?? ''; if (/^(js|mjs|vbs|swf|jar|class|exe)$/.test(ext)) return code(el, `the file ${p.split('/').pop()}`); if (seenImg.has(p)) return;
    if (ext === 'css') { if (!readCss.has(p)) { readCss.add(p); sheet(new TextDecoder().decode(f), el, from.startsWith(PKG) ? resolveUri(from, u) : from); } } else if (kind === 'image' || ext in EXT || OK.has(ext)) { seenImg.add(p); checkImage(binary(sniff(binary(f.subarray(0, 1024))) || f.length > 5e6 ? (sniff(binary(f.subarray(0, 1024))) === 'svg' ? f : f.subarray(0, 1024)) : f), ext, 'ext', p.split('/').pop()!, el); }
  };
  const sheet = (t: string, el: XEl, from: string) => {
    if (CSS_CODE.test(t)) code(el, 'script in a style'); for (let i = t.indexOf('url('); i >= 0;) { let a = i + 4; while (t.charCodeAt(a) <= 32) a++; const q = t[a] === '"' || t[a] === "'" ? t[a]! : ''; const z = t.indexOf(q || ')', a + (q ? 1 : 0)); if (z < 0) break; const u = t.slice(a + (q ? 1 : 0), z); if (!/^\s*data:(?!image|;|,|text\/html)/i.test(u)) resource(u, el, 'other', from); else if (/^\s*data:image/i.test(u)) resource(u, el, 'image', from); i = t.indexOf('url(', z); }
    if (t.includes('@import')) for (const m of t.matchAll(/@import\s+["']([^"']+)["']/g)) resource(m[1]!, el, 'other', from);
  };
  for (const d of c.docs) {
    for (const p of d.pis) if (p.target === 'xml-stylesheet') { const h = /\bhref\s*=\s*["']([^"']*)/.exec(p.body)?.[1]; if (h) { css.push({ el: d.root, doc: d }); resource(h, d.root, 'other', d.uri); } }
    for (const e of d.root.walk()) {
      const l = e.local; if (e.ns === NS.xhtml || e.ns === '' || e.ns === 'http://www.w3.org/2000/svg') switch (l) {
        case 'script': if (JS_TYPE.test((e.attr('type') ?? '').trim()) || e.attr('src') !== undefined) code(e, 'a script'); if (e.attr('src')) { const u = e.attr('src')!; if (OUTSIDE.test(u.trim()) && !/^data:/i.test(u)) links.set(u, e); } break;
        case 'applet': code(e, 'a Java applet'); break;
        case 'object': case 'embed': { const u = e.attr('data') ?? e.attr('src') ?? '', t = (e.attr('type') ?? '').toLowerCase(); if (/flash|java|script|x-silverlight/.test(t) || CODE_MIME.test(t)) code(e, `an embedded ${t} object`); else if (u) resource(u, e, t.startsWith('image/') || /^data:image/i.test(u) ? 'image' : 'other', d.uri); break; }
        case 'iframe': case 'frame': { if (e.attr('srcdoc') !== undefined) code(e, 'an embedded page'); const u = e.attr('src'); if (u) resource(u, e, 'other', d.uri); break; }
        case 'img': { const u = e.attr('src'); if (u) resource(u, e, 'image', d.uri); break; }
        case 'input': if (e.attr('type') === 'image' && e.attr('src')) resource(e.attr('src')!, e, 'image', d.uri); break;
        case 'audio': case 'video': case 'track': case 'source': if (e.attr('src')) resource(e.attr('src')!, e, 'other', d.uri); if (e.attr('poster')) resource(e.attr('poster')!, e, 'image', d.uri); break;
        case 'image': case 'use': { const u = e.attr('href', NS.xlink) ?? e.attr('href'); if (u) resource(u, e, l === 'image' ? 'image' : 'other', d.uri); break; }
        case 'svg': note('imageFormatNotSupported', 'drawn as <svg> directly in the page; put the SVG in an <img> element', e); break;
        case 'link': if (/\bstylesheet\b/i.test(e.attr('rel') ?? '')) { css.push({ el: e, doc: d }); if (e.attr('href')) resource(e.attr('href')!, e, 'other', d.uri); } else if (/\bicon\b/i.test(e.attr('rel') ?? '') && e.attr('href')) resource(e.attr('href')!, e, 'other', d.uri); break;
        case 'style': { const t = e.text(); if (t.trim()) inlineCss.push({ el: e, doc: d }); if (/@import/.test(t)) css.push({ el: e, doc: d }); sheet(t, e, d.uri); break; }
        case 'base': base.push(e); break;
      }
      for (const a of e.attrs) {
        const n = a.local; if (a.ns === '') { if (n === 'style') { if (/url\(|javascript|expression|behavio|binding/i.test(a.value)) sheet(a.value, e, d.uri); } else if (n === 'background' && l !== 'svg' && e.ns === NS.xhtml) resource(a.value, e, 'image', d.uri); else if (n === 'href' || n === 'action') { if (/^\s*(?:java|vb)script\s*:/i.test(a.value)) code(e, 'a link that runs a script'); else if (n === 'href' && l === 'a' && /^\s*mailto:/i.test(a.value)) mail.push(e); } else if (n.length > 3 && n.charCodeAt(0) === 111 && n.charCodeAt(1) === 110 && /^on[a-z]+$/.test(n) && e.ns !== NS.ix) code(e, `an ${n} handler`); }
        else if (n === 'base' && a.ns === NS.xml) base.push(e);
      }
    }
  }
  const g251 = ref('2.5.1', '4.1.3');
  group(c, 'executableCodePresent', codeAt.map(x => x.el), n => `The report contains ${[...new Set(codeAt.map(x => x.what))].slice(0, 4).join(', ')}${n > 1 ? ` (${n} places)` : ''}. A filed report may hold no code that runs, including Inline XBRL viewers: remove it.`, { ref: alone ? g251 : 'RTS on ESEF Annex IV paragraph 14; ' + g251 });
  const L = [...links]; group(c, alone ? 'xHTMLDocumentContainsExternalReferences' : 'inlineXbrlDocumentContainsExternalReferences', L.map(x => x[1]), n => `The report loads ${s(n, 'file')} from outside the package, for example ${short(L[0]![0], 100)}. Put ${n === 1 ? 'it' : 'them'} in the report or the package. Links that a reader clicks are fine.`, { ref: ref('3.5.1', '4.1.6') });
  const A = [...absent]; group(c, alone ? 'xHTMLDocumentContainsExternalReferences' : 'inlineXbrlDocumentContainsExternalReferences', A.map(x => x[1]), n => `The report uses ${s(n, 'file')} that ${n === 1 ? 'is' : 'are'} not in ${c.pkg.container === 'file' ? 'what was checked' : 'the package'}, for example ${short(A[0]![0], 100)}. Readers will not see ${n === 1 ? 'it' : 'them'}.`, { severity: c.pkg.container === 'file' ? 'info' : 'warning', ref: ref('3.5.1', '4.1.6') });
  for (const [k, g] of images) { const cd = k.slice(0, k.indexOf('|')); group(c, cd, g.els, n => `${s(n, 'image')} ${g.why}. ${cd === 'imageFormatNotSupported' ? 'Use PNG, GIF, SVG or JPEG.' : cd === 'MIMETypeNotSpecified' ? '' : 'Correct the type, or save the image again.'}`.trim(), { ref: g251 }); }
  group(c, 'embeddedImageNotUsingBase64Encoding', notB64, n => `${s(n, 'image')} written into the page without base64 encoding. Encode ${n === 1 ? 'it' : 'them'} as data:image/…;base64.`, { severity: alone ? 'warning' : 'info', ref: ref('2.5.1', '4.1.3') });
  group(c, 'mailtoLinkUsed', mail, n => `${s(n, 'e-mail address', 'e-mail addresses')} written as a mailto link. ESMA asks for plain text: remove the link and keep the address.`, { severity: 'info', ref: g251 });
  if (!alone) group(c, 'htmlOrXmlBaseUsed', base, () => 'The report sets a base address (<base> or xml:base), which can break its links to files. Remove it.', { ref: G('2.4.2') });
  if (c.docs.length > 1) for (const d of new Set(inlineCss.map(x => x.doc))) group(c, 'embeddedCssForMultiHtmlIXbrlDocumentSets', inlineCss.filter(x => x.doc === d).map(x => x.el), () => `${path(d).split('/').pop()} carries its own styles. The report has ${c.docs.length} files: put the styles in one CSS file of the package.`, { severity: 'warning', ref: G('2.5.4') });
  else group(c, alone ? 'externalCssFileForXhtmlDocument' : 'externalCssFileForSingleIXbrlDocument', css.map(x => x.el), () => 'The styles are in a separate CSS file. A report made of one file should carry them inside it, in a <style> element.', { severity: 'warning', ref: ref('2.5.4', '4.1.4') });
}
