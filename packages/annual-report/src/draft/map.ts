/** Proposes an IFRS line for each account from its name. What the name does not settle is said, not hidden. */
import type { Line } from './lines.ts';
import type { LedgerRow, MappingEntry } from './types.ts';

/** Below this the line is used, but reported as uncertain. */
export const SURE = 0.7;
type Rule = [line: string, words: RegExp, confidence?: number];
const NON_CURRENT = /\b(oltre|non correnti?|non-current|noncurrent|lungo|medio|m\/l|long[- ]?term|after one year)\b/, CURRENT = /\b(breve|entro|correnti?|current|short[- ]?term|within one year|scadente|scoperti?|overdraft)\b/;
/** First match wins: balances before results, narrow words before wide ones. */
const RULES: Rule[] = [
  ['ServicesExpense', /^(manutenzion|assicurazion|maintenance|repairs|insurance (cost|expense|premium))/], ['OtherExpenseByNature', /^(affitt|noleggi|canoni|minusvalenz|rent|loss(es)? on (disposal|sale))/, 0.75], ['OtherIncome', /^(plusvalenz|gains? on (disposal|sale))/, 0.8],
  ['DeferredTaxAssets', /^imposte anticipate$/, 0.5], ['DeferredTaxLiabilities', /^imposte differite$/, 0.5],
  ['IncomeTaxExpenseContinuingOperations', /^(imposte (correnti|differite|anticipate|sul reddito|dell'esercizio)|ires\b|irap\b|oneri fiscali|(current|deferred|income) tax(es)?( expense)?$|income tax expense|tax expense|deferred tax expense)/],
  ['OtherComprehensiveIncomeNetOfTaxGainsLossesOnRemeasurementsOfDefinedBenefitPlans', /\b(oci|rimisurazion|remeasurement|utili? .*attuarial|actuarial)/],
  ['OtherComprehensiveIncomeNetOfTaxCashFlowHedges', /\b(variazione|change|oci).*(cash flow hedge|copertura (dei|di) flussi)/],
  ['OtherComprehensiveIncomeNetOfTaxExchangeDifferencesOnTranslation', /(variazione|differenze|change|differences?).*(conversione|translation)/, 0.75],
  ['TreasuryShares', /azioni proprie|treasury share|own shares/], ['SharePremium', /sovrapprezzo|share premium/], ['IssuedCapital', /capitale sociale|share capital|issued capital/],
  ['NoncontrollingInterests', /\b(di terzi|minoranz|minority|non-controlling)/],
  ['RetainedEarnings', /utili? (portat|a nuovo|indivis)|perdite portate|utili? esercizi precedenti|retained earnings|accumulated (profit|loss)|risultato (dell'esercizio|d'esercizio)|utile (dell'esercizio|d'esercizio)/],
  ['OtherReserves', /\briserv|\breserve/],
  ['NoncurrentAssetsOrDisposalGroupsClassifiedAsHeldForSaleOrAsHeldForDistributionToOwners', /^attivit.*(possedut|destinat).*(vendit)|assets? .*held for sale/], ['LiabilitiesIncludedInDisposalGroupsClassifiedAsHeldForSale', /passivit.*(vendita|dismission)|liabilities.*held for sale/],
  ['NoncurrentProvisionsForEmployeeBenefits', /\b(tfr|trattamento (di )?fine rapporto|defined benefit|severance|pension (liabilit|obligation)|benefici ai dipendenti)/],
  ['DeferredTaxAssets', /imposte anticipate|deferred tax asset|attivit.* fiscali differite/], ['DeferredTaxLiabilities', /imposte differite|deferred tax liabilit|passivit.* fiscali differite/],
  ['CurrentTaxAssetsCurrent', /crediti? .*(imposte|tributar|ires|irap)|(acconti) (ires|irap)|current tax asset|income tax receivable/, 0.75], ['CurrentTaxLiabilitiesCurrent', /debiti? .*(imposte|ires|irap)|current tax liabilit|income tax payable/, 0.8],
  ['OtherCurrentNonfinancialAssets', /\b(erario|iva) .*credito|crediti? .*iva|vat receivable|risconti attivi|ratei attivi|prepa(id|yment)|anticipi a fornitori|advances to suppliers/], ['OtherCurrentNonfinancialLiabilities', /\biva\b|vat payable|debiti? .*(tributar|previdenzial|dipendenti|personale|inps)|social security|payroll|risconti passivi|ratei passivi|accrued expense|due to employees/],
  ['CurrentTradeReceivables', /crediti? (verso|v\/|commercial).*(client)?|fondo svalutazione crediti|clienti\b|trade receivable|customers?\b.*(receivable|balance)|allowance for (doubtful|expected)/, 0.85],
  ['CurrentContractLiabilities', /acconti da clienti|anticipi da clienti|passivit.* contratt|contract liabilit|advances from customers/], ['CurrentContractAssets', /attivit.* (da|derivanti da) contratt|fatture da emettere|contract asset/],
  ['TradeAndOtherCurrentPayablesToTradeSuppliers', /debiti? (verso|v\/|commercial).*(fornitor|commercial)|debiti commerciali|fornitori\b|fatture da ricevere|trade payable|suppliers?\b/],
  ['RightofuseAssets', /diritt[oi] d'uso|right[- ]of[- ]use/], ['Lease', /(passivit|debiti?).*(leasing|locazion|ifrs 16)|lease liabilit/],
  ['InvestmentProperty', /investimenti immobiliari|investment propert/], ['Goodwill', /avviamento|goodwill/],
  ['DepreciationAndAmortisationExpense', /^(quota |quote )?ammortament|^depreciation(?!.*accum)|^amortisation(?!.*accum)|^amortization(?!.*accum)/],
  ['IntangibleAssetsOtherThanGoodwill', /software|brevett|marchi|licenz|immaterial|intangible|patent|trademark|costi di sviluppo|development cost|concession/],
  ['ImpairmentLossImpairmentGainAndReversalOfImpairmentLossDeterminedInAccordanceWithIFRS9', /(svalutazione|perdite( attese)?|accantonamento) .*credit|expected credit loss|bad debt|impairment.*(receivable|financial)/],
  ['ImpairmentLossReversalOfImpairmentLossRecognisedInProfitOrLoss', /^svalutazion|^impairment/, 0.8],
  ['InvestmentAccountedForUsingEquityMethod', /partecipazion.*(collegat|joint|patrimonio netto)|(investments? in|interests? in) (associat|joint)|equity[- ]accounted/],
  ['ShareOfProfitLossOfAssociatesAndJointVenturesAccountedForUsingEquityMethod', /(quota|risultat|provent|share of).*(collegat|associat|joint venture|patrimonio netto|equity method)/],
  ['OtherNoncurrentFinancialAssets', /partecipazioni|titoli immobilizz|depositi cauzionali|other investments|guarantee deposit/, 0.65],
  ['PropertyPlantAndEquipment', /terren|fabbricat|\bimpiant|macchinar|attrezzatur|automezz|mobili e|immobilizzazioni (materiali|in corso)|\bland\b|building|\bplant\b|machiner|equipment|vehicles|furniture|assets under construction/, 0.9],
  ['CashAndCashEquivalents', /\bcassa\b|depositi bancari|banc(a|he) (c\/c|conto|conti)|disponibilit.* liquid|cash\b|bank (account|balance|deposit)/, 0.9],
  ['ChangesInInventoriesOfFinishedGoodsAndWorkInProgress', /(variazion|change).*(rimanenz|inventor|prodotti finiti|semilavorat)/, 0.8],
  ['Inventories', /rimanenz|magazzin|scorte|inventor|finished goods|raw materials?( stock| on hand)|work in progress/, 0.9],
  ['OtherCurrentFinancialAssets', /titoli|derivat.*attiv|crediti finanziari|marketable|derivative asset|financial receivable/, 0.75],
  ['OtherFinancialLiabilities', /derivat.*passiv|derivative liabilit|debiti finanziari/, 0.75],
  ['Provision', /fond[oi] (per )?(rischi|oneri|garanzi|contenzios|ripristin)|provision for (risk|warrant|litigation|restor)|^provisions?\b/],
  ['FinanceCosts', /interessi passiv|oneri finanziar|oneri bancari|interest (expense|payable on|cost)|finance cost|perdite su cambi/], ['FinanceIncome', /interessi attiv|proventi finanziar|interest income|finance income|utili su cambi|dividendi|dividend income/, 0.85],
  ['Borrowing', /mutu[oi]|finanziament|prestit|obbligazion|debiti (verso|v\/) banche|banche .*passiv|\bloans?\b|borrowing|\bbonds?\b|overdraft|scopert/],
  ['CostOfSales', /costo del venduto|cost of (sales|goods sold)/], ['DistributionCosts', /costi (di )?(distribuzione|vendita|commercial)|distribution|selling (expense|cost)/], ['AdministrativeExpense', /(costi|spese) (general|amministrativ)|administrative|general expenses/, 0.8],
  ['OtherWorkPerformedByEntityAndCapitalised', /lavori interni|incrementi di immobilizz|own work capitali|work performed .*capitali/],
  ['EmployeeBenefitsExpense', /salari|stipend|oneri sociali|costi? (del|per il) personale|wages|salaries|employee benefits? expense|personnel|staff cost/],
  ['RawMaterialsAndConsumablesUsed', /(acquist|consum|costi?).*(materie|material|merci|prodotti)|materie prime|raw material|consumables|purchases of/, 0.9],
  ['ServicesExpense', /serviz|consulenz|utenze|energia|trasport|manutenzion|pubblicit|\bservices?\b|consult|utilities|transport|maintenance|advertis|audit fee/, 0.85],
  ['OtherIncome', /altri (ricavi|proventi)|contributi in conto|plusvalenz|other (operating )?income|grant income/], ['OtherGainsLosses', /other gains/],
  ['Revenue', /\bricav|vendit|corrispettiv|revenue|\bsales\b|turnover/], ['OtherExpenseByNature', /oneri diversi|imposte e tasse|altri costi|minusvalenz|other (operating )?(expense|cost)|sundry|affitt|noleggi|\brent/, 0.8],
  ['OtherCurrentNonfinancialAssets', /altri crediti|other receivable|other current asset/, 0.75], ['OtherCurrentNonfinancialLiabilities', /altri debiti|other payable|other current liabilit/, 0.75],
];
/** Lines that exist once per maturity: [non-current, current]. */
const BY_MATURITY: Record<string, [string, string]> = { Borrowing: ['LongtermBorrowings', 'CurrentBorrowingsAndCurrentPortionOfNoncurrentBorrowings'], Lease: ['NoncurrentLeaseLiabilities', 'CurrentLeaseLiabilities'], Provision: ['OtherLongtermProvisions', 'OtherShorttermProvisions'], OtherFinancialLiabilities: ['OtherNoncurrentFinancialLiabilities', 'OtherCurrentFinancialLiabilities'] };
const TO_NON_CURRENT: Record<string, string> = { CurrentTradeReceivables: 'NoncurrentReceivables', OtherCurrentNonfinancialAssets: 'OtherNoncurrentNonfinancialAssets', OtherCurrentNonfinancialLiabilities: 'OtherNoncurrentNonfinancialLiabilities', TradeAndOtherCurrentPayablesToTradeSuppliers: 'NoncurrentPayables', OtherCurrentFinancialAssets: 'OtherNoncurrentFinancialAssets' };
const CONTRA = /\bfond[oi]\b.*(ammort|svalut)|accumulated (depreciation|amorti|impairment)|allowance/;

export function proposeMapping(rows: LedgerRow[], lines: Line[]): MappingEntry[] {
  const known = new Map(lines.map(l => [l.id, l])), out = new Map<string, MappingEntry>();
  for (const r of rows) { if (out.has(r.code)) continue; const text = r.label.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[’`]/g, "'").replace(/\s+/g, ' ').trim();
    const own = lines.find(l => l.custom && [l.it, l.en].some(x => x.toLowerCase() === r.label.trim().toLowerCase())); if (own) { out.set(r.code, { code: r.code, line: own.id, confidence: 0.95, reason: 'the account has the name of a line the company defined', by: 'proposal' }); continue; }
    const contra = CONTRA.test(text), long = NON_CURRENT.test(text), short = !long && CURRENT.test(text);
    const hits = RULES.filter(([l, re]) => re.test(text) && !(contra && /Expense|ImpairmentLoss/.test(l))); if (!hits.length) { out.set(r.code, { code: r.code, line: null, confidence: 0, reason: 'no known accounting word in the account name', by: 'proposal' }); continue; }
    const [hit, re, base = 0.95] = hits[0]!; let line = hit, confidence = base, reason = `the name says "${re.exec(text)![0]}"`; const pair = BY_MATURITY[hit];
    if (pair) { line = pair[short ? 1 : 0]; if (!long && !short) { confidence = 0.4; reason += ', but not whether it falls due within 12 months'; } else reason += short ? ', due within 12 months' : ', due after 12 months'; }
    else if (long && TO_NON_CURRENT[hit]) { line = TO_NON_CURRENT[hit]!; reason += ', due after 12 months'; }
    const alternatives = [...new Set([...(pair ? pair : []), ...hits.slice(1).flatMap(([l]) => BY_MATURITY[l] ?? [l])])].filter(l => l !== line && known.has(l)).slice(0, 4);
    out.set(r.code, { code: r.code, line, confidence, reason, by: 'proposal', ...(alternatives.length ? { alternatives } : {}) });
  } return [...out.values()];
}
export const isContra = (label: string) => CONTRA.test(label.toLowerCase());
