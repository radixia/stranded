import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { canonicalJson, restate, sealForecast, taxonomy18, verifySeal, type Answers, type RestateInput, type Restatement, type Row } from '../src/ifrs18/index.ts';
import { NoteText } from '../src/ifrs18/notes.ts';
import type { BaseLabels, BaseTaxonomy } from '../src/base.ts';

// A few concepts with the labels of the IFRS 18 taxonomy, enough to run without the data folder.
const O = ', operating', C: [string, string, string, string?][] = [['Revenue', 'credit', 'Revenue' + O], ['RawMaterialsAndConsumablesUsed', 'debit', 'Raw materials and consumables used' + O], ['EmployeeBenefitsExpense', 'debit', 'Employee benefits expenses' + O], ['DepreciationAndAmortisationExpenseOperating', 'debit', 'Depreciation and amortisation expense' + O], ['DepreciationAndAmortisationExpense', 'debit', 'Depreciation and amortisation expense', 'Do not use this line-item element for the statement'],
  ['CostOfSales', 'debit', 'Cost of sales' + O], ['DistributionCosts', 'debit', 'Selling expenses' + O], ['AdministrativeExpense', 'debit', 'General and administrative expenses' + O], ['OtherOperatingIncomeOperating', 'credit', 'Other operating income' + O], ['IncomeTaxExpenseContinuingOperations', 'debit', 'Income tax expense (income), income taxes'], ['InterestExpenseFinancing', 'debit', 'Interest expense, financing'], ['InterestExpenseOperating', 'debit', 'Interest expense' + O], ['InterestRevenueExpense', 'credit', 'Interest revenue (expense)' + O],
  ['ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod', 'credit', 'Share of profit (loss) of associates and joint ventures, investing'], ['RentalIncome', 'credit', 'Rental income' + O], ['RentalIncomeInvesting', 'credit', 'Rental income, investing'], ['GainsLossesOnFairValueAdjustmentInvestmentPropertyOperating', 'credit', 'Fair value gains (losses) on investment property' + O], ['GainsLossesOnFairValueAdjustmentInvestmentPropertyInvesting', 'credit', 'Fair value gains (losses) on investment property, investing'],
  ['FeeAndCommissionIncome', 'credit', 'Fee and commission income' + O], ['FinanceCosts', 'debit', ''], ['FinanceIncome', 'credit', ''], ['OtherIncome', 'credit', ''], ['InterestExpense', 'debit', ''], ['GainsLossesOnFairValueAdjustmentInvestmentProperty', 'credit', ''], ['RentalIncomeFromInvestmentProperty', 'credit', ''], ['OperatingProfitLossOperating', 'credit', 'Operating profit or loss'], ['ProfitLoss', 'credit', 'Profit (loss)']];
const BAL = Object.fromEntries(C.map(([l, b]) => [l, b])) as Record<string, 'debit' | 'credit'>;
const base = { version: '2025-03-27', ns: ['https://xbrl.ifrs.org/taxonomy/2025-03-27/ifrs-full'], concepts: C.map(([l, b]) => [0, l, 0, 0, 0, 0, b]) } as unknown as BaseTaxonomy;
const labels = { std: Object.fromEntries(C.flatMap(([, , l], i) => l ? [[i, l]] : [])), guidance: Object.fromEntries(C.flatMap(([, , , g], i) => g ? [[i, g]] : [])) } as unknown as BaseLabels;
const tx = taxonomy18(base, labels);

/** [element, label, current, prior] as published: expenses positive where the element is a debit. "=" starts a subtotal of every row so far. */
type R = [string, string, number, number, ('debit' | 'credit')?];
function input(rs: R[], more: Partial<RestateInput> = {}): RestateInput {
  const sub = /^(ProfitLossFromOperatingActivities|ProfitLossBeforeTax|ProfitLoss)$/; const rows: Row[] = rs.map(([local, label, a, b, bal], n) => ({ key: `k${n}#${local}`, local, label, ext: !(local in BAL) && !sub.test(local), balance: sub.test(local) ? 'credit' : bal ?? BAL[local] ?? 'credit', values: [a, b], labels: [label], wider: [], narrower: [], unit: 1000 }));
  const calc: RestateInput['calc'] = []; let open: string[] = []; for (const r of rows) { if (sub.test(r.local)) { for (const k of open) { const c = rows.find(x => x.key === k)!; calc.push({ from: r.key, to: k, weight: c.balance === 'debit' ? -1 : 1, role: 'pl' }); } open = [r.key]; } else open.push(r.key); }
  return { lang: 'en', currency: 'EUR', entity: 'INVENTED', period: { start: '2025-01-01', end: '2025-12-31' }, rows, calc, balance: { Assets: 1_000_000 }, cash: [], other: {}, notes: {}, text: '', ...more };
}
const line = (r: Restatement, label: string) => { const l = r.lines.find(x => x.label === label); assert.ok(l, `no line "${label}" in ${r.lines.map(x => x.label).join(', ')}`); return l; };
const op = (r: Restatement) => r.subtotals.find(s => s.name === 'Operating profit or loss')!;
const cat = (r: Restatement, label: string) => line(r, label).parts.map(p => p.category).join('+');
function sound(r: Restatement) { const c = r.checks.find(x => x.code === 'profit unchanged'); assert.equal(c?.ok, true, c?.message); for (const l of r.lines) { if (l.status === 'needs the company') { assert.ok(l.question && l.options!.length > 1, l.label); assert.equal(l.parts.length, 0); } assert.match(l.ref, /^IFRS 18\./); for (const p of l.parts) assert.notEqual(p.target.concept, 'ifrs-full:DepreciationAndAmortisationExpense'); } }

const nature: R[] = [['Revenue', 'Revenue', 900_000, 800_000], ['RawMaterialsAndConsumablesUsed', 'Materials', 400_000, 350_000], ['EmployeeBenefitsExpense', 'Staff', 250_000, 240_000], ['DepreciationAndAmortisationExpense', 'Depreciation', 50_000, 45_000], ['ProfitLossFromOperatingActivities', 'Operating result', 200_000, 165_000],
  ['ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod', 'Share of associates', 10_000, 8_000], ['FinanceIncome', 'Finance income', 6_000, 5_000], ['FinanceCosts', 'Finance costs', 26_000, 28_000], ['ProfitLossBeforeTax', 'Profit before tax', 190_000, 150_000], ['IncomeTaxExpenseContinuingOperations', 'Income tax', 40_000, 30_000], ['ProfitLoss', 'Profit', 150_000, 120_000]];

test('by nature: clear lines are placed, finance lines stay open with a range', () => {
  const r = restate(input(nature), tx); sound(r); assert.equal(r.form, 'by nature'); assert.equal(r.expensesByNature.required, false);
  assert.equal(cat(r, 'Revenue'), 'operating'); assert.equal(cat(r, 'Share of associates'), 'investing'); assert.equal(cat(r, 'Income tax'), 'income taxes');
  assert.equal(line(r, 'Depreciation').parts[0]!.target.concept, 'ifrs-full:DepreciationAndAmortisationExpenseOperating');
  for (const l of ['Finance income', 'Finance costs']) assert.equal(line(r, l).status, 'needs the company');
  assert.deepEqual(op(r).classified, [200_000, 165_000]); assert.deepEqual(op(r).range[0], { low: 174_000, high: 206_000 }); assert.deepEqual(op(r).published, [200_000, 165_000]);
  const o = line(r, 'Finance costs').options!.find(x => x.category === 'operating')!; assert.deepEqual(o.operatingProfit, [174_000, 137_000]);
  const total = r.reconciliation.reduce((t, x) => t + x.ifrs18[0], 0); assert.equal(total, 150_000);
});

test('answers close the range; a split that does not add up, or fits no line, is refused', () => {
  const lines: Answers['lines'] = { FinanceIncome: 'investing', FinanceCosts: [{ category: 'financing', amounts: [-20_000, -24_000] }, { category: 'operating', amounts: [-6_000, -4_000] }] };
  const r = restate(input(nature, { answers: { lines } }), tx); sound(r); assert.deepEqual(op(r).range, [{ low: 194_000, high: 194_000 }, { low: 161_000, high: 161_000 }]); assert.equal(cat(r, 'Finance costs'), 'financing+operating'); assert.ok(line(r, 'Finance costs').answered);
  const bad = restate(input(nature, { answers: { lines: { FinanceCosts: [{ category: 'financing', amounts: [-20_000, -28_000] }], Nowhere: 'operating' } } }), tx); assert.equal(line(bad, 'Finance costs').status, 'needs the company');
  assert.deepEqual(bad.checks.filter(c => !c.ok).map(c => c.code).sort(), ['answer does not add up', 'answer without a line']);
});

test('a note that adds up opens a finance line; vague rows stay with the company and can be answered', () => {
  const text = 'Finance costs 2025 2024 Interest on leases 4,000 5,000 Interest expense on bank loans 15,000 16,000 Interest and other expenses due to bank 5,000 4,000 Other charges 2,000 3,000 Total finance costs 26,000 28,000 The group renewed its credit line.';
  assert.equal(new NoteText(text).breakdown([-26_000, -28_000])?.length, 4);
  const r = restate(input(nature, { text }), tx); sound(r);
  assert.equal(cat(r, 'Interest on leases'), 'financing'); assert.equal(cat(r, 'Interest expense on bank loans'), 'financing'); assert.equal(line(r, 'Interest on leases').status, 'likely');
  const rest = r.lines.find(l => l.id === 'FinanceCosts/rest')!; assert.deepEqual(rest.amounts, [-7_000, -7_000]); assert.match(rest.question!, /Other charges/); assert.match(rest.question!, /due to bank/);
  const closed = restate(input(nature, { text, answers: { lines: { 'FinanceCosts/rest': 'operating', FinanceIncome: 'investing' } } }), tx); sound(closed); assert.deepEqual(op(closed).range[0], { low: 193_000, high: 193_000 });
});

test('a note whose rows do not add up is not used', () => {
  const r = restate(input(nature, { text: 'Interest on leases 4,000 5,000 Interest on loans 15,000 16,000 Total 26,000 28,000 end' }), tx); assert.ok(r.lines.some(l => l.id === 'FinanceCosts' && l.status === 'needs the company'));
});

test('by function: the five expenses by nature are asked for', () => {
  const r = restate(input([['Revenue', 'Revenue', 700_000, 600_000], ['CostOfSales', 'Cost of sales', 420_000, 370_000], ['OtherIncome', 'Other income', 9_000, 7_000], ['DistributionCosts', 'Selling', 90_000, 80_000], ['AdministrativeExpense', 'Administration', 70_000, 65_000], ['ProfitLossFromOperatingActivities', 'Operating profit', 129_000, 92_000], ['InterestExpense', 'Interest expense', 12_000, 11_000], ['ProfitLossBeforeTax', 'Before tax', 117_000, 81_000], ['IncomeTaxExpenseContinuingOperations', 'Tax', 30_000, 20_000], ['ProfitLoss', 'Profit', 87_000, 61_000]], { other: { EmployeeBenefitsExpense: 150_000 } }), tx);
  sound(r); assert.equal(r.form, 'by function'); assert.equal(r.expensesByNature.required, true); assert.equal(r.expensesByNature.items.length, 5); assert.equal(r.expensesByNature.items.find(x => x.item === 'Employee benefits')!.amount, 150_000);
  assert.equal(cat(r, 'Interest expense'), 'financing'); assert.equal(line(r, 'Other income').status, 'needs the company'); assert.deepEqual(op(r).range[0], { low: 120_000, high: 129_000 });
});

const bank: R[] = [['InterestRevenueExpense', 'Net interest income', 300_000, 280_000], ['FeeAndCommissionIncome', 'Fees', 90_000, 85_000], ['EmployeeBenefitsExpense', 'Staff', 180_000, 170_000], ['ProfitLossBeforeTax', 'Before tax', 210_000, 195_000], ['IncomeTaxExpenseContinuingOperations', 'Tax', 60_000, 55_000], ['ProfitLoss', 'Profit', 150_000, 140_000]];
test('bank: net interest is operating, and the main activity is put to the company', () => {
  const balance = { Assets: 9_000_000, LoansAndAdvancesToCustomers: 6_000_000, DepositsFromCustomers: 7_000_000 }; const r = restate(input(bank, { balance }), tx); sound(r);
  const m = r.mainActivities.find(x => x.activity === 'finances customers')!; assert.equal(m.state, 'likely yes'); assert.ok(m.question && r.questions.some(q => q.id === 'finances customers')); assert.equal(cat(r, 'Net interest income'), 'operating'); assert.equal(line(r, 'Net interest income').status, 'likely'); assert.match(r.subtotals[1]!.note!, /Not presented/);
  const no = restate(input(bank, { balance, answers: { main: { 'finances customers': false, 'invests in financial assets': false } } }), tx); sound(no); assert.equal(line(no, 'Net interest income').status, 'needs the company');
});

const property: R[] = [['RentalIncomeFromInvestmentProperty', 'Rental income from investment property', 80_000, 75_000], ['GainsLossesOnFairValueAdjustmentInvestmentProperty', 'Fair value change of investment property', 20_000, -10_000], ['EmployeeBenefitsExpense', 'Staff', 15_000, 14_000], ['ProfitLossFromOperatingActivities', 'Operating result', 85_000, 51_000], ['FinanceCosts', 'Finance costs', 30_000, 25_000], ['ProfitLossBeforeTax', 'Before tax', 55_000, 26_000], ['IncomeTaxExpenseContinuingOperations', 'Tax', 9_000, 5_000], ['ProfitLoss', 'Profit', 46_000, 21_000]];
test('property company: rent and value changes are operating only if property is its business', () => {
  const balance = { Assets: 1_000_000, InvestmentProperty: 850_000 }; const r = restate(input(property, { balance }), tx); sound(r); assert.equal(r.mainActivities.find(x => x.activity === 'invests in property')!.state, 'likely yes');
  for (const l of ['Rental income from investment property', 'Fair value change of investment property']) { assert.equal(cat(r, l), 'operating'); assert.equal(line(r, l).status, 'likely'); }
  const no = restate(input(property, { balance, answers: { main: { 'invests in property': false } } }), tx); sound(no); for (const l of ['Rental income from investment property', 'Fair value change of investment property']) assert.equal(cat(no, l), 'investing');
  const some = restate(input(property, { balance: { Assets: 1_000_000, InvestmentProperty: 180_000 } }), tx); sound(some); assert.equal(line(some, 'Fair value change of investment property').status, 'needs the company');
});

test('extension elements get the category in their label and an anchor', () => {
  const rs = nature.map(x => [...x] as unknown as R); rs.splice(3, 0, ['CloudServicesUsed', 'Cloud services expense', 30_000, 20_000, 'debit']); rs[5]![2] -= 30_000; rs[5]![3] -= 20_000; rs[9]![2] -= 30_000; rs[9]![3] -= 20_000; rs[11]![2] -= 30_000; rs[11]![3] -= 20_000;
  const t = line(restate(input(rs), tx), 'Cloud services expense').parts[0]!.target; assert.equal(t.extension, true); assert.match(t.label, /, operating$/); assert.ok(t.wider?.length);
});

test('rows that do not add up to the subtotal become an open difference, and profit still agrees', () => {
  const rs = nature.map(x => [...x] as unknown as R); rs[1]![2] -= 25_000; const r = restate(input(rs), tx); sound(r); const d = r.lines.find(l => l.id.startsWith('Difference-'))!; assert.deepEqual(d.amounts[0], -25_000); assert.equal(d.status, 'needs the company');
});

test('seal: canonical, repeatable, and broken by any change', async () => {
  assert.equal(canonicalJson({ b: 1, a: [undefined, -0, 'é'] }), '{"a":[null,0,"é"],"b":1}'); assert.throws(() => canonicalJson({ a: NaN }));
  const r = restate(input(nature), tx), now = new Date('2026-12-29T00:00:00Z'), s = await sealForecast(r, now); assert.equal(s.sha256, (await sealForecast(restate(input(nature), tx), now)).sha256); assert.match(s.sha256, /^[0-9a-f]{64}$/); assert.equal(await verifySeal(s), true);
  assert.equal(await verifySeal({ ...s, canonical: s.canonical.replace('150000', '150001') }), false); assert.equal(await verifySeal({ ...s, sealedAt: '2026-01-01T00:00:00.000Z' }), false);
});

const DATA = '/home/user/ar-data/base/2025-03-27';
test('every element named in the rules exists in the official taxonomy and may be used in the statement', { skip: !existsSync(`${DATA}.json`) }, () => {
  const j = (s: string) => JSON.parse(readFileSync(`${DATA}${s}.json`, 'utf8')); const real = taxonomy18(j(''), j('-ifrs18-en')); const src = readFileSync(new URL('../src/ifrs18/rules.ts', import.meta.url), 'utf8') ;
  const names = new Set([...src.matchAll(/prefer: '([A-Z]\w+)'/g)].map(m => m[1]!)); assert.ok(names.size > 10); const bad = [...names].filter(n => !real.get(n) || real.get(n)!.notesOnly); assert.deepEqual(bad, []);
});
