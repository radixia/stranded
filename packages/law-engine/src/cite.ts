const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const TYPES: [RegExp, string][] = [
  [/Presidente della Repubblica|d\.? ?P\.? ?R\.?/i, 'decreto.del.presidente.della.repubblica'],
  [/decreto del Presidente del Consiglio dei ministri/i, 'decreto.del.presidente.del.consiglio.dei.ministri'],
  [/decreto legislativo luogotenenziale/i, 'decreto.legislativo.luogotenenziale'],
  [/decreto[- ]legge luogotenenziale/i, 'decreto.legge.luogotenenziale'],
  [/decreto luogotenenziale/i, 'decreto.luogotenenziale'],
  [/decreto legislativo del Capo provvisorio dello Stato/i, 'decreto.legislativo.del.capo.provvisorio.dello.stato'],
  [/regio decreto legislativo/i, 'regio.decreto.legislativo'],
  [/decreto[- ]legislativo|d\.? ?lgs\.?/i, 'decreto.legislativo'],
  [/regio decreto[- ]legge/i, 'regio.decreto.legge'],
  [/regio[- ]decreto/i, 'regio.decreto'],
  [/decreto(?: ?- ?| )legge|d\.? ?l\./i, 'decreto.legge'],
  [/legge costituzionale/i, 'legge.costituzionale'],
  [/legge/i, 'legge'],
];
const T = '((?:decreto del )?Presidente della Repubblica(?= \\d)|decreto del Presidente della Repubblica|d\\.P\\.R\\.|decreto del Presidente del Consiglio dei ministri|decreto(?: legislativo|[- ]legge)? luogotenenziale|decreto legislativo del Capo provvisorio dello Stato|regio decreto legislativo|decreto[- ]legislativo|regio decreto[- ]legge|regio[- ]decreto|decreto(?: ?- ?| )legge|legge costituzionale|legge)';
/** `urn` is empty for an act that is named but is not on Normattiva, or is not to be edited. */
export interface ActRef {
  urn: string; annex: string;
  /** What the text calls the act ("testo unico", "regolamento"), when its articles may be those of a text it approves. */
  book?: string;
}
const ATT = "(?:disposizioni|norme) (?:di attuazione|per l'attuazione|di coordinamento|transitorie)(?:,? (?:e )?(?:di attuazione|di coordinamento|transitorie|regolamentari))*,? (?:del|per il)";
const CODES: [RegExp, ActRef][] = [
  [new RegExp(`${ATT} codice di procedura penale`, 'i'), { urn: 'urn:nir:stato:decreto.legislativo:1989-07-28;271', annex: '', book: 'NORME' }],
  [new RegExp(`${ATT} codice di procedura civile`, 'i'), { urn: 'urn:nir:stato:regio.decreto:1941-12-18;1368', annex: 'DISPOSIZIONI PER L\'ATTUAZIONE' }],
  [new RegExp(`${ATT} codice civile`, 'i'), { urn: 'urn:nir:stato:regio.decreto:1942-03-30;318', annex: 'DISPOSIZIONI PER L\'ATTUAZIONE' }],
  [new RegExp(`${ATT} codice penale(?! militare)`, 'i'), { urn: 'urn:nir:stato:regio.decreto:1931-05-28;601', annex: '' }],
  [/codice di procedura civile/i, { urn: 'urn:nir:stato:regio.decreto:1940-10-28;1443', annex: 'CODICE DI PROCEDURA CIVILE' }],
  [/codice di procedura penale/i, { urn: 'urn:nir:stato:decreto.del.presidente.della.repubblica:1988-09-22;447', annex: 'CODICE DI PROCEDURA PENALE' }],
  [/codice penale militare di pace/i, { urn: 'urn:nir:stato:regio.decreto:1941-02-20;303', annex: 'CODICE PENALE MILITARE DI PACE' }],
  [/codice civile/i, { urn: 'urn:nir:stato:regio.decreto:1942-03-16;262', annex: 'CODICE CIVILE' }],
  [/codice penale/i, { urn: 'urn:nir:stato:regio.decreto:1930-10-19;1398', annex: 'CODICE PENALE' }],
  [/codice della navigazione/i, { urn: 'urn:nir:stato:regio.decreto:1942-03-30;327', annex: 'CODICE DELLA NAVIGAZIONE' }],
];
/** "del testo unico di cui al regio decreto ...": the articles meant are those of the text the act approves. */
const BOOK = /(testo unico|regolamento|ordinamento|codice|statuto|disposizioni|norme)\b(?:(?!\b(?:articol|decreto|legge|allegat[oi] )\w*)[^.;:]){0,220}?(?:di cui al|di cui alla|approvat[oaie] con|emanat[oaie] con|allegat[oaie] al|anness[oaie] al|approvat[oaie] dal)(?: (?:citat|medesim|predett|stess)[oa])? $/i;
const book = (before: string) => { const b = BOOK.exec(before.slice(-300))?.[1]?.toUpperCase(); return b ? { book: b } : {}; };
const FULL = new RegExp(`${T},? ?(?:del(?:l')? ?)?(\\d{1,2})[°º]? (${MONTHS.join('|')}),? (\\d{4}),? n\\.? ?(\\d+)`, 'gi');
/** "i decreti legislativi 24 febbraio 1997, n. 46, e 14 dicembre 1992, n. 507": one noun for several acts. */
const DATED = `(\\d{1,2})[°º]? (${MONTHS.join('|')}) (\\d{4}),? n\\.? ?(\\d+)`;
const SEVERAL = new RegExp(`(leggi|decreti[- ]legge|decreti legislativi|regi decreti(?:[- ]legge)?|decreti del Presidente della Repubblica) (${DATED}(?:(?:, | e |, e |,? nonche' )${DATED})+)`, 'gi');
const SINGULAR: [RegExp, string][] = [[/^leggi/i, 'legge'], [/^decreti[- ]legge/i, 'decreto-legge'], [/^decreti leg/i, 'decreto legislativo'], [/^regi decreti.legge/i, 'regio decreto-legge'], [/^regi/i, 'regio decreto'], [/^decreti del/i, 'decreto del Presidente della Repubblica']];
/** "decreto-legge n. 203 del 20 ottobre 2010" */
const TURNED = new RegExp(`${T} n\\. ?(\\d+),? del(?:l')? ?(\\d{1,2})[°º]? (${MONTHS.join('|')}) (\\d{4})`, 'gi');
const SHORT = new RegExp(`${T} n\\. ?(\\d+) del (\\d{4})`, 'gi');
const type = (s: string) => TYPES.find(([re]) => re.test(s))![1];
const DAY = `\\d{1,2}[°º]? (?:${MONTHS.join('|')}) \\d{4}`;
/** Acts that must not be taken for the target, nor leave the target of the text around them standing. */
const FOREIGN = [
  `decreto (?:interministeriale|ministeriale|direttoriale|del(?:la|lo|l')? ?(?:Minist|Dirett|Ragion|Capo|Commissari|Autorit|Presidente del Consiglio)(?:(?!legge|articol|decreto)[^;:.])*?),? (?:in data |del |n\\. ?\\d+ del(?:l')? ?)?${DAY}(?:,? n\\. ?\\d+)?`,
  `(?:regolamento|direttiva|decisione)(?: di esecuzione| delegat[oa]| quadro)? (?:\\((?:UE|CE|CEE|Euratom|UE, Euratom)\\)|n\\. ?\\d+[/]\\d+|\\d+/\\d+)(?: n\\.)?(?: ?\\d+/\\d+)?(?:/(?:UE|CE|CEE))?`,
  `Trattato [^,;.]{3,60}`, `present[ei] (?:decreto-legge|decreto legislativo|decreto|legge|regolamento)`,
].map(x => new RegExp(x, 'gi')).concat(/(?<!\p{L})Costituzione(?!\p{L})/gu);
const BARE = new RegExp(`(?<![\\p{L}])decreto (?:del )?(\\d{1,2})[°º]? (${MONTHS.join('|')}) (\\d{4}),? n\\. ?(\\d+)`, 'giu');
const MINISTRY = new RegExp(`^decreto del(?:la|lo|l')? ?Minist(?:r[oa]|ero) (.+?)(?:,? (?:di concerto|d'intesa) .*?)?,? (?:in data |del )?(\\d{1,2})[°º]? (${MONTHS.join('|')}) (\\d{4}),? n\\. ?(\\d+)$`, 'i');
/** Normattiva names a minister's decree after the ministry, without articles and prepositions. */
function ministry(s: string): string {
  const m = MINISTRY.exec(s.replace(/,? n\. ?(\d+),? del(?:l')? ?(\d{1,2}[°º]? \w+ \d{4})$/, ' $2, n. $1'));
  if (!m) return '';
  const name = m[1]!.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/(?:^|\s)(?:dell|all|sull|l)'/g, ' ').replace(/'/g, '')
    .split(/[\s,]+/).filter(w => w && !/^(?:il|lo|la|i|gli|le|di|del|dello|della|dei|degli|delle|per)$/.test(w)).join('.');
  // A "Ministro per ..." has no ministry.
  return `urn:nir:minist${/^per /i.test(m[1]!) ? 'ro' : 'ero'}.${name}:decreto:${m[4]}-${String(MONTHS.indexOf(m[3]!.toLowerCase()) + 1).padStart(2, '0')}-${m[2]!.padStart(2, '0')};${m[5]}`;
}
const NAMED = `(?:codice|testo unico|statuto|ordinamento|regolamento)`;
/** "codice del consumo, di cui al decreto legislativo ..." */
const ALIAS = new RegExp(`(${NAMED}(?: (?!${NAMED})[^\\s,;:.()\\d]+){1,25}),? (?:di cui al(?:la|l')?|approvato con(?: il)?|emanato con(?: il)?|adottato con(?: il)?|allegato al(?:la)?)(?: citat[oa]| medesim[oa])? $`, 'i');
/** "decreto-legge perimetro, il decreto-legge 21 ...": a definition gives the act a name of its own. */
const NICKNAME = /^((?:decreto[- ]legge|decreto legislativo|decreto|legge|testo unico|codice)(?: (?!n\.|del|di|e |in )[\p{L}-]{2,20}){1,3})(?:,|:| si intende) (?:il|la|l') ?$/iu;
const CARRIES_OUT = /(?<![\p{L}])regolamento (?:recante \p{L}+ )?(?:di|per l') ?(?:attuazione|esecuzione|applicazione) (?:del|dello|della|dell') ?(?:codice|testo unico|decreto|legge)(?: (?!di cui|approvat|emanat|adottat)[^\s,;:.()\d]+){0,8}/giu;
/** "del Codice della proprieta'" and "del Codice di proprieta'" are one name. */
const plain = (s: string) => s.toLowerCase().replace(/(?<![\p{L}])(?:del(?:lo|la|le)?|dell'|dei|degli|di)(?![\p{L}]) ?/gu, 'di ');
/** "il medesimo decreto": the act named last, of that type. */
const BACK = new RegExp(`(?:medesim|stess|predett|suddett|citat|richiamat)[oa] (decreto legislativo|decreto-legge|decreto del Presidente della Repubblica|regio decreto|decreto|legge|codice|testo unico)(?! (?:\\d|n\\.|(?:del|di|della) ))`, 'gi');

export const refOf = (a: ActRef): ActRef => ({ urn: a.urn, annex: a.annex, ...(a.book ? { book: a.book } : {}) });
export interface Cited extends ActRef { at: number; end: number; back?: boolean }
/**
 * Finds the acts named in a piece of text. It remembers what it has seen, so
 * "decreto-legge n. 78 del 2010", "codice del consumo" and "medesimo decreto"
 * resolve to the full citation given earlier in the same act.
 */
export class Citations {
  /** `own`: the act being read. A minister's decree that says "decreto 13 gennaio 2010, n. 33" means one of the same ministry. */
  private house: string | undefined;
  constructor(own = '') { this.house = /^urn:nir:([^:]*minist[^:]*):decreto:/.exec(own)?.[1]; }
  private short = new Map<string, string>();
  private alias = new Map<string, ActRef>();
  private named = new Map<string, ActRef>();
  private carries = new Map<string, ActRef>();
  private seen: { name: string; ref: ActRef }[] = [];
  learn(t: string) {
    for (const a of this.all(t)) if (a.urn && !a.back) {
      const x = ALIAS.exec(t.slice(0, a.at)), ref = refOf(a);
      if (x) this.alias.set(x[1]!.toLowerCase(), ref);
      // "decreto 13 gennaio 2010, n. 33, recante il regolamento di attuazione del codice ...": from here on that name is the decree.
      const carries = /^,? (?:recante|concernente) (?:il )?(?=regolamento)/i.exec(t.slice(a.end));
      if (carries) for (const m of t.slice(a.end + carries[0].length).matchAll(CARRIES_OUT)) { if (!m.index) this.carries.set(plain(m[0]), ref); break; }
      const nick = NICKNAME.exec(t.slice(0, a.at)); if (nick) this.alias.set(nick[1]!.toLowerCase(), ref);
      this.seen.push({ name: `${t.slice(a.at, a.end)} ${x?.[1] ?? ''}`.toLowerCase(), ref });
    }
  }
  /** "«TUF»: il testo unico ... di cui al decreto legislativo ...": a short name the act gives. */
  define(name: string, t: string) {
    const a = this.all(t).find(x => x.urn && !x.back);
    if (a && /^\p{Lu}[\p{L} ]{1,60}$/u.test(name)) this.named.set(name, refOf(a));
  }
  private urn(m: ArrayLike<string>) {
    const mm = String(MONTHS.indexOf(m[3]!.toLowerCase()) + 1).padStart(2, '0');
    return `urn:nir:stato:${type(m[1]!)}:${m[4]}-${mm}-${m[2]!.padStart(2, '0')};${m[5]}`;
  }
  /** Every act named in `t`, in order, with its position. */
  all(t: string): Cited[] {
    const out: Cited[] = [];
    const add = (r: ActRef, at: number, len: number, back?: boolean) => {
      if (!out.some(o => at < o.end && at + len > o.at)) out.push({ ...r, at, end: at + len, back });
    };
    for (const m of t.matchAll(FULL)) {
      const urn = this.urn(m);
      this.short.set(`${type(m[1]!)}:${m[4]};${m[5]}`, urn);
      add({ urn, annex: '', ...book(t.slice(0, m.index)) }, m.index, m[0].length);
    }
    for (const m of t.matchAll(SEVERAL)) {
      const one = SINGULAR.find(([re]) => re.test(m[1]!))![1], from = m.index + m[0].length - m[2]!.length;
      let first = true;
      for (const d of m[2]!.matchAll(new RegExp(DATED, 'gi'))) {
        const at = first ? m.index : from + d.index;
        add({ urn: this.urn([d[0], one, d[1]!, d[2]!, d[3]!, d[4]!]), annex: '' }, at, from + d.index + d[0].length - at); first = false;
      }
    }
    for (const m of t.matchAll(TURNED)) add({ urn: this.urn([m[0], m[1]!, m[3]!, m[4]!, m[5]!, m[2]!]), annex: '' }, m.index, m[0].length);
    for (const m of t.matchAll(SHORT)) {
      const k = `${type(m[1]!)}:${m[3]};${m[2]}`;
      add({ urn: this.short.get(k) ?? `urn:nir:stato:${k}`, annex: '', ...book(t.slice(0, m.index)) }, m.index, m[0].length);
    }
    // "regolamento di attuazione del codice ...": another act, not the code it carries out.
    for (const m of t.matchAll(CARRIES_OUT)) if (!/^[^;.:]{0,80}?,? (?:di cui a|approvat|emanat|adottat)/i.test(t.slice(m.index + m[0].length))) {
      const known = [...this.carries].find(([k]) => plain(m[0]).startsWith(k));
      let len = m[0].length;
      while (known && plain(m[0].slice(0, len - 1)).startsWith(known[0])) len--;
      add(known?.[1] ?? { urn: '', annex: '' }, m.index, len);
    }
    for (const [re, r] of CODES) for (const m of t.matchAll(new RegExp(re.source, 'gi'))) add(r, m.index, m[0].length);
    for (const re of FOREIGN) for (const m of t.matchAll(re)) {
      const urn = ministry(m[0]), k = / (\d{1,2})[°º]? (\w+) (\d{4}),? n\. ?(\d+)$/.exec(m[0]);
      if (urn && k) this.short.set(`${k[1]} ${k[2]!.toLowerCase()} ${k[3]};${k[4]}`, urn);
      add({ urn, annex: '' }, m.index, m[0].length);
    }
    // "decreto 13 gennaio 2010, n. 33", after the minister who made it was named once.
    for (const m of t.matchAll(BARE)) add({ urn: this.short.get(`${m[1]} ${m[2]!.toLowerCase()} ${m[3]};${m[4]}`) ?? (this.house ? `urn:nir:${this.house}:decreto:${m[3]}-${String(MONTHS.indexOf(m[2]!.toLowerCase()) + 1).padStart(2, '0')}-${m[1]!.padStart(2, '0')};${m[4]}` : ''), annex: '' }, m.index, m[0].length);
    const low = t.toLowerCase();
    for (const [name, r] of [...this.alias].sort((a, b) => b[0].length - a[0].length)) {
      const i = low.indexOf(name);
      // Followed by its own citation, the citation speaks for itself.
      if (i >= 0 && !/^,? (?:di cui|approvat|emanat|adottat|allegat)/.test(low.slice(i + name.length))) add(r, i, name.length);
    }
    for (const [name, r] of this.named) for (const m of t.matchAll(new RegExp(`(?<![\\p{L}])${name}(?![\\p{L}])`, 'gu'))) add(r, m.index, name.length);
    for (const m of t.matchAll(BACK)) {
      // Named earlier in this very text, or else in the text before it.
      const w = m[1]!.toLowerCase(), near = [...out].sort((a, b) => b.at - a.at).find(a => a.end <= m.index && a.urn && t.slice(a.at, a.end).toLowerCase().includes(w));
      const hit = near ? { ref: refOf(near) } : [...this.seen].reverse().find(s => s.name.includes(w));
      if (hit) add(hit.ref, m.index, m[0].length, true);
    }
    out.sort((a, b) => a.at - b.at);
    // "del codice penale, approvato con regio decreto ...": one act, named twice.
    for (let i = 0; i + 1 < out.length; i++) {
      const a = out[i]!, b = out[i + 1]!;
      if (a.annex && !b.annex && /^,? (?:di cui al|approvat[oa]|emanat[oa]|adottat[oa])[^.;:()]{0,50}$/i.test(t.slice(a.end, b.at)) && CODES.some(([, r]) => r.urn === a.urn)) { a.end = b.end; out.splice(i + 1, 1); }
    }
    return out;
  }
}
