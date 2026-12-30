const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const TYPES: [RegExp, string][] = [
  [/decreto del Presidente della Repubblica|d\.? ?P\.? ?R\.?/i, 'decreto.del.presidente.della.repubblica'],
  [/decreto del Presidente del Consiglio dei ministri/i, 'decreto.del.presidente.del.consiglio.dei.ministri'],
  [/decreto legislativo luogotenenziale/i, 'decreto.legislativo.luogotenenziale'],
  [/decreto legislativo del Capo provvisorio dello Stato/i, 'decreto.legislativo.del.capo.provvisorio.dello.stato'],
  [/decreto legislativo|d\.? ?lgs\.?/i, 'decreto.legislativo'],
  [/regio decreto[- ]legge/i, 'regio.decreto.legge'],
  [/regio decreto/i, 'regio.decreto'],
  [/decreto[- ]legge|d\.? ?l\./i, 'decreto.legge'],
  [/legge costituzionale/i, 'legge.costituzionale'],
  [/legge/i, 'legge'],
];
const T = '(decreto del Presidente della Repubblica|d\\.P\\.R\\.|decreto del Presidente del Consiglio dei ministri|decreto legislativo luogotenenziale|decreto legislativo del Capo provvisorio dello Stato|decreto legislativo|regio decreto[- ]legge|regio decreto|decreto[- ]legge|legge costituzionale|legge)';
export interface ActRef { urn: string; annex: string; }
const CODES: [RegExp, ActRef][] = [
  [/disposizioni (?:per l'attuazione|di attuazione) del codice civile[^,;:]*?(?:,|(?= sono| e' )|$)/i, { urn: 'urn:nir:stato:regio.decreto:1942-03-30;318', annex: 'DISPOSIZIONI PER L\'ATTUAZIONE' }],
  [/disposizioni (?:per l'attuazione|di attuazione) del codice di procedura civile/i, { urn: 'urn:nir:stato:regio.decreto:1941-12-18;1368', annex: 'DISPOSIZIONI PER L\'ATTUAZIONE' }],
  [/norme di attuazione, di coordinamento e transitorie del codice di procedura penale/i, { urn: 'urn:nir:stato:decreto.legislativo:1989-07-28;271', annex: 'NORME' }],
  [/codice di procedura civile/i, { urn: 'urn:nir:stato:regio.decreto:1940-10-28;1443', annex: 'CODICE DI PROCEDURA CIVILE' }],
  [/codice di procedura penale/i, { urn: 'urn:nir:stato:decreto.del.presidente.della.repubblica:1988-09-22;447', annex: 'CODICE DI PROCEDURA PENALE' }],
  [/codice penale militare di pace/i, { urn: 'urn:nir:stato:regio.decreto:1941-02-20;303', annex: 'CODICE PENALE MILITARE DI PACE' }],
  [/codice civile/i, { urn: 'urn:nir:stato:regio.decreto:1942-03-16;262', annex: 'CODICE CIVILE' }],
  [/codice penale/i, { urn: 'urn:nir:stato:regio.decreto:1930-10-19;1398', annex: 'CODICE PENALE' }],
  [/codice della navigazione/i, { urn: 'urn:nir:stato:regio.decreto:1942-03-30;327', annex: 'CODICE DELLA NAVIGAZIONE' }],
];
/** "del testo unico di cui al regio decreto ...": the articles meant are those of the text the act approves. */
const BOOK = /(testo unico|regolamento|ordinamento|codice|statuto|disposizioni|norme)\b(?:(?!\b(?:articol|decreto|legge|allegat[oi] )\w*)[^.;:]){0,220}?(?:di cui al|di cui alla|approvat[oaie] con|emanat[oaie] con|allegat[oaie] al|anness[oaie] al|approvat[oaie] dal)(?: (?:citat|medesim|predett|stess)[oa])? $/i;
const book = (before: string) => BOOK.exec(before.slice(-300))?.[1]?.toUpperCase() ?? '';
const FULL = new RegExp(`${T},? (\\d{1,2})[°º]? (${MONTHS.join('|')}) (\\d{4}),? n\\. ?(\\d+)`, 'gi');
const SHORT = new RegExp(`${T} n\\. ?(\\d+) del (\\d{4})`, 'gi');
const type = (s: string) => TYPES.find(([re]) => re.test(s))![1];

/**
 * Finds the acts named in a piece of text. It remembers what it has seen, so
 * "decreto-legge n. 78 del 2010" and "medesimo decreto" resolve to the full
 * citation given earlier in the same act.
 */
export class Citations {
  private short = new Map<string, string>();
  last?: ActRef;
  learn(t: string) {
    for (const m of t.matchAll(FULL)) this.short.set(`${type(m[1]!)}:${m[4]};${m[5]}`, this.urn(m));
  }
  private urn(m: RegExpMatchArray) {
    const mm = String(MONTHS.indexOf(m[3]!.toLowerCase()) + 1).padStart(2, '0');
    return `urn:nir:stato:${type(m[1]!)}:${m[4]}-${mm}-${m[2]!.padStart(2, '0')};${m[5]}`;
  }
  /** Every act named in `t`, in order, with its position. */
  all(t: string): (ActRef & { at: number; end: number })[] {
    const out: (ActRef & { at: number; end: number })[] = [];
    const add = (r: ActRef, at: number, len: number) => {
      if (!out.some(o => at < o.end && at + len > o.at)) out.push({ ...r, at, end: at + len });
    };
    for (const [re, r] of CODES) for (const m of t.matchAll(new RegExp(re.source, 'gi'))) add(r, m.index, m[0].length);
    for (const m of t.matchAll(FULL)) add({ urn: this.urn(m), annex: book(t.slice(0, m.index)) }, m.index, m[0].length);
    for (const m of t.matchAll(SHORT)) {
      const k = `${type(m[1]!)}:${m[3]};${m[2]}`;
      add({ urn: this.short.get(k) ?? `urn:nir:stato:${k}`, annex: book(t.slice(0, m.index)) }, m.index, m[0].length);
    }
    return out.sort((a, b) => a.at - b.at);
  }
}
