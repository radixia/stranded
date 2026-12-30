import { periods } from './apply.ts';
import { Citations } from './cite.ts';
import type { Edit } from './directives.ts';
import type { Act, Article, Node } from './model.ts';
import { mask, QRE } from './quotes.ts';
import { readRefs, within, type Scope } from './refs.ts';
import { buildTree, labelOf } from './structure.ts';

const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
export const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);
/** Same day of a later month, or its last day when that month is shorter. */
export function addMonths(d: string, n: number): string {
  const [y, m, day] = d.split('-').map(Number) as [number, number, number], k = y * 12 + m - 1 + n;
  const last = new Date(Date.UTC(Math.floor(k / 12), k % 12 + 1, 0)).getUTCDate();
  return `${Math.floor(k / 12)}-${pad(k % 12 + 1)}-${pad(Math.min(day, last))}`;
}
const pad = (n: number | string) => String(n).padStart(2, '0');
const monthStart = (d: string, n: number) => `${addMonths(`${d.slice(0, 7)}-01`, n).slice(0, 7)}-01`;
const D = `(\\d{1,2})[°ºo]? (${MONTHS.join('|')}) (\\d{4})`;
export const readDate = (s: string): string | undefined => {
  const m = new RegExp(D, 'i').exec(s);
  return m ? `${m[3]}-${pad(MONTHS.indexOf(m[2]!.toLowerCase()) + 1)}-${pad(m[1]!)}` : undefined;
};

const CARD: Record<string, number> = { un: 1, uno: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, dodici: 12, quindici: 15, diciotto: 18, venti: 20, ventiquattro: 24, trenta: 30, trentasei: 36, quarantacinque: 45, sessanta: 60, settantacinque: 75, novanta: 90, centoventi: 120, centocinquanta: 150, centottanta: 180, duecentodieci: 210, duecentoquaranta: 240, duecentosettanta: 270, trecentosessantacinque: 365 };
const ORD: Record<string, number> = { primo: 1, secondo: 2, terzo: 3, quarto: 4, quinto: 5, sesto: 6, settimo: 7, ottavo: 8, nono: 9, decimo: 10, undicesimo: 11, dodicesimo: 12, quindicesimo: 15, ventesimo: 20, trentesimo: 30, quarantacinquesimo: 45, sessantesimo: 60, settantacinquesimo: 75, novantesimo: 90, centoventesimo: 120, centocinquantesimo: 150, centottantesimo: 180 };
const card = (s: string) => /^\d+$/.test(s) ? +s : CARD[s.toLowerCase()];
const ordinal = (s: string) => ORD[s.toLowerCase()] ?? (/^\d+[°º]$/.test(s) ? parseInt(s) : undefined);

/** A point in time read from words. No date means it could not be fixed on publication day. */
export interface Moment {
  date?: string;
  /** The event it waits for, quoted, when no date can be known yet. */
  pending?: string;
  /** Counts tax years, not days: it says which years the text covers. */
  tax?: boolean;
  words: string; doubts: string[];
}
/** The law that converted a decree-law: unknown until it is published. */
export interface Turned { published: string; inForce: string }
interface Base { turned?: Turned; published: string; inForce?: string; /** Day the whole act takes effect, when later. */ effect?: string }

const OWN = "(?:(?:de|a)l(?:la|l')? ?(?:present[ei]|medesim[oa]|stess[oa]|predett[oa]) |del codice|del testo unico)";
/** The day an event named in the text happened, for the few events known on publication day. */
function event(s: string, b: Base): { date?: string; end: number } | undefined {
  const c = /^[^,;.]{0,60}?\b(entrata in vigore|pubblicazione)\b(?: (?:nella|sulla|in) Gazzetta Ufficiale)? della (?:relativa )?legge di conversione(?: in legge)?(?: del presente decreto(?:-legge)?)?/i.exec(s);
  if (c && b.turned) return { date: /^entrata/i.test(c[1]!) ? b.turned.inForce : b.turned.published, end: c[0].length };
  const e = named(s, b);
  // "pubblicazione nella Gazzetta Ufficiale della legge di conversione" is not this act's.
  return e && /^,? (?:del|della|dello|dell'|dei|delle|degli) ?(?!present|medesim|stess|predett|Repubblica)/i.test(s.slice(e.end)) || /legge di conversione/i.test(s.slice(0, e?.end ?? 0)) ? undefined : e;
}
function named(s: string, b: Base): { date?: string; end: number } | undefined {
  let m = new RegExp(`^[^,;.]{0,60}?\\bentrata in vigore(?: ${OWN}[a-z-]*(?: legislativo)?| dell[ae] present[ei] \\w+(?: di legge)?|(?=\\s*(?:[,;.:)]|$|e |sono |si |all')))`, 'i').exec(s);
  if (m) return { date: b.inForce, end: m[0].length };
  // "dalla data in cui acquistano efficacia le norme del presente decreto"
  m = /^(?:data |giorno |momento )?in cui (?:(entra(?:no)? in vigore)|(?:acquista(?:no)?|ha|hanno) (?:efficacia|effetto)) (?:(?:le (?:norme|disposizioni) (?:del|della)|il|la) )?(?:presente|medesim[oa]) \w+/i.exec(s);
  if (m) return { date: m[1] ? b.inForce : b.effect ?? b.inForce, end: m[0].length };
  m = new RegExp(`^[^,;.]{0,60}?\\bpubblicazione(?: ${OWN}[a-z-]*(?: legislativo)?)?(?=\\s*(?:[,;.:)]|$|e |sono |si |nella Gazzetta|sulla Gazzetta|in Gazzetta))(?: (?:nella|sulla|in) Gazzetta Ufficiale(?: della Repubblica(?: italiana)?)?(?: ${OWN}[a-z-]*)?)?`, 'i').exec(s);
  if (m && !/pubblicazione dell[ao'] (?!present|stess|medesim)/i.test(m[0])) return { date: b.published, end: m[0].length };
  return undefined;
}
/** Read a time expression that starts at the beginning of `s`. */
export function readWhen(s0: string, b: Base): Moment | undefined {
  const lead = /^\s*(?:(?:a decorrere|a partire|con decorrenza|con effetto|a far data|a far tempo|e|solo|soltanto),? )*/i.exec(s0)![0], s = s0.slice(lead.length);
  const clip = (n = 0) => (lead + s.slice(0, n || (/[;.]|, (?!n\.|comma|convertito|con mod)/.exec(s)?.index ?? 220))).trim().slice(0, 260);
  const done = (date: string, n: number, more: Partial<Moment> = {}): Moment => ({ date, words: clip(n), doubts: [], ...more });
  const wait = (): Moment => ({ pending: clip(), words: clip(), doubts: [] });
  const after = (rest: string, off: number, f: (d: string) => string, more: Partial<Moment> = {}): Moment => {
    const e = event(rest, b);
    return e?.date ? done(f(e.date), off + e.end, more) : wait();
  };
  let m = new RegExp(`^(?:dal|dall'|il|l'|al|d?alla data del(?:l')?|(?:dal|il) giorno|entro il) ?${D}`, 'i').exec(s);
  if (m) return done(readDate(m[0])!, m[0].length);
  m = new RegExp(`^dal(?: mese di|la mensilita' di)? (${MONTHS.join('|')}) (\\d{4})`, 'i').exec(s);
  if (m) return done(`${m[2]}-${pad(MONTHS.indexOf(m[1]!.toLowerCase()) + 1)}-01`, m[0].length);
  m = /^dal (\d{4})(?![\/\d])/i.exec(s);
  if (m) return done(`${m[1]}-01-01`, m[0].length);
  m = /^(?:dal|dall'|per il|per i|nel|ai|al) ?(?:primo )?(?:period[oi]|ann[oi]|esercizi[oo]?) (?:d'imposta |di imposta |finanziario |d'esercizio )?/i.exec(s);
  if (m) {
    const rest = s.slice(m[0].length), tax = /imposta/i.test(m[0]);
    const y = /^(?:dal )?(\d{4})(?!\/)/.exec(rest);
    if (y) return done(`${y[1]}-01-01`, m[0].length + y[0].length, { tax: tax || undefined });
    const c = /^(successivo a (?:quello|quella)(?: in corso)?|in corso|precedente a quello in corso|che (?:ha|hanno) inizio)[^;.]{0,40}? (?:al|alla data del|dal) ?(\d{1,2}[°º]? \w+ \d{4})/i.exec(rest);
    const on = c && readDate(c[2]!);
    if (c && on) return done(/^succ/i.test(c[1]!) ? `${+on.slice(0, 4) + 1}-01-01` : /^prec/i.test(c[1]!) ? `${+on.slice(0, 4) - 1}-01-01` : `${on.slice(0, 4)}-01-01`, m[0].length + c[0].length, { tax: true });
    const v = /^(successivo a quello(?: in corso)?|in corso|precedente a quello in corso)/i.exec(rest);
    if (v) return after(rest.slice(v[0].length), m[0].length + v[0].length, d => `${+d.slice(0, 4) + (/^succ/i.test(v[0]) ? 1 : /^prec/i.test(v[0]) ? -1 : 0)}-01-01`, { tax: true });
    return { ...wait(), tax: tax || undefined };
  }
  m = /^(?:(decors[oi]|trascors[oi]) |dopo )?(?:il termine di )?(\d+|[a-z]+) (giorni?|mes[ei]|ann[oi])(?: successivi)? (dopo|dalla|dal|dall'|alla) ?/i.exec(s);
  if (m && card(m[2]!) !== undefined) {
    const n = card(m[2]!)!, gone = !!m[1];
    // "sei mesi dopo la pubblicazione": the day of publication does not count, that of entry into force does.
    // Normattiva reads "decorsi quindici giorni" like "il quindicesimo giorno successivo" (2 acts of 2 seen to 2023).
    const fromPublication = /^[^,;.]{0,40}pubblicazione/i.test(s.slice(m[0].length));
    return after(s.slice(m[0].length), m[0].length, d => {
      const x = /^g/i.test(m![3]!) ? addDays(d, n) : addMonths(d, /^m/i.test(m![3]!) ? n : 12 * n);
      return fromPublication && !/^g/i.test(m![3]!) ? addDays(x, 1) : x;
    }, gone ? { doubts: ['termine «decorsi»: il primo giorno utile puo\' variare di uno'] } : {});
  }
  m = /^(?:dal|il|al) (?:([a-z]+|\d+[°º]) )?giorno (?:successivo|dopo|seguente|(?=(?:dalla|da|dall') ?(?:sua |data |pubblicazione|entrata)))/i.exec(s);
  if (m) {
    const n = m[1] ? ordinal(m[1]) : 1;
    return n === undefined ? wait() : after(s.slice(m[0].length), m[0].length, d => addDays(d, n));
  }
  m = /^(?:dal|il) (?:giorno stesso|medesimo giorno|giorno)/i.exec(s);
  if (m) return after(s.slice(m[0].length), m[0].length, d => d);
  m = /^(?:dal|il) (primo|1[°º]) giorno del (?:([a-z]+) )?mese (?:successivo|seguente)/i.exec(s);
  if (m) {
    const n = m[2] ? ordinal(m[2]) : 1;
    return n === undefined ? wait() : after(s.slice(m[0].length), m[0].length, d => monthStart(d, n));
  }
  m = /^(?:d?alla (?:medesima |stessa )?data (?:di|della)|dall'|dalla|alla|all') ?(?=\S)/i.exec(s);
  if (m) {
    const e = event(s.slice(m[0].length), b);
    if (e?.date) return done(e.date, m[0].length + e.end);
  }
  if (lead.trim() && /^(?:dal|dall'|dalla|dai|dalle) ?\S/i.test(s) || /^(?:decors[oi]|trascors[oi]|subordinat|contestualmente|d?alla data (?:di|della|in cui|fissata|stabilita|individuata|prevista))\b/i.test(s)) return wait();
  return undefined;
}

export type Kind = 'vigore' | 'efficacia' | 'applicazione';
/** One sentence of the act that says from when something holds. */
export interface Statement {
  kind: Kind;
  /** Units of the act itself, or of the amended act when `target` is set. */
  scopes: Scope[] | 'whole'; except: Scope[]; target?: string;
  when: Moment;
  article: string; path: string; words: string;
}
export interface Start {
  /** Set when another act fixes the day. */
  refers?: Refers;
  /** Entry into force. */
  date: string; why: string; doubts: string[];
  /** Later date from which the act says its provisions take effect. */
  effect?: string; effectWhy?: string;
}
export interface Timetable { turned?: Turned; start: Start; statements: Statement[]; act: Act; cites: Citations }

const TIME = "(?:a decorrere|a partire|con decorrenza|con effetto|a far data|dal|dall'|dalla|decors[oi]|trascors[oi]|il|l'|al|alla|dopo|contestualmente|\\d+ giorni|[a-z]+ (?:giorni|mesi|anni?) (?:dopo|dalla))";
const VERB = new RegExp("\\b(?:(entra(?:no)?|entrera(?:nno|')) in vigore|((?:ha|hanno|avra'|avranno|prend[eo](?:no)?|produc[eo](?:no)?|acquista(?:no)?|acquisisc[eo](?:no)?|esplica(?:no)?) (?:effett[oi]|efficacia)|(?:e'|sono|divent[ai](?:no)?|diveng[ao](?:no)?|diviene) efficac[ei]|decorr[eo](?:no)?)|(si applica(?:no)?|trova(?:no)? applicazione))"
  + `((?:, [^,;.]{0,90},|,? (?:solo|soltanto|esclusivamente|comunque|altresi'|anche))*),? (?=${TIME})`, 'gi');
const EXCEPT = /\b(?:ad eccezione|con eccezione|con l'eccezione|fatt[aeio] (?:salv|eccezion)|salv[oaie]\b|eccetto|tranne|ad esclusione|con esclusione|escluse?)/i;
/** Grammatical subject of a sentence about the act. A bare ", comma 5" only continues a reference. */
const HEAD = /(?:^|[,;:.)] |^\d[\w-]*\. )(?:(?:(?:l[ae]|il|gli|i|l'|tal[ei]|quest[ae]|quell[ae]|tutte le) ?)?(?:(?:altre|present[ei]|medesim[aei]|predett[aei]|suddett[aei]|stess[aei]|citat[aei]) )?(?:disposizion[ei]|norm[ae]|modific[a-z]*|abrogazion[ei]|previsioni|sostituzion[ei]|soppression[ei]|introduzione|disciplina)\b|(?:l[ae] |il |gli |i |l')(?:(?:altre|present[ei]|medesim[aei]|predett[aei]|suddett[aei]|stess[aei]|citat[aei]) )?(?:articol[oi]|comm[ai]|letter[ae]|numer[oi]) )/gi;
const WHOLE = /(?:^|[,;:.)] |^\d[\w-]*\. )(?:(?:tutte )?le (?:altre )?(?:disposizioni|norme|modifiche|modificazioni|previsioni) (?:(?:contenute |recate |previste |introdotte |dettate )?(?:del|della|di cui al|di cui alla|dal|dalla|nel|nella) ?)|il |la )(?:(?:presente|medesim[oa]) (?:decreto|legge|codice|testo unico|regolamento|provvedimento)|(?:nuovo )?(?:codice|testo unico)(?=,|\s*$| e | di procedura))/i;
const SELF_ARTICLE = /\bpresente articolo\b/i;
const SELF_COMMA = /\b(?:present[ei] (?:comma|disposizion[ei]|periodo|lettera)|period[oi] precedent[ei]|precedent[ei] period[oi]|tal[ei] (?:modific[a-z]*|disposizion[ei])|(?:prim|second|terz|quart|quint|sest)o periodo)\b/i;
const CHAPTER = /\b(?:cap[oi]|titol[oi]|sezion[ei]|libr[oi]|part[ei]) [IVXL\d]+\b|\bpresente (?:capo|titolo|sezione)\b/i;

const AMENDS = /(?:modific\w+|sostituit[aeio]|inserit[aeio]|aggiunt[aeio])[^.]{0,80}:\s*$/i;
const Q = new RegExp(QRE, 'g');
const flatText = (s: string) => s.replace(Q, '«»').replace(/\s+/g, ' ').replace(/\b[eE]\u0300|è/g, "e'");
interface Place { node: Node; path: string; up: string[] }
/** The article as the reader sees it: quoted law hidden, each unit with its path. */
const seen = new WeakMap<Article, Place[]>();
function placesOf(a: Article): Place[] {
  const got = seen.get(a);
  if (got) return got;
  const out: Place[] = [];
  const walk = (n: Node, path: string, up: string[]) => {
    const here = `${path}${n.label ? ` ${n.label}` : ''}`.trim(), text = flatText(n.text);
    if (n.kind !== 'rubric') out.push({ node: n, path: here, up });
    for (const k of n.kids) walk(k, here, [...up, text]);
    if (n.tail) out.push({ node: { ...n, text: n.tail, kids: [] }, path: here, up: [] });
  };
  // An article may quote with two kinds of marks: hide the second kind too.
  const raw = a.raw.join('\n'), m = mask(raw), text = (m.bad.size ? raw : m.text).replace(/“[^“”]*”/g, '«»').replace(/(?<=^|[\s(:'])"(?=[^\s;.,:)])[^"]*"(?=[\s;.,:)]|$)/gm, '«»');
  // A page may break a line inside a reference: "lettere da" / "a) a l) e ...".
  const lines = text.replace(/\b(letter[ae](?: da)?|lettere [^\n]{0,60}(?: e| da| a|,))\n(?=[a-z]{1,3}\))/g, '$1 ');
  for (const n of buildTree(lines.split('\n'))) walk(n, '', []);
  seen.set(a, out);
  return out;
}

const fromPath = (path: string): Scope => {
  const s: Scope = {};
  for (const l of path.split(' ')) {
    const x = l && labelOf(`${l} `);
    if (x && x.kind !== 'sub') s[x.kind] = { from: x.num, to: x.num };
  }
  return s;
};

const SAME = /\b(?:da|a)l(?:la)? (?:medesim[ao]|stess[ao]|predett[ao]|suddett[ao]|citat[ao]|tale) (?:data|termine)\b/i;
const THAT = /\b(?:da|a)l(?:la)? (?:data|termine) (?=(?:di cui|previst[ao]|indicat[ao]|stabilit[ao]|fissat[ao]) )/i;
/** "dalla medesima data", "dalla data di cui al comma 1": the date stands elsewhere in the act. */
function lookUp(w: Moment, act: Act, art: Article, path: string, before: string, cites: Citations): Moment {
  if (!w.pending) return w;
  const every = (t: string) => [...t.matchAll(new RegExp(D, 'gi'))].filter(m => !/(?:legge|decreto|legislativo|Repubblica|ministri),? $/i.test(t.slice(Math.max(0, m.index - 30), m.index)) && !/^,? n\./.test(t.slice(m.index + m[0].length))).map(m => readDate(m[0])!);
  if (SAME.test(w.pending)) {
    const ps = placesOf(art), i = ps.findIndex(p => p.path === path);
    const text = [...ps.slice(0, Math.max(0, i)).map(p => flatText(p.node.text)), before], near = text.reverse().find(t => every(t).length);
    if (!near) return w;
    const found = every(near);
    return { date: found.at(-1)!, words: w.pending, doubts: near === before || new Set(found).size === 1 ? [] : ['data ripresa da una frase precedente'] };
  }
  if (THAT.test(w.pending)) {
    const r = readRefs(w.pending, cites)[0], sc = r && r.foreign === undefined ? r.scopes[0] : undefined;
    const home = sc && (sc.article ? act.articles.find(a => !a.annex && a.id === sc.article!.from) : art);
    const found = home ? new Set(placesOf(home).filter(p => !sc!.comma || depth({ comma: sc!.comma }, { comma: fromPath(p.path).comma?.from })).flatMap(p => every(flatText(p.node.text)))) : new Set<string>();
    if (found.size === 1) return { date: [...found][0]!, words: w.pending, doubts: [] };
  }
  return w;
}

/** Every statement of time in one sentence. */
function readSentence(s: string, art: Article, p: Place, b: Base, cites: Citations, act: Act): Statement[] {
  const out: Statement[] = [];
  let from = 0, last: Statement | undefined;
  const self: Scope = { article: { from: art.id, to: art.id } }, here = { ...self, ...fromPath(p.path) };
  const own = (t: string): { scopes: Scope[]; target?: string } => {
    const refs = readRefs(t, cites), mine = refs.filter(r => r.foreign === undefined);
    if (mine.length) return { scopes: mine.flatMap(r => r.scopes.map(x => x.article ? x : x.comma ? { ...self, ...x } : { ...here, ...x })) };
    const f = refs.find(r => r.foreign);
    return f ? { scopes: f.scopes, target: f.foreign } : { scopes: [] };
  };
  VERB.lastIndex = 0;
  for (const m of s.matchAll(VERB)) {
    const end = m.index + m[0].length, read = readWhen(s.slice(end), b), when = read && lookUp(read, act, art, p.path, s.slice(0, m.index), cites);
    let subject = s.slice(from, m.index);
    subject = subject.slice(subject.lastIndexOf(';') + 1);
    from = end;
    if (!when) continue;
    from = end + when.words.length;
    const kind: Kind = m[1] ? 'vigore' : m[2] ? 'efficacia' : 'applicazione';
    const st: Statement = { kind, scopes: [], except: [], when, article: art.id, path: p.path, words: '' };
    const ex = EXCEPT.exec(subject), cut = ex ? ex.index : subject.length;
    const tail = subject.slice(cut), main = subject.slice(0, cut);
    // "salvo l'articolo 4, che entra in vigore il ...": the exception has its own date.
    if (ex && last && /\bche\s*$/.test(subject)) {
      const o = own(tail);
      last.except.push(...o.scopes); st.scopes = o.scopes; st.target = o.target;
    } else {
      // Heads inside the exception do not count, a comment before the subject does not either.
      const lead = main.trim() ? main : tail.replace(/^[^,]*,/, '');
      const starts = [...lead.matchAll(HEAD)], head = starts.find(h => !/\b(?:da|per|ai sensi|di|del|dell)\s*$/i.test(lead.slice(0, h.index)));
      const o = head ? own(lead.slice(head.index)) : { scopes: [] };
      if (o.scopes.length) { st.scopes = o.scopes; st.target = o.target; }
      else if (head && SELF_ARTICLE.test(lead.slice(head.index))) st.scopes = [self];
      else if (head && (SELF_COMMA.test(lead) || SELF_ARTICLE.test(lead))) st.scopes = [SELF_ARTICLE.test(lead) ? self : here];
      else if (head && /commi precedenti/i.test(lead) && here.comma) st.scopes = [{ ...self, comma: { from: '0', to: here.comma.from } }];
      else if (head && CHAPTER.test(lead.slice(head.index))) st.scopes = [];
      // "Le disposizioni del presente decreto riguardanti ambiti di competenza delle regioni": only a part, left unnamed.
      else if (WHOLE.test(lead) && /\b(?:riguardanti|concernenti|relative a|che riguardano|inerenti)\b/i.test(lead.slice(WHOLE.exec(lead)!.index))) continue;
      else if (WHOLE.test(lead)) st.scopes = 'whole';
      else if (last && /^,?\s*(?:e|ed)?\s*(?:le stesse )?$/i.test(lead)) { st.scopes = last.scopes; st.target = last.target; }
      else if (!(head && CHAPTER.test(lead))) continue;
      if (ex) st.except = own(tail).scopes;
    }
    // What follows may list exceptions without a date of their own.
    const rest = s.slice(from), e2 = EXCEPT.exec(rest);
    if (e2 && !VERB.test(rest.slice(e2.index))) st.except.push(...own(rest.slice(e2.index)).scopes);
    VERB.lastIndex = 0;
    st.words = `art. ${art.id}${p.path ? `, ${p.path}` : ''}: ${s.trim().slice(0, 400)}`;
    out.push(last = st);
  }
  // "A decorrere dal 1 luglio 2024 si applicano le disposizioni dei commi 2 e 3."
  if (!out.length) {
    const m = /^(?:\d[\w-]*\. )?((?:a decorrere|con effetto|dal|dall'|decors[oi]|trascors[oi]).{4,200}?),? (?:(entrano? in vigore)|(acquistano? efficacia|hanno effetto|ha effetto)|(si applicano?)) (?=l[ae] |il |gli |l')/i.exec(s);
    const when = m && readWhen(m[1]!, b), o = m && own(s.slice(m[0].length));
    if (m && when && o?.scopes.length && !o.target) out.push({ kind: m[2] ? 'vigore' : m[3] ? 'efficacia' : 'applicazione', ...o, except: [], when, article: art.id, path: p.path, words: `art. ${art.id}${p.path ? `, ${p.path}` : ''}: ${s.trim().slice(0, 400)}` });
  }
  return out;
}

/** The place another act fixes this one's entry into force: "alla data prevista dall'articolo 9, comma 1, del decreto ...". */
export interface Refers { urn: string; article: string; comma?: string }
/** The day another act gives at a place, by its own words. */
export function dayAt(other: Act, r: Refers): Start | undefined {
  const days = timetable(other).statements.filter(s => s.kind === 'vigore' && s.scopes === 'whole' && s.article === r.article && (!r.comma || s.path.split(' ')[0] === `${r.comma}.`) && s.when.date);
  const s = days[0];
  return s && days.every(d => d.when.date === s.when.date) ? { date: s.when.date!, why: `${r.urn.split(':').slice(-2).join(' ')}, ${s.words}`, doubts: [...s.when.doubts] } : undefined;
}
/** `given` is the entry into force found in the act this one refers to. */
export function timetable(act: Act, given?: Start, turned?: Turned): Timetable {
  const cites = new Citations(), body = act.articles.filter(a => !a.annex), sentences: [string, Article, Place][] = [];
  for (const a of body) {
    const raw = a.raw.join(' '); cites.learn(raw);
    if (!/vigore|effett|efficac|applica|decorr/i.test(raw)) continue;
    for (const p of placesOf(a)) {
      const t = flatText(p.node.text);
      for (const [f, e] of periods(t)) {
        const s = t.slice(f, e);
        // Sentences of new law put into another act speak of that act, not of this one.
        if (p.up.some(u => AMENDS.test(u)) || (s.match(/"/g)?.length ?? 0) % 2) continue;
        if (/vigore|effett|efficac|applica|decorr/i.test(s)) sentences.push([s, a, p]);
      }
    }
  }
  const read = (b: Base) => sentences.flatMap(([s, a, p]) => readSentence(s, a, p, b, cites, act));
  const first = read({ published: act.published, turned }).filter(s => s.kind === 'vigore' && s.scopes === 'whole');
  const said = first[first.length - 1];
  const start: Start = said?.when.date ? { date: said.when.date, why: said.words, doubts: [...said.when.doubts] }
    : said ? { date: addDays(act.published, 15), why: said.words, doubts: [`entrata in vigore da stabilire: «${said.when.words}»`] }
    // The amendments of a conversion law run from the day after its publication (law 400 of 1988, art. 15).
    : (!act.type || act.type === 'legge') && body.some(a => /(?:\be'|è|\bsono) convertit[oi] in legge\b/i.test(a.raw.join(' ').replace(/«[^»]*»|"[^"]*"/g, ''))) ? { date: addDays(act.published, 1), why: 'giorno successivo alla pubblicazione della legge di conversione (art. 15, legge n. 400 del 1988)', doubts: [] }
    : { date: addDays(act.published, 15), why: 'quindicesimo giorno dopo la pubblicazione (art. 73 Cost.)', doubts: [] };
  if (said && !said.when.date) {
    const r = /^[^:]*:.*?\b(?:alla|dalla|nella) (?:medesima |stessa )?data (?:prevista|stabilita|indicata|fissata|di entrata in vigore di cui|di cui) (.+)/i.exec(said.words), f = r && readRefs(r[1]!, cites)[0], at = f?.scopes[0];
    if (f?.foreign && at?.article && at.article.from === at.article.to) start.refers = { urn: f.foreign, article: at.article.from, comma: at.comma?.from };
    if (given && start.refers) { start.date = given.date < act.published ? act.published : given.date; start.why = `${said.words} (${given.why})`; start.doubts = [...given.doubts]; }
  }
  if (new Set(first.map(s => s.when.date)).size > 1) start.doubts.push('l\'atto indica piu\' date di entrata in vigore');
  const statements = read({ published: act.published, inForce: start.date, turned });
  const eff = statements.find(s => s.scopes === 'whole' && s.kind !== 'vigore' && !s.when.tax && s.when.date && s.when.date > start.date);
  if (eff) { start.effect = eff.when.date; start.effectWhy = eff.words; }
  return { start, statements, act, cites, ...(turned ? { turned } : {}) };
}
/** First day on which a decree-law that was not converted no longer counts: sixty days after publication (art. 77 Cost.). */
export const lapseDay = (published: string) => addDays(published, 61);
/** When an act takes effect: what it says, else fifteen days after publication. */
export const entryIntoForce = (act: Act): Start => timetable(act).start;

const DEEP = ['article', 'comma', 'letter', 'number'] as const;
/** How precisely a scope names the place of an edit: 0 when it does not. */
function depth(s: Scope, at: Partial<Record<typeof DEEP[number], string>>): number {
  let d = 0;
  for (const [i, k] of DEEP.entries()) {
    const r = s[k];
    if (!r) continue;
    const v = at[k];
    // An edit of a whole article is not an edit of one of its commas, and the reverse holds.
    if (v === undefined || !within(v, r)) return 0;
    d = i + 1;
  }
  return d;
}
const inside = (ss: Scope[], at: Parameters<typeof depth>[1]) => Math.max(0, ...ss.map(s => depth(s, at)));
/** Units of the amended act that an edit touches. */
function touched(e: Edit): Parameters<typeof depth>[1][] {
  const base: Parameters<typeof depth>[1] = { article: e.article };
  for (const s of e.path) if (s.kind === 'comma' || s.kind === 'letter' || s.kind === 'number') base[s.kind] = s.num;
  const op = e.op;
  if (op && 'units' in op) return op.units.map(u => u.kind === 'comma' || u.kind === 'letter' || u.kind === 'number' ? { ...base, [u.kind]: u.num } : base);
  if (op?.t === 'insertUnit') {
    const ls = op.text.split('\n').map(l => labelOf(l.trim())).filter(l => l?.kind === op.kind);
    if (ls.length) return ls.map(l => ({ ...base, [l!.kind]: l!.num }));
  }
  return [base];
}

export interface EditDate {
  /** Day the official text shows the edit. */
  date: string;
  /** Day it applies, when later than the text. */
  applies?: string;
  /** Event the edit waits for, quoted. */
  pending?: string;
  /** Statement or words the date rests on. */
  why: string; kind: Kind | 'istruzione' | 'atto'; doubts: string[];
}
const ADVERB = /(?:^|[,;:.)] |\b(?:abrogat|soppress|sostituit|inserit|aggiunt)[aeio],? )((?:a decorrere|a partire|con decorrenza|con effetto|a far data|decors[oi]|trascors[oi]) .+)/i;
/** A date written in the instruction, or in the line that opens its list. */
function ownDate(t: Timetable, e: Edit, b: Base): Moment | undefined {
  const art = t.act.articles.find(a => !a.annex && a.id === e.from.article);
  if (!art) return undefined;
  const p = placesOf(art).filter(x => x.path === e.from.path);
  const hide = (s: string) => flatText(s.replace(/«[\s\S]*?»(?!\s*»)/g, '«»')), clause = hide(e.clause);
  const lead = clause.slice((periods(clause).at(-1) ?? [0])[0]);
  const texts = [lead];
  for (const x of p) {
    const own = flatText(x.node.text), i = own.indexOf(clause);
    // What follows the verb: "e' abrogato a decorrere dal 1 gennaio 2024".
    if (i >= 0) { const after = /^,? (?:a decorrere|a partire|con decorrenza|con effetto|decors[oi]) [^;.]*/i.exec(own.slice(i + clause.length)); if (after) texts.push(after[0].replace(/^,/, '')); }
    for (const u of [...x.up].reverse()) if (/:\s*$/.test(u)) texts.push(u.slice((periods(u).at(-1) ?? [0])[0]));
  }
  for (const s of texts) {
    const m = ADVERB.exec(s.trim()) ?? /^(?:\d[\w-]*\. )?((?:dal|dalla|dall'|dallo) ?.+)/i.exec(s.trim()), read = m && readWhen(m[1]!, b);
    const w = read && lookUp(read, t.act, art, e.from.path, p[0] ? flatText(p[0].node.text).split(clause)[0]! : '', t.cites);
    // A time before the place of the edit governs it; one inside another law's title or amount does not.
    if (w && (!w.pending || /(?:abrogat|soppress|sostituit|inserit|aggiunt|modificazioni|apportate)/i.test(s))) return w;
  }
  return undefined;
}

/** From when one edit holds, and why. */
export function editDate(t: Timetable, e: Edit): EditDate {
  const b: Base = { published: t.act.published, inForce: t.start.date, effect: t.start.effect, turned: t.turned };
  const own = ownDate(t, e, b), from = { article: e.from.article, ...Object.fromEntries(Object.entries(fromPath(e.from.path)).map(([k, v]) => [k, (v as { from: string }).from])) };
  const there = touched(e);
  let best: { s: Statement; d: number }[] = [];
  for (const s of t.statements) {
    if (inside(s.except, from)) continue;
    const d = s.scopes === 'whole' ? 0.5 : s.target ? (s.target === e.target?.urn ? Math.max(...there.map(x => inside(s.scopes as Scope[], x))) + 0.1 : 0) : inside(s.scopes, from);
    if (d < 0.5 || s.scopes === 'whole' && s.kind === 'vigore') continue;
    if (!best.length || d > best[0]!.d) best = [{ s, d }]; else if (d === best[0]!.d) best.push({ s, d });
  }
  return decide(t.start, own, best.map(x => x.s), e.op);
}
/**
 * Official texts treat a later date in two ways. A change of words is printed
 * from the entry into force of the act, with a note that it applies later. A
 * repeal, and anything said to "enter into force" later, is printed on its own day.
 */
function decide(start: Start, own: Moment | undefined, said: Statement[], op: Edit['op']): EditDate {
  const base: EditDate = { date: start.date, why: start.why, kind: 'atto', doubts: [...start.doubts] };
  const s = said[0], w = own ?? s?.when;
  if (!w) return base;
  const kind = own ? 'istruzione' as const : s!.kind, why = own ? `nell'istruzione: ${own.words}` : s!.words;
  const doubts = [...base.doubts, ...w.doubts];
  if (!own && new Set(said.map(x => x.when.date ?? x.when.pending)).size > 1) doubts.push('piu\' decorrenze per la stessa modifica');
  if (w.pending) return { ...base, why, kind, pending: w.pending, doubts };
  const onItsDay = kind === 'vigore' || !w.tax && w.date! > start.date && (op?.t === 'repealUnit' || op?.t === 'repealAct');
  // Practice on words said to "enter into force" later is split, so a person must look.
  if (kind === 'vigore' && w.date! > start.date && said[0]?.scopes !== 'whole' && !/^repeal/.test(op?.t ?? '')) doubts.push(`il testo ufficiale puo' mostrare la modifica gia' dal ${start.date}`);
  return onItsDay ? { date: w.date!, why, kind, doubts } : { ...base, why, kind, doubts, applies: w.date === start.date ? undefined : w.date };
}

/** "a decorrere dal 1 gennaio 2024" in front of an instruction. */
export function clauseDate(t: string): string | undefined {
  const m = /(?:a decorrere|con effetto|con decorrenza|a partire) (?:dal|dall')\s?([^,;:]{0,40})/i.exec(t);
  return m ? readDate(m[1]!) : undefined;
}
