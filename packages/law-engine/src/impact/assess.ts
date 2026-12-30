/** Does a change of law matter for a clause? Every "no" on a real link is kept with its rule and reason. */
import { isAnnexKey, unitName } from '../annex.ts';
import { sameAct } from './client-cite.ts';
import { pathLabel } from './changes.ts';
import { sameAnnex, type ReadClause } from './basis.ts';
import type { ClientDocument, Impact, LawChange, LegalBasis, LegalPath, Suppressed, SuppressionRule, Touch, Weight } from './domain.ts';
import { fold, sharesSubject, topicOf } from './topics.ts';

const same = (a: LegalPath[number], b: LegalPath[number]) => a.kind === b.kind && a.num.replace('#', '') === b.num.replace('#', '')
  // "ultimo comma" cannot be placed without the text: treat it as a possible match.
  || a.kind === b.kind && (a.num.startsWith('#-') || b.num.startsWith('#-'));
/** A clause on "comma 2, lettera a)" is touched by a change to that letter, to anything inside it, or to the words of comma 2 that govern it. */
export function reaches(relied: LegalPath, touched: LegalPath): boolean {
  for (let i = 0; i < Math.min(relied.length, touched.length); i++) if (!same(relied[i]!, touched[i]!)) return false;
  return true;
}

/** Changes to these words alter what somebody must do, or what happens if they do not. */
const FORCE = /\b(?:obblig\w*|dev[eo]\w*|diviet\w*|vietat\w*|null[oai]\w*|sanzion\w*|decad\w*|termin[ei]|entro|giorni|mesi|euro|ammenda|arresto|responsabil\w*|risarcimento|non)\b/i;

export type Finding = { ok: true; impact: Impact } | { ok: false; suppressed: Suppressed };
export function assess(doc: ClientDocument, read: ReadClause, change: LawChange): Finding[] {
  const linked = read.bases.filter(b => sameAct(b.act, change.target) && sameAnnex(b.annex, change.annex) && (!b.article || b.article === change.article));
  const found = linked.map(b => judge(doc, read, b, change));
  // One clause may rest twice on the same article: a kept link makes the set-aside ones redundant, unless they say something else.
  const kept = found.filter(f => f.ok);
  if (!kept.length) return found.slice(0, 1);
  const best = kept.sort((a, b) => ORDER[(a as { impact: Impact }).impact.weight] - ORDER[(b as { impact: Impact }).impact.weight])[0] as { ok: true; impact: Impact };
  const all = kept.flatMap(f => f.ok ? f.impact.touches : []);
  return [{ ok: true, impact: { ...best.impact, touches: change.touches.filter(t => all.includes(t)) } }];
}
/** A clause that cites another rule for the same topic is listed, in last place, only when the alert already shows this change for other clauses. */
export function alsoRead(s: Suppressed): Impact {
  const { rule: _, ...impact } = s;
  return { ...impact, weight: 'bassa', why: `Stesso tema di altre clausole di questo avviso: ${topicOf(s.basis.topic)!.name}. La clausola cita già «${s.basis.covered}»; da rileggere insieme alle altre.` };
}
export const ORDER: Record<Weight, number> = { alta: 0, media: 1, bassa: 2 };

function judge(doc: ClientDocument, read: ReadClause, basis: LegalBasis, change: LawChange): Finding {
  const { clause } = read;
  const base = { id: `${clause.id}>${change.id}`, clauseId: clause.id, documentId: doc.id, changeId: change.id, basis };
  const place = `${unitName(change.article)} ${change.targetName}`;
  const no = (rule: SuppressionRule, why: string, touches: Touch[] = change.touches): Finding =>
    ({ ok: false, suppressed: { ...base, touches, weight: 'bassa', why, rule } });

  if (doc.date && doc.date >= change.start)
    return no('documento-successivo', `il documento è del ${doc.date}, la modifica è in vigore dal ${change.start}: il testo dovrebbe già tenerne conto`);
  if (!basis.article) return no('solo-atto', `la clausola richiama ${change.targetName} nel suo insieme; la modifica riguarda solo ${isAnnexKey(change.article) ? '' : 'l\''}${unitName(change.article)}`);
  const touches = change.touches.filter(t => reaches(basis.path, t.path));
  if (!change.touches.length && basis.source === 'dedotta') return no('differenza-non-visibile', `il collegamento è dedotto dal tema e il motore non sa mostrare che cosa è cambiato nell'${place}`);
  if (!change.touches.length) return { ok: true, impact: { ...base, touches: [], weight: 'bassa', why: `l'${place} è tra gli articoli modificati, ma il motore non sa mostrare che cosa è cambiato` } };
  if (!touches.length) return no('unita-non-toccata',
    `la clausola si fonda su ${pathLabel(basis.path)}; la modifica riguarda ${[...new Set(change.touches.map(t => t.label))].slice(0, 6).join('; ')}`);
  // A renumbered unit breaks the citation of whoever names it.
  const moved = basis.path.length > 0 && basis.source === 'citata' && touches.find(t => t.kind === 'rinumerato' && t.path.length <= basis.path.length);
  const real = touches.filter(t => t.substance !== 'formale');
  if (moved && !real.length) return { ok: true, impact: { ...base, touches, weight: 'bassa', why: `il rinvio a ${moved.label} dell'${place} va aggiornato: la disposizione è ${moved.after}` } };
  if (!real.length) return no('solo-forma', `nell'${place} cambiano solo numerazione o denominazioni`, touches);

  if (basis.source === 'dedotta') {
    const topic = topicOf(basis.topic)!;
    const words = fold([...real.map(t => `${t.before} ${t.after}`), ...change.edits.filter(e => !e.ok).map(e => e.clause)].join(' '));
    if (basis.broad && !sharesSubject(topic, fold(clause.text), words)) return no('altro-argomento', `il collegamento è dedotto dal tema «${topic.name}», ma la parte modificata parla d'altro`, real);
    if (basis.covered) return no('norma-gia-citata', `per questo tema la clausola si fonda già su «${basis.covered}», che ha una valutazione propria`, real);
  }
  const words = real.map(t => `${t.before} ${t.after}`).join(' ');
  const gone = real.some(t => t.kind === 'abrogato' && t.path.length <= basis.path.length);
  const unread = real.some(t => t.kind === 'non letto');
  let weight: Weight = real.every(t => t.substance === 'rinvio') ? 'bassa' : gone ? 'alta' : basis.source === 'dedotta' ? 'media' : basis.path.length ? 'alta' : FORCE.test(words) ? 'alta' : 'media';
  if (basis.source === 'dedotta' && weight === 'alta') weight = 'media';
  if (basis.source === 'citata' && basis.doubts.length && weight === 'alta') weight = 'media';

  const link = basis.source === 'citata' ? `La clausola cita «${basis.quote}»` : `La clausola tratta di ${topicOf(basis.topic)!.name} (collegamento dedotto dalle parole «${basis.quote}»)`;
  const labels = [...new Set(real.map(t => t.label))], where = labels.length > 4 ? `${labels.slice(0, 4).join('; ')} e altre ${labels.length - 4} parti` : labels.join('; ');
  const what = change.kind === 'abrogazione' ? `l'${place} è abrogato${basis.source === 'citata' ? ': il richiamo non ha più una norma in vigore' : ''}`
    : change.kind === 'articolo nuovo' ? `l'${place} è una norma nuova sullo stesso tema`
    : unread && real.every(t => t.kind === 'non letto') ? `l'${place} (${where}) è modificato, ma il motore non ha saputo applicare l'istruzione`
    : gone ? `la parte su cui si fonda (${where}) dell'${place} è stata abrogata o tolta`
    : real.every(t => t.substance === 'rinvio') ? `nell'${place} (${where}) cambia solo una norma richiamata`
    : `dell'${place} cambia: ${where}`;
  return { ok: true, impact: { ...base, touches: real, weight, why: `${link}; ${what}.` } };
}
