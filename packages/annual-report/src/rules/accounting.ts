/** Do the tagged numbers agree with each other? Goes beyond format: these are mistakes a format validator accepts. */
import type { Ctx, RuleSet } from '../engine.ts';
import { ctxKey, unitKey, type Fact } from '../ixbrl.ts';
import type { Evidence } from '../findings.ts';
import { fileOf } from '../engine.ts';

export const fmt = (n: number) => n.toLocaleString('en-GB', { maximumFractionDigits: 2 });
export const evidence = (f: Fact, label?: string): Evidence => ({ factIdx: f.idx, file: fileOf(f.el.doc.uri), line: f.el.line(), elementId: f.id, shown: f.shown.trim().slice(0, 80), label: label ?? f.name, value: f.value.slice(0, 40) });
/** Half a unit of the last digit actually shown: filers often state decimals="0" on figures printed in thousands. */
export const slack = (f: Fact) => { const shown = f.scale - (/[.,](\d{1,2})$/.exec(f.shown.trim())?.[1]?.length ?? 0), dec = f.decimals === undefined || f.decimals === 'INF' || f.decimals === '' ? -Infinity : -Number(f.decimals); return f.num === 0 && f.shown.trim() === '0' ? 0 : 0.5 * 10 ** Math.max(shown, dec); };
/** Brackets often sit outside the tag: look at the characters around it in the same cell. */
export const shownNegative = (f: Fact): boolean => { const p = f.el.parent; if (!p) return false; const i = p.children.indexOf(f.el); const b = p.children[i - 1], a = p.children[i + 1]; return /[(\-−–]\s*$/.test(typeof b === 'string' ? b : '') || (/^\s*\)/.test(typeof a === 'string' ? a : '')) || /^\s*[(\-−–]\s*\d/.test(f.shown); };
const nodims = (f: Fact) => f.ctx && !Object.keys(f.ctx.dims).length && !Object.keys(f.ctx.typed).length;
export const when = (f: Fact) => f.ctx?.instant ?? `${f.ctx?.start} to ${f.ctx?.end}`;

export const accounting: RuleSet = { name: 'accounting', run(c: Ctx) {
  if (!c.tagged) return; const by = new Map<string, Fact[]>(); for (const f of c.inst.facts) if (f.num !== undefined && !f.nil && f.key.includes('/ifrs-full#')) { const k = f.key.slice(f.key.indexOf('#') + 1); (by.get(k) ?? by.set(k, []).get(k)!).push(f); }
  const all = (n: string) => (by.get(n) ?? []).filter(nodims); const at = (n: string, f: Fact) => all(n).find(x => ctxKey(x.ctx) === ctxKey(f.ctx) && unitKey(x.unit) === unitKey(f.unit));
  const said = new Set<string>();
  const eq = (code: string, a: Fact, parts: [Fact, 1 | -1][], text: string) => {
    const sum = parts.reduce((s, [p, w]) => s + w * p.num!, 0), tol = slack(a) + parts.reduce((s, [p]) => s + slack(p), 0) + 1e-6, d = a.num! - sum; if (Math.abs(d) <= tol) return;
    const id = `${code}|${ctxKey(a.ctx)}|${a.num}|${sum}`; if (said.has(id)) return; said.add(id);
    // Which single sign flip repairs it? That is the likely mistake, and brackets on the page confirm it.
    const flip = parts.filter(([p, w]) => p.num && Math.abs(a.num! - (sum - 2 * w * p.num!)) <= tol).map(([p]) => p).sort((x, y) => +shownNegative(y) - +shownNegative(x))[0];
    const why = flip ? `. It adds up if ${flip.name} is ${fmt(-flip.num!)}: the tag has the wrong sign${shownNegative(flip) && flip.num! > 0 ? ', and the page shows it in brackets' : ''}` : '';
    c.add({ code: flip ? 'wrongSign' : code, source: 'accounting', message: `${text} (${when(a)}): ${fmt(a.num!)} against ${fmt(sum)}, difference ${fmt(d)}${why}`, ref: 'Arithmetic between tagged figures', el: (flip ?? a).el, evidence: [...(flip ? [evidence(flip)] : []), evidence(a), ...parts.filter(([p]) => p !== flip).map(([p]) => evidence(p))], confidence: flip ? 0.97 : 0.85 });
  };
  for (const a of all('Assets')) { const el = at('EquityAndLiabilities', a), e = at('Equity', a), l = at('Liabilities', a); if (el) eq('balanceSheetDoesNotBalance', a, [[el, 1]], 'Total assets differ from total equity and liabilities'); else if (e && l) eq('balanceSheetDoesNotBalance', a, [[e, 1], [l, 1]], 'Total assets differ from equity plus liabilities'); const ca = at('CurrentAssets', a), na = at('NoncurrentAssets', a); const hs = at('NoncurrentAssetsOrDisposalGroupsClassifiedAsHeldForSaleOrAsHeldForDistributionToOwners', a); if (ca && na && !(Math.abs(a.num! - ca.num! - na.num!) <= slack(a) + slack(ca) + slack(na)) && hs) eq('assetsDoNotAddUp', a, [[ca, 1], [na, 1], [hs, 1]], 'Total assets differ from current, non-current and held-for-sale assets'); else if (ca && na && !hs) eq('assetsDoNotAddUp', a, [[ca, 1], [na, 1]], 'Total assets differ from current plus non-current assets'); }
  for (const p of all('ProfitLoss')) { const o = at('ProfitLossAttributableToOwnersOfParent', p), n = at('ProfitLossAttributableToNoncontrollingInterests', p); if (o && n) eq('profitSplitDoesNotAddUp', p, [[o, 1], [n, 1]], 'Profit differs from the shares of owners and minorities'); const ci = at('ComprehensiveIncome', p), oci = at('OtherComprehensiveIncome', p); if (ci && oci) eq('comprehensiveIncomeDoesNotAddUp', ci, [[p, 1], [oci, 1]], 'Comprehensive income differs from profit plus other comprehensive income'); }
  for (const e of all('Equity')) { const o = at('EquityAttributableToOwnersOfParent', e), n = at('NoncontrollingInterests', e); if (o && n) eq('equitySplitDoesNotAddUp', e, [[o, 1], [n, 1]], 'Equity differs from the shares of owners and minorities'); }
  const months = (f: Fact) => f.ctx?.start && f.ctx.end ? (Date.parse(f.ctx.end) - Date.parse(f.ctx.start)) / 2.63e9 : 0;
  for (const n of ['BasicEarningsLossPerShare', 'DilutedEarningsLossPerShare']) for (const f of all(n)) { const p = at0(all('ProfitLossAttributableToOwnersOfParent'), f) ?? at0(all('ProfitLoss'), f); if (p && Math.abs(p.num!) > slack(p) * 4 && Math.abs(f.num!) > slack(f) * 2 && Math.sign(p.num!) !== Math.sign(f.num!)) c.add({ code: 'epsSignContradictsProfit', source: 'accounting', message: `${f.name} is ${fmt(f.num!)} but profit for owners is ${fmt(p.num!)} (${when(f)})`, ref: 'IAS 33: earnings per share follow the sign of the profit attributable', el: f.el, evidence: [evidence(f), evidence(p)], confidence: 0.9 }); }
  /** Same data point, two scales: a figure exactly 1,000 or 1,000,000 times its duplicate. */
  const dup = new Map<string, Fact[]>(); for (const l of by.values()) for (const f of l) { const k = `${f.key}|${ctxKey(f.ctx)}|${unitKey(f.unit)}`; (dup.get(k) ?? dup.set(k, []).get(k)!).push(f); }
  for (const l of dup.values()) for (const f of l.slice(1)) { const r = Math.abs(l[0]!.num! / f.num!); if (l[0]!.num && f.num) for (const s of [1e3, 1e6, 1e-3, 1e-6]) if (Math.abs(r / s - 1) < 0.002) { c.add({ code: 'scaleContradiction', source: 'accounting', message: `${f.name} (${when(f)}) is tagged twice, ${fmt(l[0]!.num!)} and ${fmt(f.num)}: one has the wrong scale`, el: f.el, evidence: [evidence(l[0]!), evidence(f)], confidence: 0.97 }); break; } else if (l[0]!.num === -f.num) { c.add({ code: 'signContradiction', source: 'accounting', message: `${f.name} (${when(f)}) is tagged twice with opposite signs, ${fmt(l[0]!.num!)} and ${fmt(f.num)}`, el: f.el, evidence: [evidence(l[0]!), evidence(f)], confidence: 0.95 }); break; } }
  /** Year-on-year jump of about 1,000 times in a figure that rarely moves so: likely scale error in one column. */
  for (const n of ['Assets', 'Equity', 'Revenue', 'EquityAndLiabilities', 'IssuedCapital']) { const l = all(n).filter(f => f.num); for (const a of l) for (const b of l) if (a.idx < b.idx && (n !== 'Revenue' || Math.abs(months(a) - months(b)) < 0.5)) { const r = Math.abs(a.num! / b.num!); if (r > 700 && r < 1400) c.add({ code: 'scaleJumpBetweenYears', source: 'accounting', severity: 'warning', message: `${a.name} is ${fmt(a.num!)} (${when(a)}) and ${fmt(b.num!)} (${when(b)}): about 1,000 times apart, check the scale`, el: b.el, evidence: [evidence(a), evidence(b)], confidence: 0.8 }); } }
  /** Cash in the cash flow statement ends where the balance sheet starts from. */
  function at0(l: Fact[], f: Fact) { return l.find(x => ctxKey(x.ctx) === ctxKey(f.ctx)); }
} };
