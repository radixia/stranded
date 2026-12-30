import { DocumentCitations, sameAct, type Unresolved } from './client-cite.ts';
import { splitClauses } from './clauses.ts';
import type { Clause, ClientDocument, LegalBasis } from './domain.ts';
import { inferBasis, topicOf } from './topics.ts';

export interface ReadClause { clause: Clause; bases: LegalBasis[]; unresolved: Unresolved[] }
export const sameArticle = (a: { act: string; annex: string; article: string }, b: { act: string; annex: string; article: string }) =>
  a.article === b.article && sameAct(a.act, b.act) && sameAnnex(a.annex, b.annex);
/** An annex may be cited by the first words of its name, or left out. */
export const sameAnnex = (a: string, b: string) => { const x = a.toUpperCase(), y = b.toUpperCase(); return x === y || !!x && !!y && (x.startsWith(y) || y.startsWith(x)); };

/** Split a document and find what each clause rests on. */
export function readClient(doc: ClientDocument): ReadClause[] {
  const cites = new DocumentCitations(doc.text), clauses = splitClauses(doc);
  const titles = new Map(clauses.filter(c => c.number && c.heading).map(c => [c.number, c.heading]));
  return clauses.map(clause => {
    const r = cites.read(clause.text, clause.number !== '0' && /^art(?:icolo|\.)/i.test(clause.text)), bases: LegalBasis[] = [], seen = new Set<string>();
    const add = (b: LegalBasis) => { const k = JSON.stringify([b.act, b.annex, b.article, b.path]); if (!seen.has(k)) { seen.add(k); bases.push(b); } };
    for (const c of r.citations) add({ clauseId: clause.id, act: c.act, annex: c.annex, article: c.article, path: c.path, source: 'citata', quote: c.quote, reason: `la clausola cita «${c.quote}»`, doubts: c.doubts });
    for (const a of r.acts) if (!bases.some(b => sameAct(b.act, a.urn) && sameAnnex(b.annex, a.annex)))
      add({ clauseId: clause.id, act: a.urn, annex: a.annex, article: '', path: [], source: 'citata', quote: clause.text.slice(a.at, a.end), reason: 'la clausola cita l\'atto senza indicare l\'articolo', doubts: a.doubts });
    const parts = clause.number.split('.'), above = parts.slice(1).map((_, i) => titles.get(parts.slice(0, i + 1).join('.'))).filter(x => x !== undefined);
    const cited = bases.filter(b => b.article);
    for (const b of inferBasis(clause, doc, [doc.title, ...above])) {
      // A citation says more than a guess about the same article, or about the same topic.
      if (cited.some(x => sameArticle(x, b))) continue;
      const own = cited.find(x => topicOf(b.topic)!.governs.some(g => sameArticle(x, { act: g.act, annex: x.annex, article: g.article })));
      add(own ? { ...b, covered: own.quote } : b);
    }
    return { clause, bases, unresolved: r.unresolved };
  });
}
