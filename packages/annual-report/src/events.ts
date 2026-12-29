/** Domain events. Every stage of the engine appends to the report's log; screens, scores and audit trails are projections of it. */
export type DomainEvent =
  | { type: 'ReportReceived'; name: string; bytes: number } | { type: 'PackageOpened'; files: number; reports: number; problems: number }
  | { type: 'TaxonomyResolved'; version?: string; extension: string[]; missing: string[] } | { type: 'FactsExtracted'; facts: number; contexts: number; hidden: number }
  | { type: 'RuleSetCompleted'; ruleSet: string; findings: number; ms: number } | { type: 'RuleFailed'; ruleSet: string; error: string }
  | { type: 'TagsProposed'; count: number; needsCompany: number } | { type: 'RestatementProposed'; standard: 'IFRS 18'; lines: number; needsCompany: number } | { type: 'ReportDrafted'; sections: number; unresolved: number };
export type Recorded = DomainEvent & { seq: number; at: number };
export class EventLog { readonly events: Recorded[] = []; private subs: ((e: Recorded) => void)[] = []; append(e: DomainEvent) { const r = { ...e, seq: this.events.length, at: Date.now() }; this.events.push(r); for (const s of this.subs) s(r); return r; } on(f: (e: Recorded) => void) { this.subs.push(f); } }
