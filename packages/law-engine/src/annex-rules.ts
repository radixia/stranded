import type { Op, Step, UnitKind } from './directives.ts';
import { QRE } from './quotes.ts';

/**
 * The forms of instruction an annex is changed with. The reader of articles
 * finds its places in a tree of commas and letters; an annex has other units,
 * so `annex-read.ts` pairs these forms with its own places.
 */
/** Words that announce a reference ("di cui al comma 1"), not the place to edit. */
export const REFERS = /(?:di cui|ai sensi|per gli effetti|in attuazione|nel rispetto|previst[aeio]|indicat[aeio]|disciplinat[aeio]|stabilit[aeio]|introdott[aeio]|modificat[aeio]|sostituit[aeio]|inserit[aeio]|come|fermo restando quanto) (?:a|al|allo|alla|all'|ai|agli|alle|dal|dallo|dalla|dall'|dai|dagli|dalle|del|dello|della|dell'|dei|degli|delle|nel|nella|nell')\s*$/i;
const O = 'primo|prima|secondo|seconda|terzo|terza|quarto|quinto|sesto|settimo|ottavo|nono|decimo|undicesimo|dodicesimo|ultimo|ultima|penultimo';
export const UNIT = `(?:comm[ai]|letter[ae]|numer[oi]|articol[oi]|period[oi]|alinea|rubrica|capovers[oi])`;
const SOST = `(?:e'|sono|è) sostituit[aeio] (?:dal(?:la|le)?|dai|dagli)(?: seguent[ei])?`;
const INS = `(?:(?:e'|è|sono) )?(?:inserit|aggiunt)[aeio](?:,? (?:in fine|infine))?`;
const PAR = `(?:parol[ae]|cifr[ae]|segn[oi](?: di interpunzione)?|period[oi]|numer[oi]|espression[ei]|importo|rubrica)`;

type Rule = [RegExp, (m: RegExpExecArray, q: (i?: string) => string, h: H) => Op | undefined];
interface H { units(t: string): Step[]; pre: string }
const rx = (s: string) => new RegExp(s.replaceAll('%Q', QRE), 'i');
const kindOf = (w: string): UnitKind => /^comm|capov/i.test(w) ? 'comma' : /^lett/i.test(w) ? 'letter' : /^num/i.test(w) ? 'number' : /^art/i.test(w) ? 'article' : 'period';

/** Tried at every position; the earliest match wins, then the first in this list. */
export const RULES: Rule[] = [
  // words
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:fino )?a(?:lle parole)?:? ?%Q,?(?: ovunque ricorr[^,]*,)? ${SOST}:? ?%Q`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), to: q(m[2]), text: q(m[3]), every: false })],
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:fino )?a(?:lle parole)?:? ?%Q,? sono (?:soppresse|abrogate)`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), to: q(m[2]), text: '', every: false })],
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:e )?(?:sino|fino) alla fine(?: (del periodo|del comma|della lettera|del numero|dell'alinea|dell'articolo))?,? ${SOST}:? ?%Q`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), toEnd: /periodo/.test(m[2] ?? '') ? 'period' : 'unit', text: q(m[3]), every: false })],
  [rx(`(?:le )?parole(?: da)?:? ?%Q,? (?:e )?(?:sino|fino) alla fine(?: (del periodo|del comma|della lettera|del numero|dell'alinea|dell'articolo))?,? sono soppresse`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), toEnd: /periodo/.test(m[2] ?? '') ? 'period' : 'unit', text: '', every: false })],
  [rx(`(?:l[ae]|il|i|gli|l')? ?${PAR}:? ?%Q,?((?:,? ?(?:ovunque|dovunque|ogni volta|ovunque esse)[^,;:]*,?)?) ${SOST}(?: ${PAR})?:? ?%Q`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), text: q(m[3]), every: !!m[2] })],
  [rx(`(?:l[ae]|il|i|gli|l')? ?${PAR}:? ?%Q,?((?:,? ?(?:ovunque|dovunque)[^,;:]*,?)?) (?:sono|e'|è) (?:soppress|abrogat|eliminat)[aeio]`),
    (m, q) => ({ t: 'replaceWords', old: q(m[1]), text: '', every: !!m[2] })],
  [rx(`(dopo|prima del(?:la|le)?|prima di) (?:l[ae] |il )?${PAR}:? ?%Q,?((?:,? ?(?:ovunque|dovunque)[^,;:]*,?)?) ${INS},? (?:l[ae]|il|i) seguent[ei](?: ${PAR})?:? ?%Q`),
    (m, q) => ({ t: 'insertWords', where: /^dopo/i.test(m[1]!) ? 'after' : 'before', anchor: q(m[2]), text: q(m[4]), every: !!m[3] })],
  // additions at the end or the start
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],? in fine,? (?:l[ae]|il|i) seguent[ei]:? ?(parol[ae]|period[oi])?:? ?%Q`),
    (m, q) => ({ t: 'append', what: /^period/i.test(m[1] ?? '') ? 'period' : 'words', text: q(m[2]) })],
  [rx(`in fine,? (?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],? (?:l[ae]|il|i) seguent[ei]:? ?(parol[ae]|period[oi])?:? ?%Q`),
    (m, q) => ({ t: 'append', what: /^period/i.test(m[1] ?? '') ? 'period' : 'words', text: q(m[2]) })],
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt)[aeio],? (?:l[ae]|il|i) seguent[ei] (parole|period[oi]):? ?%Q`),
    (m, q) => ({ t: 'append', what: /^period/i.test(m[1]!) ? 'period' : 'words', text: q(m[2]) })],
  [rx(`(?:(?:e'|è|sono) )?premess[aeio],? (?:l[ae]|il|i) seguent[ei] (parol[ae]|period[oi]):? ?%Q`),
    (m, q) => ({ t: 'prepend', what: /^period/i.test(m[1]!) ? 'period' : 'words', text: q(m[2]) })],
  // whole units
  [rx(`(dopo|prima del(?:la|l')?) ?((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,60}?|(?:${O}) (?:comma|periodo|capoverso))),? ${INS},? (?:l[ae]|il|i|gli) seguent[ei]:? ?(${UNIT})?:? ?%Q`),
    (m, q, h) => {
      const u = h.units(m[2]!), a = u[u.length - 1];
      return a && { t: 'insertUnit', kind: a.kind, anchor: a, where: /^dopo/i.test(m[1]!) ? 'after' : 'before', text: q(m[4]) };
    }],
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],? (in fine, )?(?:l[ae]|il|i|gli) seguent[ei] (comm[ai]|letter[ae]|numer[oi]|articol[oi]):? ?%Q`),
    (m, q) => ({ t: 'insertUnit', kind: kindOf(m[2]!), where: 'end', text: q(m[3]) })],
  [rx(`(?:(?:e'|è|sono) )?premess[aeio],? (?:l[ae]|il|i|gli) seguent[ei] (comm[ai]|letter[ae]|numer[oi]|articol[oi]):? ?%Q`),
    (m, q) => ({ t: 'insertUnit', kind: kindOf(m[1]!), where: 'start', text: q(m[2]) })],
  [rx(`((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,80}?|(?:(?:${O})(?:, | e )?)+ (?:comm[ai]|period[oi]|capovers[oi])[^\u27e6;:]{0,40}?)),? ${SOST}(?: ${UNIT})?:? ?%Q`),
    (m, q, h) => { const u = h.units(m[1]!); return u.length ? { t: 'replaceUnit', units: u, text: q(m[2]) } : undefined; }],
  [rx(`((?:l'|il |la |i |le |gli )?(?:${UNIT}[^\u27e6;:]{0,400}?|(?:(?:${O})(?:, | e )?)+ (?:comm[ai]|period[oi]|capovers[oi])[^\u27e6;:]{0,40}?)),? (?:e'|sono|è) (abrogat|soppress)[aeio]`),
    (m, _q, h) => { const u = h.units(m[1]!); return u.length ? { t: 'repealUnit', units: u, how: /^abr/i.test(m[2]!) ? 'abrogato' : 'soppresso' } : undefined; }],
];
/** Signs of an instruction in text that no rule consumed. */
export const UNREAD = /\b(?:sostituit|inserit|aggiunt|soppress|premess|spostat|rinumerat|differit)[aeio]\b/i;
