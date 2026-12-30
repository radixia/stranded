import type { Act } from './model.ts';

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
const D = `(\\d{1,2})[°º]? (${MONTHS.join('|')}) (\\d{4})`;
export const readDate = (s: string): string | undefined => {
  const m = new RegExp(D, 'i').exec(s);
  return m ? `${m[3]}-${String(MONTHS.indexOf(m[2]!.toLowerCase()) + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')}` : undefined;
};

export interface Start {
  /** Entry into force. */
  date: string; why: string; doubts: string[];
  /** Later date from which the act says its provisions take effect. */
  effect?: string; effectWhy?: string;
}
/** "a decorrere dal 1 gennaio 2024" in front of an instruction. */
export function clauseDate(t: string): string | undefined {
  const m = /(?:a decorrere|con effetto|con decorrenza|a partire) (?:dal|dall')\s?([^,;:]{0,40})/i.exec(t);
  return m ? readDate(m[1]!) : undefined;
}
/** First day on which a decree-law that was not converted no longer counts: sixty days after publication (art. 77 Cost.). */
export const lapseDay = (published: string) => addDays(published, 61);
/** When an act takes effect: what it says, else fifteen days after publication. */
export function entryIntoForce(act: Act): Start {
  const s = inForce(act);
  for (const a of act.articles) if (!a.annex) {
    const m = new RegExp(`(?:le disposizioni (?:di cui al|del) presente (?:decreto|legge)|il presente decreto|la presente legge)[^.]{0,120}?(?:hanno|ha|producono|produce) (?:effetto|effetti)[^.]{0,40}? dal(?:l')? ?(${D})`, 'i').exec(a.raw.join(' '));
    const d = m && readDate(m[1]!);
    if (m && d && d > s.date) { s.effect = d; s.effectWhy = `art. ${a.id}: ${m[0]}`; break; }
  }
  return s;
}
function inForce(act: Act): Start {
  const doubts: string[] = [];
  const whole = act.articles.filter(a => !a.annex).map(a => a.raw.join('\n'));
  for (const t of [...whole].reverse()) {
    let m = /entra(?:no)? in vigore (il giorno stesso|il giorno successivo a quello|il giorno successivo alla data|il giorno stesso a quello|il giorno dopo)[^.]*pubblicazione/i.exec(t);
    if (m) return { date: addDays(act.published, /stesso/i.test(m[1]!) ? 0 : 1), why: m[0], doubts };
    m = /entra(?:no)? in vigore (?:il|dal|l'|a decorrere dal) ?([^.]{0,40})/i.exec(t);
    const d = m && readDate(m[1]!);
    if (m && d) return { date: d, why: m[0], doubts };
    m = /entra(?:no)? in vigore (?:il |dal )?(\w+) giorno successivo/i.exec(t);
    if (m) {
      const n: Record<string, number> = { quinto: 5, decimo: 10, quindicesimo: 15, trentesimo: 30, sessantesimo: 60, novantesimo: 90 };
      const k = n[m[1]!.toLowerCase()];
      if (k) return { date: addDays(act.published, k), why: m[0], doubts };
    }
  }
  // The amendments of a conversion law run from the day after its publication (law 400 of 1988, art. 15).
  if (act.articles.some(a => !a.annex && /\bconvertit[oi] in legge\b/i.test(a.raw.join(' '))))
    return { date: addDays(act.published, 1), why: 'giorno successivo alla pubblicazione della legge di conversione (art. 15, legge n. 400 del 1988)', doubts };
  return { date: addDays(act.published, 15), why: 'quindicesimo giorno dopo la pubblicazione (art. 73 Cost.)', doubts };
}
