/** The whole path, from changes and documents to events. Pure: the caller loads and saves. */
import { propose } from './alerts.ts';
import { append } from './approval.ts';
import { alsoRead, assess } from './assess.ts';
import { readClient, type ReadClause } from './basis.ts';
import type { ActChanges } from './changes.ts';
import type { AlertItem, ClientDocument, Impact, LawEvent } from './domain.ts';

export interface Run { documents: { doc: ClientDocument; clauses: ReadClause[] }[]; events: readonly LawEvent[] }
export function runImpact(docs: ClientDocument[], acts: ActChanges[], at: string): Run {
  const ids = new Set<string>();
  for (const d of docs) { if (ids.has(d.id)) throw new Error(`documento doppio: ${d.id}`); ids.add(d.id); }
  const documents = docs.map(doc => ({ doc, clauses: readClient(doc) })), out: Parameters<typeof append>[1][] = [];
  for (const a of acts) {
    out.push({ type: 'ActPublished', at, act: a.act, unplaced: a.unplaced }, ...a.changes.map(change => ({ type: 'LawChanged' as const, at, change })));
    for (const { doc, clauses } of documents) {
      const items: AlertItem[] = [];
      for (const change of a.changes) {
        const found = clauses.flatMap(c => assess(doc, c, change)), any = found.some(f => f.ok), impacts: Impact[] = [];
        for (const f of found) {
          const impact = f.ok ? f.impact : any && f.suppressed.rule === 'norma-gia-citata' ? alsoRead(f.suppressed) : undefined;
          if (impact) { impacts.push(impact); out.push({ type: 'ClauseImpacted', at, impact }); }
          else if (!f.ok) out.push({ type: 'ImpactSuppressed', at, suppressed: f.suppressed });
        }
        if (impacts.length) items.push({ change, impacts });
      }
      if (items.length) out.push({ type: 'AlertProposed', at, alert: propose(doc, a.act, items, clauses.map(c => c.clause)) });
    }
  }
  return { documents, events: append([], ...out) };
}
