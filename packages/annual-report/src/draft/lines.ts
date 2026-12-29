/** The lines a draft can present: IFRS elements with their place, their side, and the words accounts use for them. */
import type { CustomLine, Flow, Section, Text } from './types.ts';

export interface Line { id: string; section: Section; side: 'debit' | 'credit'; it: string; en: string; flow?: Flow; /** note that explains it */ note?: string; /** 'function' or 'nature' for expenses */ by?: 'function' | 'nature'; custom?: CustomLine }
const L = (id: string, section: Section, side: Line['side'], it: string, en: string, x: Partial<Line> = {}): Line => ({ id, section, side, it, en, ...x });

export const LINES: Line[] = [
  L('PropertyPlantAndEquipment', 'nca', 'debit', 'Immobili, impianti e macchinari', 'Property, plant and equipment', { flow: 'fixedAssets', note: 'ppe' }),
  L('RightofuseAssets', 'nca', 'debit', "Attività per diritto d'uso", 'Right-of-use assets', { flow: 'fixedAssets', note: 'leases' }),
  L('InvestmentProperty', 'nca', 'debit', 'Investimenti immobiliari', 'Investment property', { flow: 'fixedAssets', note: 'investmentProperty' }),
  L('Goodwill', 'nca', 'debit', 'Avviamento', 'Goodwill', { flow: 'fixedAssets', note: 'intangibles' }),
  L('IntangibleAssetsOtherThanGoodwill', 'nca', 'debit', 'Altre attività immateriali', 'Other intangible assets', { flow: 'fixedAssets', note: 'intangibles' }),
  L('InvestmentAccountedForUsingEquityMethod', 'nca', 'debit', 'Partecipazioni valutate con il metodo del patrimonio netto', 'Investments accounted for using the equity method', { flow: 'associates', note: 'associates' }),
  L('OtherNoncurrentFinancialAssets', 'nca', 'debit', 'Altre attività finanziarie non correnti', 'Other non-current financial assets', { flow: 'financialAssets', note: 'instruments' }),
  L('NoncurrentReceivables', 'nca', 'debit', 'Crediti commerciali e altri crediti non correnti', 'Trade and other non-current receivables', { flow: 'otherReceivables', note: 'receivables' }),
  L('DeferredTaxAssets', 'nca', 'debit', 'Attività per imposte anticipate', 'Deferred tax assets', { flow: 'tax', note: 'tax' }),
  L('OtherNoncurrentNonfinancialAssets', 'nca', 'debit', 'Altre attività non correnti', 'Other non-current assets', { flow: 'otherReceivables', note: 'otherAssets' }),
  L('Inventories', 'ca', 'debit', 'Rimanenze', 'Inventories', { flow: 'inventories', note: 'inventories' }),
  L('CurrentTradeReceivables', 'ca', 'debit', 'Crediti commerciali', 'Trade receivables', { flow: 'tradeReceivables', note: 'receivables' }),
  L('CurrentContractAssets', 'ca', 'debit', 'Attività derivanti da contratti', 'Contract assets', { flow: 'otherReceivables', note: 'receivables' }),
  L('CurrentTaxAssetsCurrent', 'ca', 'debit', 'Crediti per imposte sul reddito', 'Current tax assets', { flow: 'tax', note: 'tax' }),
  L('OtherCurrentFinancialAssets', 'ca', 'debit', 'Altre attività finanziarie correnti', 'Other current financial assets', { flow: 'financialAssets', note: 'instruments' }),
  L('OtherCurrentNonfinancialAssets', 'ca', 'debit', 'Altre attività correnti', 'Other current assets', { flow: 'otherReceivables', note: 'otherAssets' }),
  L('CashAndCashEquivalents', 'ca', 'debit', 'Disponibilità liquide e mezzi equivalenti', 'Cash and cash equivalents', { flow: 'cash', note: 'cash' }),
  L('NoncurrentAssetsOrDisposalGroupsClassifiedAsHeldForSaleOrAsHeldForDistributionToOwners', 'hfsAssets', 'debit', 'Attività possedute per la vendita', 'Assets held for sale', { flow: 'heldForSale', note: 'heldForSale' }),
  L('IssuedCapital', 'equity', 'credit', 'Capitale sociale', 'Share capital', { flow: 'equity', note: 'equity' }),
  L('SharePremium', 'equity', 'credit', 'Riserva sovrapprezzo azioni', 'Share premium', { flow: 'equity', note: 'equity' }),
  L('TreasuryShares', 'equity', 'debit', 'Azioni proprie', 'Treasury shares', { flow: 'equity', note: 'equity' }),
  L('OtherReserves', 'equity', 'credit', 'Altre riserve', 'Other reserves', { flow: 'equity', note: 'equity' }),
  L('RetainedEarnings', 'equity', 'credit', "Utili portati a nuovo e risultato dell'esercizio", 'Retained earnings, including profit for the year', { flow: 'equity', note: 'equity' }),
  L('NoncontrollingInterests', 'nci', 'credit', 'Patrimonio netto di terzi', 'Non-controlling interests', { flow: 'equity', note: 'nci' }),
  L('LongtermBorrowings', 'ncl', 'credit', 'Finanziamenti non correnti', 'Non-current borrowings', { flow: 'borrowings', note: 'borrowings' }),
  L('NoncurrentLeaseLiabilities', 'ncl', 'credit', 'Passività per leasing non correnti', 'Non-current lease liabilities', { flow: 'borrowings', note: 'leases' }),
  L('NoncurrentProvisionsForEmployeeBenefits', 'ncl', 'credit', 'Benefici ai dipendenti', 'Employee benefit obligations', { flow: 'provisions', note: 'employees' }),
  L('OtherLongtermProvisions', 'ncl', 'credit', 'Fondi per rischi e oneri non correnti', 'Non-current provisions', { flow: 'provisions', note: 'provisions' }),
  L('DeferredTaxLiabilities', 'ncl', 'credit', 'Passività per imposte differite', 'Deferred tax liabilities', { flow: 'tax', note: 'tax' }),
  L('OtherNoncurrentFinancialLiabilities', 'ncl', 'credit', 'Altre passività finanziarie non correnti', 'Other non-current financial liabilities', { flow: 'borrowings', note: 'instruments' }),
  L('NoncurrentPayables', 'ncl', 'credit', 'Debiti commerciali e altri debiti non correnti', 'Trade and other non-current payables', { flow: 'otherPayables', note: 'payables' }),
  L('OtherNoncurrentNonfinancialLiabilities', 'ncl', 'credit', 'Altre passività non correnti', 'Other non-current liabilities', { flow: 'otherPayables', note: 'payables' }),
  L('CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings', 'cl', 'credit', 'Finanziamenti correnti', 'Current borrowings', { flow: 'borrowings', note: 'borrowings' }),
  L('CurrentLeaseLiabilities', 'cl', 'credit', 'Passività per leasing correnti', 'Current lease liabilities', { flow: 'borrowings', note: 'leases' }),
  L('TradeAndOtherCurrentPayablesToTradeSuppliers', 'cl', 'credit', 'Debiti commerciali', 'Trade payables', { flow: 'tradePayables', note: 'payables' }),
  L('CurrentContractLiabilities', 'cl', 'credit', 'Passività derivanti da contratti', 'Contract liabilities', { flow: 'otherPayables', note: 'payables' }),
  L('CurrentTaxLiabilitiesCurrent', 'cl', 'credit', 'Debiti per imposte sul reddito', 'Current tax liabilities', { flow: 'tax', note: 'tax' }),
  L('CurrentProvisionsForEmployeeBenefits', 'cl', 'credit', 'Benefici ai dipendenti correnti', 'Current employee benefit obligations', { flow: 'provisions', note: 'employees' }),
  L('OtherShorttermProvisions', 'cl', 'credit', 'Fondi per rischi e oneri correnti', 'Current provisions', { flow: 'provisions', note: 'provisions' }),
  L('OtherCurrentFinancialLiabilities', 'cl', 'credit', 'Altre passività finanziarie correnti', 'Other current financial liabilities', { flow: 'borrowings', note: 'instruments' }),
  L('OtherCurrentNonfinancialLiabilities', 'cl', 'credit', 'Altre passività correnti', 'Other current liabilities', { flow: 'otherPayables', note: 'payables' }),
  L('LiabilitiesIncludedInDisposalGroupsClassifiedAsHeldForSale', 'hfsLiabilities', 'credit', 'Passività associate ad attività possedute per la vendita', 'Liabilities associated with assets held for sale', { flow: 'heldForSale', note: 'heldForSale' }),

  L('Revenue', 'operating', 'credit', 'Ricavi', 'Revenue', { note: 'revenue' }),
  L('CostOfSales', 'operating', 'debit', 'Costo del venduto', 'Cost of sales', { by: 'function', note: 'expenses' }),
  L('OtherIncome', 'operating', 'credit', 'Altri proventi', 'Other income', { note: 'revenue' }),
  L('ChangesInInventoriesOfFinishedGoodsAndWorkInProgress', 'operating', 'debit', 'Diminuzione (aumento) delle rimanenze di prodotti finiti e in corso di lavorazione', 'Decrease (increase) in inventories of finished goods and work in progress', { by: 'nature', note: 'expenses' }),
  L('OtherWorkPerformedByEntityAndCapitalised', 'operating', 'credit', 'Costi capitalizzati per lavori interni', 'Own work capitalised', { by: 'nature', note: 'expenses' }),
  L('RawMaterialsAndConsumablesUsed', 'operating', 'debit', 'Materie prime e materiali di consumo utilizzati', 'Raw materials and consumables used', { by: 'nature', note: 'expenses' }),
  L('ServicesExpense', 'operating', 'debit', 'Costi per servizi', 'Services', { by: 'nature', note: 'expenses' }),
  L('EmployeeBenefitsExpense', 'operating', 'debit', 'Costi del personale', 'Employee benefits expense', { by: 'nature', note: 'employees' }),
  L('DistributionCosts', 'operating', 'debit', 'Costi di distribuzione', 'Distribution costs', { by: 'function', note: 'expenses' }),
  L('AdministrativeExpense', 'operating', 'debit', 'Costi amministrativi', 'Administrative expenses', { by: 'function', note: 'expenses' }),
  L('DepreciationAndAmortisationExpense', 'operating', 'debit', 'Ammortamenti', 'Depreciation and amortisation', { by: 'nature', note: 'ppe' }),
  L('ImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss', 'operating', 'debit', 'Svalutazioni (ripristini) di attività non finanziarie', 'Impairment (reversals) of non-financial assets', { note: 'impairment' }),
  L('ImpairmentLossImpairmentGainAndReversalOfImpairmentLossDeterminedInAccordanceWithIFRS9', 'operating', 'debit', 'Perdite attese su crediti e altre attività finanziarie', 'Expected credit losses on financial assets', { note: 'receivables' }),
  L('OtherExpenseByNature', 'operating', 'debit', 'Altri costi operativi', 'Other operating expenses', { by: 'nature', note: 'expenses' }),
  L('OtherExpenseByFunction', 'operating', 'debit', 'Altri costi', 'Other expenses', { by: 'function', note: 'expenses' }),
  L('OtherGainsLosses', 'operating', 'credit', 'Altri utili (perdite)', 'Other gains (losses)', { note: 'expenses' }),
  L('FinanceIncome', 'financing', 'credit', 'Proventi finanziari', 'Finance income', { note: 'finance' }),
  L('FinanceCosts', 'financing', 'debit', 'Oneri finanziari', 'Finance costs', { note: 'finance' }),
  L('ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod', 'associates', 'credit', "Quota dell'utile (perdita) di collegate e joint venture", 'Share of profit (loss) of associates and joint ventures', { note: 'associates' }),
  L('IncomeTaxExpenseContinuingOperations', 'tax', 'debit', 'Imposte sul reddito', 'Income tax expense', { note: 'tax' }),
  L('ProfitLossFromDiscontinuedOperations', 'discontinued', 'credit', 'Utile (perdita) delle attività operative cessate', 'Profit (loss) from discontinued operations', { note: 'heldForSale' }),

  L('OtherComprehensiveIncomeNetOfTaxGainsLossesOnRemeasurementsOfDefinedBenefitPlans', 'ociFixed', 'credit', 'Rimisurazione dei piani a benefici definiti, al netto delle imposte', 'Remeasurement of defined benefit plans, net of tax', { note: 'employees' }),
  L('OtherComprehensiveIncomeNetOfTaxGainsLossesFromInvestmentsInEquityInstruments', 'ociFixed', 'credit', 'Utili (perdite) su strumenti di capitale al FVOCI, al netto delle imposte', 'Gains (losses) on equity instruments at FVOCI, net of tax', { note: 'instruments' }),
  L('OtherComprehensiveIncomeNetOfTaxGainsLossesOnRevaluation', 'ociFixed', 'credit', 'Rivalutazione di attività, al netto delle imposte', 'Revaluation of assets, net of tax', { note: 'ppe' }),
  L('OtherComprehensiveIncomeNetOfTaxExchangeDifferencesOnTranslation', 'ociRecycled', 'credit', 'Differenze di conversione, al netto delle imposte', 'Exchange differences on translation, net of tax', { note: 'equity' }),
  L('OtherComprehensiveIncomeNetOfTaxCashFlowHedges', 'ociRecycled', 'credit', 'Copertura di flussi finanziari, al netto delle imposte', 'Cash flow hedges, net of tax', { note: 'instruments' }),
  L('OtherComprehensiveIncomeNetOfTaxFinancialAssetsMeasuredAtFairValueThroughOtherComprehensiveIncome', 'ociRecycled', 'credit', 'Attività finanziarie al FVOCI, al netto delle imposte', 'Financial assets at FVOCI, net of tax', { note: 'instruments' }),
];

export const ASSETS: Section[] = ['nca', 'ca', 'hfsAssets'], EQUITY: Section[] = ['equity', 'nci'], LIABILITIES: Section[] = ['ncl', 'cl', 'hfsLiabilities'];
export const POSITION: Section[] = [...ASSETS, ...EQUITY, ...LIABILITIES], PROFIT: Section[] = ['operating', 'financing', 'associates', 'tax', 'discontinued'], OCI: Section[] = ['ociFixed', 'ociRecycled'];
/** Core lines plus the company's own, each placed after the element it details. */
export function withCustom(custom: CustomLine[]): Line[] {
  const out = [...LINES]; for (const c of custom) { const anchor = out.findIndex(l => l.id === (c.wider ?? c.narrower?.[0])), near = anchor >= 0 && out[anchor]!.section === c.section ? anchor : out.findLastIndex(l => l.section === c.section), like = out[near]!;
    out.splice(near + 1, 0, { id: c.id, section: c.section, side: like.side, it: c.label.it ?? c.label.en ?? c.id, en: c.label.en ?? c.label.it ?? c.id, flow: c.flow ?? like.flow, note: like.note, by: like.by, custom: c }); }
  return out;
}
/** Name for an extension element: the words of its label joined, first letters in capitals. */
export const elementName = (t: Text) => (t.en ?? t.it ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').split(/[^A-Za-z0-9]+/).filter(Boolean).map(w => w[0]!.toUpperCase() + w.slice(1)).join('').replace(/^\d+/, '');
