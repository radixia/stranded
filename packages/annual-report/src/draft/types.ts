/** What goes into a draft and what comes out. Every amount is an integer number of cents, so sums are exact. */
import type { EventLog } from '../events.ts';

export type Lang = 'it' | 'en';
export type When = 'current' | 'prior' | 'opening';
export const WHENS: readonly When[] = ['current', 'prior', 'opening'];
export type Text = Partial<Record<Lang, string>>;

/** One account. `opening` is the balance at the start of the comparative year; without it no comparative movements can be drafted. */
export interface LedgerRow { code: string; label: string; current: number; prior: number; opening?: number; segment?: string; /** 1-based line in the source file */ line?: number }
export interface Ledger { rows: LedgerRow[]; hasOpening: boolean; issues: DraftIssue[] }

/** A line the company adds because no core element fits. It becomes an extension element, anchored as the RTS requires. */
export interface CustomLine { id: string; label: Text; section: Section; /** closest wider core element */ wider?: string; /** core elements it combines */ narrower?: string[]; flow?: Flow }
export interface MappingEntry { code: string; line: string | null; confidence: number; reason: string; by: 'proposal' | 'company'; alternatives?: string[] }

/** Sections of the statements, in the order they are presented. */
export type Section = 'nca' | 'ca' | 'hfsAssets' | 'equity' | 'nci' | 'ncl' | 'cl' | 'hfsLiabilities' | 'operating' | 'financing' | 'associates' | 'tax' | 'discontinued' | 'ociFixed' | 'ociRecycled';
/** Where the movement of a balance goes in the statement of cash flows. */
export type Flow = 'fixedAssets' | 'financialAssets' | 'associates' | 'inventories' | 'tradeReceivables' | 'otherReceivables' | 'tradePayables' | 'otherPayables' | 'provisions' | 'tax' | 'borrowings' | 'cash' | 'equity' | 'heldForSale';

export type MovementKind = 'IssueOfEquity' | 'DividendsPaid' | 'IncreaseDecreaseThroughSharebasedPaymentTransactions' | 'IncreaseDecreaseThroughTreasuryShareTransactions' | 'IncreaseDecreaseThroughChangesInOwnershipInterestsInSubsidiariesThatDoNotResultInLossOfControl' | 'IncreaseDecreaseThroughTransfersAndOtherChangesEquity';
/** Two figures a company supplies, in currency units. */
export interface Pair { current?: number; prior?: number }
/** Effect on equity: a dividend is negative, a share issue positive. */
export interface EquityMovement extends Pair { kind: MovementKind; component: string }
/** Gross cash flow the company knows; inflows positive, payments negative. */
export interface CashItem extends Pair { concept: string }

export interface Company {
  name: string; lei: string; lang: Lang; currency: string; period: { start: string; end: string; priorStart?: string; priorEnd?: string };
  /** 0 units, 3 thousands, 6 millions */
  scale?: 0 | 3 | 6; /** amounts in the ledger are in units (1) or thousands (1000) */ ledgerUnit?: number; taxonomy?: '2024-03-27' | '2025-03-27'; version?: number;
  website?: string; prefix?: string; consolidated?: boolean;
  legalForm?: string; domicile?: string; country?: string; registeredOffice?: string; principalPlace?: string; activities?: string; parent?: string; ultimateParent?: string;
  /** One text, or one text per topic (see POLICY_TOPICS). */
  policies?: string | Record<string, string>;
  /** Texts for notes by note id; they replace the placeholder. */
  notes?: Record<string, string>;
  nonControllingProfit?: Pair; nonControllingOci?: Pair; noOtherComprehensiveIncome?: boolean; weightedShares?: { basic?: Pair; diluted?: Pair };
  /** Needed for the cash flow statement when expenses are shown by function. */
  depreciation?: Pair; equityMovements?: EquityMovement[]; cashItems?: CashItem[];
}
export interface DraftInput { ledger: LedgerRow[] | string; company: Company; /** Proposed mapping; made from the account names when left out. */ mapping?: MappingEntry[]; /** account code → line id, or null to leave the account out */ overrides?: Record<string, string | null>; customLines?: CustomLine[]; /** How signs are written in the ledger. */ signs?: 'auto' | 'debitPositive' | 'natural' }

/** One term of the arithmetic behind a figure. */
export interface Term { kind: 'ledger' | 'figure' | 'company'; /** account code, figure key or company field */ ref: string; label: string; cents: number; weight: 1 | -1; line?: number; when?: When }
/** `sum`: Σ weight × cents. `ratio`: first term ÷ second term. */
export interface Source { op: 'sum' | 'ratio'; terms: Term[]; note?: string }
/** A number on the page. `id` is the id of its element in the XHTML. */
export interface Figure { id: string; key: string; statement: StatementId | 'notes'; concept?: string; label: string; when: When; member?: string; /** exact value; for a ratio, value × 100 */ cents: number; shown: string; /** value the tag reports */ value: number; tagged: boolean; source: Source }

export type StatementId = 'position' | 'income' | 'oci' | 'equity' | 'cashflow';
export interface DraftIssue { code: string; severity: 'error' | 'warning' | 'info'; message: string; accounts?: string[]; amount?: number }
/** Something only the company can decide or supply. `id` is the id of the placeholder on the page, when it has one. */
export interface Need { id: string; section: string; what: string; why: string }
export interface Draft { /** suggested file name */ name: string; bytes: Uint8Array; files: Map<string, string>; xhtml: string; figures: Figure[]; mapping: MappingEntry[]; issues: DraftIssue[]; needs: Need[]; log: EventLog }
