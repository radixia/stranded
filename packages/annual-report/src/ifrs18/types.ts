/** Restating an IAS 1 statement of profit or loss under IFRS 18. Amounts are effects on profit: income positive, expense negative. */
export type Category = 'operating' | 'investing' | 'financing' | 'income taxes' | 'discontinued operations';
export type Status = 'certain' | 'likely' | 'needs the company';
/** [year reported, comparative year]; undefined when the report has no such amount. */
export type Pair = [number, number | undefined];

export interface Row {
  key: string; local: string; label: string; ext: boolean; balance: 'debit' | 'credit' | '';
  /** As tagged, before sign is turned into an effect on profit. */ values: Pair;
  /** Issuer's own labels and anchors, for extension elements. */ labels: string[]; wider: string[]; narrower: string[];
  /** Smallest unit the value is rounded to. */ unit: number; factIdx?: number; /** A row of a note, not a tagged row of the statement. */ fromNote?: boolean;
}
export interface CalcArc { from: string; to: string; weight: number; role: string }
export interface CashItem { local: string; ext?: boolean; label: string; value: number; prior?: number }
export interface RestateInput {
  entity?: string; name?: string; lang: string; currency?: string; period?: { start: string; end: string }; priorPeriod?: { start: string; end: string };
  /** Published rows of the statement in document order. */ rows: Row[]; calc: CalcArc[];
  /** Year-end balances, undimensioned, by element name. */ balance: Record<string, number>;
  /** Cash-flow rows, by element name. */ cash: CashItem[];
  /** Other tagged amounts for the year, by element name. */ other: Record<string, number>;
  /** Notes text by tag, and the whole report's text, for hints and measures. */ notes: Record<string, string>; text: string;
  answers?: Answers;
}
/** What the company tells us. Re-running with answers closes the open lines. */
export interface Answers { main?: Partial<Record<Activity, boolean>>; lines?: Record<string, Category | { category: Category; amounts: Pair; target?: string }[]> }
export type Activity = 'finances customers' | 'invests in financial assets' | 'invests in property';
export interface Assessment { activity: Activity; state: 'yes' | 'no' | 'likely yes' | 'ask' | 'no sign'; evidence: string[]; question?: string; ref: string }

export interface Target { concept: string; label: string; extension: boolean; /** Existing issuer element kept, only its label changes (IG 6). */ retained?: boolean; wider?: string[]; narrower?: string[]; why: string }
export interface Option { category: Category; what: string; target: Target; /** Operating profit if the whole line were this. */ operatingProfit: Pair; mentioned?: string }
export interface Part { category: Category; amounts: Pair; target: Target }
export interface Line {
  id: string; concept: string; label: string; amounts: Pair; nature: string; status: Status; rule: string; ref: string;
  /** Where the line sat before: inside the published operating profit, below it, or no such subtotal was published. */ was: 'in operating profit' | 'below operating profit' | 'no operating subtotal';
  /** The published line this one was opened from, using the company's own note. */ within?: { label: string; concept: string };
  /** Empty while the company has not answered. */ parts: Part[]; question?: string; options?: Option[]; evidence: string[]; dependsOn?: Activity; answered?: boolean;
}
export interface Range { low: number; high: number }
export interface Subtotal { name: 'Operating profit or loss' | 'Profit or loss before financing and income taxes' | 'Profit or loss'; concept: string; /** Sum of lines already classified. */ classified: Pair; range: [Range, Range | undefined]; published?: Pair; note?: string }
export interface ReconRow { ias1Label: string; ias1Concept: string; ias1: Pair; reclassified: Pair; ifrs18: Pair; ifrs18Label: string; category: Category | 'open'; status: Status }
export interface Measure { name: string; kind: 'subtotal in the statement' | 'quoted in the text'; times: number; quote?: string; amount?: Pair; verdict: string; ref: string }
export interface NatureItem { item: string; concept: string; amount?: number; status: 'found in the report' | 'needs the company' }
export interface CashChange { label: string; concept: string; amount?: number; from: string; to: string; target: string; status: Status; rule: string; ref: string }
export interface Check { code: string; ok: boolean; message: string }
export interface Restatement {
  standard: 'IFRS 18'; engine: string; taxonomy: string; entity?: string; name?: string; currency?: string; period?: RestateInput['period']; priorPeriod?: RestateInput['priorPeriod'];
  form: 'by nature' | 'by function' | 'mixed' | 'unclear'; mainActivities: Assessment[]; lines: Line[]; /** Rounding in the published rows, kept so that totals agree to the unit. */ rounding: { parent: string; amounts: Pair; category: Category }[];
  memo: { label: string; concept: string; values: Pair; why: string }[]; subtotals: Subtotal[]; presentsBeforeFinancing: boolean; reconciliation: ReconRow[]; bridge: { label: string; amounts: Pair; status: Status }[];
  measures: Measure[]; expensesByNature: { required: boolean; why: string; items: NatureItem[] }; balanceSheet: Check[]; cashFlow: { changes: CashChange[]; operatingCashFlowEffect?: number }; checks: Check[]; questions: { id: string; question: string; amount?: number }[];
  stats: Record<Status, { lines: number; amount: number }>;
}
