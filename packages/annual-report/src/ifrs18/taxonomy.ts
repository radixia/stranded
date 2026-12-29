/** Finds the element an IFRS 18 statement may use for a line in a given category, or designs the extension (ESMA IFRS 18 guidance IG 2 to IG 6). */
import type { BaseLabels, BaseTaxonomy } from '../base.ts';
import type { Category, Row, Target } from './types.ts';

const CAT = /, (operating|investing|financing|income taxes|discontinued operations)$/;
const SUFFIX: Record<Category, string> = { operating: 'Operating', investing: 'Investing', financing: 'Financing', 'income taxes': 'IncomeTaxes', 'discontinued operations': 'DiscontinuedOperations' };
export interface Element { local: string; label: string; category?: Category; /** Guidance label forbids it in the statement. */ notesOnly: boolean; balance: string }
export interface Taxonomy18 { version: string; /** ", operating" and so on, as the taxonomy writes it in the report's language. */ suffix(c: Category): string; localLabel(local: string): string | undefined; get(local: string): Element | undefined; ias1Label(local: string): string | undefined; ias1Balance(local: string): '' | 'debit' | 'credit' }

export function taxonomy18(base: BaseTaxonomy, ifrs18: BaseLabels, ias1?: BaseLabels, ias1Local?: BaseLabels, local18?: BaseLabels): Taxonomy18 {
  const votes = new Map<string, Map<string, number>>(); if (local18) for (const [i, l] of Object.entries(ifrs18.std)) { const c = CAT.exec(l)?.[1], x = local18.std[+i]; if (!c || !x?.includes(', ')) continue; const m = votes.get(c) ?? new Map<string, number>(); votes.set(c, m); const s = x.slice(x.lastIndexOf(', ') + 2); m.set(s, (m.get(s) ?? 0) + 1); }
  const at = new Map<string, number>(); base.concepts.forEach((c, i) => { if (/ifrs-full$/.test(base.ns[c[0]]!)) at.set(c[1], i); });
  return { version: base.version, suffix: c => [...(votes.get(c) ?? [])].sort((a, b) => b[1] - a[1])[0]?.[0] ?? c, localLabel(local) { const i = at.get(local); return i === undefined ? undefined : local18?.std[i]; },
    get(local) { const i = at.get(local); if (i === undefined) return undefined; const label = ifrs18.std[i]; if (!label) return undefined; const g = ifrs18.guidance?.[i] ?? '';
      if (/non-restated comparative/i.test(g)) return undefined; // retired elements kept for old comparatives only
      return { local, label, category: CAT.exec(label)?.[1] as Category | undefined, notesOnly: /^do not use this line-item/i.test(g), balance: base.concepts[i]![6] }; },
    ias1Label(local) { const i = at.get(local); return i === undefined ? undefined : ias1Local?.std[i] ?? ias1?.std[i] ?? ifrs18.std[i]; },
    ias1Balance(local) { const i = at.get(local); return i === undefined ? '' : base.concepts[i]![6] as '' | 'debit' | 'credit'; } };
}
/** IAS 1 elements that were retired, and the IFRS 18 element with the same meaning in one category. */
const SAME: Record<string, Partial<Record<Category, string>>> = {
  OtherIncome: { operating: 'OtherOperatingIncomeOperating' }, MiscellaneousOtherOperatingIncome: { operating: 'OtherOperatingIncomeOperating' }, OtherExpenseByNature: { operating: 'OtherOperatingExpensesOperating' }, OtherExpenseByFunction: { operating: 'OtherOperatingExpensesOperating' }, MiscellaneousOtherOperatingExpense: { operating: 'OtherOperatingExpensesOperating' }, OtherGainsLosses: { operating: 'OtherOperatingIncomeExpense' },
  InterestIncomeOnCashAndCashEquivalents: {}, RevenueFromInterest: { }, RentalIncomeFromInvestmentProperty: { operating: 'RentalIncome', investing: 'RentalIncomeInvesting' },
};
/** Issuers may tag a cost as a negative income, so words count more than the balance attribute. */
const COST = /expens|cost|charge|spese|oneri|accantonament|rettific|provision|loss|perdit|aufwand/, INCOME = /income|revenue|gain|proventi|ricavi|utili|ertr[äa]g/;
const usable = (e: Element | undefined, c: Category) => !!e && !e.notesOnly && e.category === c;
const cut = (s: string) => s.replace(CAT, '');
export const pfx = (l: string) => 'ifrs-full:' + l;

/** Wider anchors by category, most specific first; `t` is the element name (and labels) in lower case. */
function widerFor(category: Category, t: string, expense: boolean): string {
  if (category === 'operating') { if (/employee|staff|personale/.test(t) && expense) return 'EmployeeBenefitsExpense'; if (/interest/.test(t)) return expense ? 'InterestExpenseOperating' : 'InterestRevenueExpense'; if (/depreciation|amorti[sz]ation|ammortament/.test(t) && !/cost/.test(t)) return 'DepreciationAmortisationAndImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss'; if (/reinsurance/.test(t)) return 'IncomeExpensesFromReinsuranceContractsHeldOtherThanFinanceIncomeExpenses'; if (/impairment|write.?(off|down)/.test(t)) return 'ImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLossOperating'; return expense ? 'OperatingExpense' : 'RevenueAndOperatingIncome'; }
  if (category === 'investing') { if (/ifrs ?9|credit loss/.test(t) && expense) return 'ImpairmentLossImpairmentGainAndReversalOfImpairmentLossDeterminedInAccordanceWithIFRS9Investing'; return expense ? 'OperatingProfitLossAndAllIncomeExpensesClassifiedInInvestingCategory' : 'InvestmentIncomeInvesting'; }
  if (category === 'financing') return /interest expense/.test(t) ? 'InterestExpenseFinancing' : 'ProfitLossBeforeTax';
  return category === 'income taxes' ? 'IncomeTaxExpenseContinuingOperations' : 'ProfitLossFromDiscontinuedOperations';
}
export function targetFor(row: Pick<Row, 'local' | 'label' | 'ext' | 'wider' | 'narrower' | 'balance' | 'labels' | 'fromNote'>, category: Category, tx: Taxonomy18, prefer?: string, effect = 0): Target {
  const core = (e: Element, why: string): Target => ({ concept: pfx(e.local), label: e.label, extension: false, why });
  if (prefer) { const e = tx.get(prefer); if (e && usable(e, category)) return core(e, 'IFRS 18 element for this item in this category (IG 2).'); }
  if (!row.ext) {
    const own = tx.get(row.local); if (own && usable(own, category)) return core(own, 'The element already used carries this category in the IFRS 18 taxonomy (IG 2).');
    for (const l of [row.local + SUFFIX[category], SAME[row.local]?.[category]]) { const e = l ? tx.get(l) : undefined; if (e && usable(e, category)) return core(e, own?.notesOnly ? 'The element used under IAS 1 is reserved for the notes; this is its version for the category (IG 2).' : 'Closest IFRS 18 element for this category; the IAS 1 element was retired (IG 2).'); }
  }
  const t = [row.local.replace(/([a-z])([A-Z])/g, '$1 $2'), ...row.labels].join(' ').toLowerCase(), expense = INCOME.test(t) ? COST.test(t) && effect < 0 : COST.test(t) || (effect ? effect < 0 : row.balance === 'debit');
  const own = tx.get(row.local), name = row.ext ? row.local : row.local + SUFFIX[category], label = `${cut(row.ext ? row.labels[0] ?? row.label : tx.localLabel(row.local) ?? own?.label ?? tx.ias1Label(row.local) ?? row.label)}, ${tx.suffix(category)}`;
  const kept = row.wider.filter(w => usable(tx.get(w), category)); const w = kept.length ? kept : [widerFor(category, t, expense)]; const narrower = row.narrower.filter(n => tx.get(n)?.category === category);
  if (!row.ext && category === 'financing' && /^Finance(Costs|IncomeCost)$|^OtherFinanceCost$/.test(row.local)) narrower.push('InterestExpenseFinancing');
  return { concept: 'ext:' + name, label, extension: true, ...(row.ext && !row.fromNote ? { retained: true } : {}), wider: w.map(pfx), ...(narrower.length ? { narrower: narrower.map(pfx) } : {}),
    why: row.fromNote ? 'Item shown only in the notes until now; no core element was matched to it, so an extension in this category is proposed (IG 3 to IG 5).' : row.ext ? 'Own element kept because its meaning is unchanged; its label now shows the category and its anchor is checked against it (IG 3, IG 5, IG 6).' : `No core element carries this item in the ${category} category, so an extension is needed (IG 4), anchored within the category where possible (IG 5).` };
}
