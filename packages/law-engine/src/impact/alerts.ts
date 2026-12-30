/** Writes an alert in Italian. It stays a proposal until `approval.ts` records a person's decision. */
import { unitName } from '../annex.ts';
import { createHash } from 'node:crypto';
import { ORDER } from './assess.ts';
import type { ActInfo, Alert, AlertItem, Clause, ClientDocument, DocumentKind, Weight } from './domain.ts';

const sha = (s: string) => createHash('sha256').update(s).digest('hex').slice(0, 16);
const day = (d: string) => d.split('-').reverse().join('/');
const cut = (s: string, n: number) => s.length <= n ? s : `${s.slice(0, s.lastIndexOf(' ', n))} […]`;
export const NOTICE = 'Testo non ufficiale, elaborato in automatico. Fa fede solo il testo pubblicato nella Gazzetta Ufficiale. Bozza da verificare da parte di un professionista.';
const ASK: Record<DocumentKind, string> = {
  contratto: 'Verificare se la modifica si applica anche ai contratti in corso e se la clausola va rinegoziata.',
  policy: 'Verificare se la regola interna va aggiornata e comunicata a chi la applica.',
  controllo: 'Verificare se il controllo copre ancora l\'obbligo di legge e se cambiano evidenze o frequenza.',
  'modello-231': 'Verificare se il modello va aggiornato con delibera dell\'organo dirigente e informarne l\'organismo di vigilanza.',
};

/** One alert for each document and amending act, so that ten changed articles do not make ten alerts. */
export function propose(doc: ClientDocument, act: ActInfo, items: AlertItem[], clauses: Clause[]): Alert {
  const sorted = items.map(i => ({ ...i, impacts: [...i.impacts].sort((a, b) => ORDER[a.weight] - ORDER[b.weight]) }))
    .sort((a, b) => ORDER[a.impacts[0]!.weight] - ORDER[b.impacts[0]!.weight] || a.change.article.localeCompare(b.change.article, 'it', { numeric: true }));
  const weight: Weight = sorted[0]!.impacts[0]!.weight, start = sorted.map(i => i.change.start).sort()[0]!;
  const byDoubt = new Map<string, Set<string>>();
  for (const m of sorted.flatMap(i => i.impacts)) for (const d of m.basis.doubts) byDoubt.set(d, (byDoubt.get(d) ?? new Set()).add(m.clauseId.split('#')[1]!));
  const doubts = [...new Set([...act.doubts, ...sorted.flatMap(i => i.change.doubts.map(d => `${unitName(i.change.article)}: ${d}`))]), ...[...byDoubt].map(([d, cs]) => `clausole ${[...cs].join(', ')}: ${d}`)];
  const text = write(doc, act, sorted, clauses, weight, doubts);
  const id = sha(`${doc.id}|${act.urn}`);
  return { id, content: sha(JSON.stringify([text, sorted])), documentId: doc.id, client: doc.client, act, start, weight, items: sorted, doubts, text };
}

function write(doc: ClientDocument, act: ActInfo, items: AlertItem[], clauses: Clause[], weight: Weight, doubts: string[]): string {
  const at = new Map(clauses.map(c => [c.id, c])), quoted = new Set<string>(), out = [`AVVISO (priorità ${weight}) - ${doc.title} - ${doc.client}`, NOTICE, '', `Atto: ${act.name}, pubblicato il ${day(act.published)}.`];
  for (const { change: ch, impacts } of items) {
    out.push('', `Art. ${ch.article}, ${ch.targetName} - in vigore dal ${day(ch.start)}`, `Disposto da: ${[...new Set(ch.edits.map(e => e.from))].join('; ')} dell'atto.`);
    const shown = ch.touches.filter(t => impacts.some(i => i.touches.includes(t)));
    for (const t of shown.slice(0, 6)) {
      const title = t.label[0]!.toUpperCase() + t.label.slice(1);
      if (t.kind === 'non letto') { out.push(`- ${title}: modifica non applicata dal motore. Istruzione dell'atto: «${cut(t.order ?? '', 600)}»`); continue; }
      out.push(`- ${title} (${t.kind})`, `  Prima: ${t.before ? `«${cut(t.before, 500)}»` : 'non esisteva'}`, `  Dopo: ${t.kind === 'rinumerato' ? t.after : t.after ? `«${cut(t.after, 500)}»` : 'non più in vigore'}`);
    }
    if (!shown.length) out.push(`- Istruzione dell'atto: «${cut(ch.edits[0]?.clause ?? '', 400)}»`);
    if (shown.length > 6) out.push(`- e altre ${shown.length - 6} parti: vedere il testo completo dell'articolo.`);
    out.push('Clausole toccate:');
    for (const i of impacts) { const c = at.get(i.clauseId)!; out.push(`- ${c.number || c.heading}${c.number && c.heading ? ` (${c.heading})` : ''} [${i.weight}]${quoted.has(c.id) ? '' : `: «${cut(c.text.replace(/\s+/g, ' '), 260)}»`}`, `  Perché: ${i.why}`); quoted.add(c.id); }
  }
  out.push('', `Da decidere: ${ASK[doc.kind]}`);
  if (act.transitional.length) out.push(`Decorrenza: leggere ${act.transitional.join(', ')} dell'atto, che può prevedere date diverse per alcuni soggetti.`);
  if (act.ownArticles) out.push(`L'atto contiene anche ${act.ownArticles} articoli che non modificano altre leggi: possono dettare regole nuove sul tema e non sono stati confrontati con il documento.`);
  if (/:decreto\.legge:/.test(act.urn)) out.push('Decreto-legge: perde efficacia se non è convertito in legge entro 60 giorni, e la conversione può cambiarne il testo.');
  out.push('', doubts.length ? `Dubbi del motore:\n${doubts.map(d => `- ${d}`).join('\n')}` : 'Dubbi del motore: nessuno segnalato.');
  return out.join('\n');
}
