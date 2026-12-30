import { Citations, type ActRef } from './cite.ts';
import { readEdits, type Edit } from './directives.ts';
import { NUM, type Act, type Article, type Node } from './model.ts';
import { buildTree, normNum } from './structure.ts';

/**
 * A second look at an act, after the reader. On publication day nobody lists what an act
 * orders, so an instruction that the reader does not see is lost without a word. This file
 * accounts for all of the act's text: what no edit covers is searched for signs that it
 * changes existing law, with rules much coarser than the reader's and kept apart from them.
 * It never proposes a change: each finding is a doubt that sends a person to one passage.
 */
export type Signal =
  /** Quoted text beside words of amendment, that no edit used. */
  | 'quote'
  /** A verb of amendment in unread text, next to an act. */
  | 'verb'
  /** Existing provisions repealed, or left without effect. */
  | 'ends'
  /** A term extended, moved or suspended. */
  | 'term'
  /** An amount, a quota or a limit set anew. */
  | 'amount'
  /** "in deroga a" */
  | 'derogation'
  /** "si interpreta nel senso" */
  | 'meaning'
  /** Existing provisions made to apply, or not to apply, to other cases or times. */
  | 'scope'
  /** An annex of this act lists the provisions concerned. */
  | 'list'
  /** The act amended is itself an amending act. */
  | 'carried';
export interface Finding { signal: Signal; from: { article: string; path: string }; text: string; target?: ActRef; article?: string; why: string;
  /** For 'carried': how the older provision touches the third act. */ inner?: Signal | 'edit' | 'start' }
/** An article of an act, as named in a text. */
export interface Ref {
  act: ActRef; article?: string; at: number; end: number;
  /** Where the whole reference starts: "all'|articolo 5". */
  from: number;
}

const WHY: Record<Signal, string> = {
  quote: 'testo tra virgolette non usato da alcuna modifica letta',
  verb: 'possibile modifica non letta',
  ends: 'disposizione vigente abrogata o resa inefficace senza una modifica letta',
  term: 'termine o efficacia di una disposizione vigente prorogati, differiti o sospesi',
  amount: 'importo, quota o limite di una disposizione vigente cambiato',
  derogation: 'deroga a una disposizione vigente',
  meaning: 'interpretazione di una disposizione vigente',
  scope: 'ambito di applicazione di una disposizione vigente cambiato',
  list: 'disposizione elencata in un allegato di questo atto',
  carried: 'l\'atto modificato e\' a sua volta un atto di modifica',
};

const W = (s: string) => new RegExp(`(?<![\\p{L}'])(?:${s})(?![\\p{L}])`, 'iu');
const ORDERS = W(`(?:e'|è|sono|viene|vengono|s'intend\\p{L}+|(?:si|deve|devono) intend\\p{L}+|si legge|leggasi) (?:[^.;:]{0,60}? )?(?:sostituit|sostitut|inserit|aggiunt|soppress|abrogat|eliminat|premess|antepost|modificat|rinumerat|ridenominat|riformulat|apportat)[aeio]|\u2026[^.;:]{0,40} sostituiscono`);
/** What comes right before words to look for, or a new text. */
const NEW_TEXT = /(?:(?<!\p{L})(?:parol[ae]|cifr[ae]|seguent[ei](?: \p{L}+)?|(?:sostituit|inserit|aggiunt|premess|soppress)[aeio](?:, in fine)?),?|allegat[oi][^;.]{0,60}) ?:? ?$/iu;
const DESCRIBES = W(`(?:come|gia'|da ultimo|cosi' come) (?:\\p{L}+ )?(?:sostituit|modificat|inserit|introdott|aggiunt|abrogat)[aeio]`);
/** Words up to the next finite verb: what stands on the two sides of it belongs together. */
const SPAN = (n: number) => `(?:(?!(?<![\\p{L}'])(?:e'|è|sono|ha|hanno|si|puo'|possono|deve|devono|viene|vengono)(?![\\p{L}]))[^;]){0,${n}}?`;
const IS = `(?:e'|è|sono|viene|vengono|resta|restano) (?:\\p{L}+(?:mente)? |altresi',? |cosi' ){0,3}`;
/** A new subject, such as "le disposizioni del presente decreto", takes the verb away from the reference. */
const OWN = `(?![^;]{0,400}?(?<![\\p{L}])(?:present[ei] (?:decreto|legge|articolo|comma)|(?:disposizion|norm|misur)\\p{L}+ di cui (?:al|ai) comm)[^;]{0,200}?(?:VERB))`;
const after = (verb: string, n = 700) => new RegExp(`^${OWN.replace('VERB', verb)}${SPAN(n)}(?<![\\p{L}'])(?:${verb})(?![\\p{L}])`, 'iu');
const before = (verb: string, n = 160) => new RegExp(`(?<![\\p{L}'])(?:${verb})(?![\\p{L}])${SPAN(n)}$`, 'iu');
const MOVED = `(?:prorogat|differit|rinviat|sospes|posticipat|anticipat|spostat|riapert|prolungat|rifissat|rimess)[aeio]`;
const SET = `(?:incrementat|ridott|rideterminat|rifinanziat|elevat|aumentat|diminuit|innalzat|abbassat|raddoppiat|dimezzat|stabilit|fissat|integrat|definanziat|ampliat|abbattut|ridefinit)[aeio]`;
const GONE = `(?:abrogat|soppress|revocat|annullat|disapplicat)[aeio]`;
const LATER = `(?:[^;.]{0,120}(?<![\\p{L}])(?:anche|fino|sino|altresi'|a decorrere|a partire|dal|dall'|(?:per l'|nell')anno|per gli anni|limitatamente|esclusivamente|con le seguenti|nei confronti|ai|agli|alle|alla|al|all'))`;
/** A sign is looked for right after the reference ("l'articolo 5 ... e' prorogato") or right before it ("in deroga all'articolo 5"). */
const SIGNS: { signal: Signal; after?: RegExp; before?: RegExp }[] = [
  { signal: 'meaning', after: new RegExp(`^[^;]*?(?<![\\p{L}'])(?:si interpreta(?:no)?|(?:va|vanno|deve|devono) (?:essere )?interpretat[aeio]|(?:si|deve|devono) (?:\\p{L}+ )?intend(?:e|ono|ersi) (?:\\p{L}+ )?(?:riferit|sostituit|prorogat|modificat|estes|nel senso|applicabil)\\p{L}*)`, 'iu'), before: before('interpretazione autentica') },
  { signal: 'ends', after: after(`${IS}${GONE}|cess(?:a|ano) (?:di (?:avere|produrre|applicarsi)|l'efficacia|gli effetti)|perd(?:e|ono) (?:di )?efficacia|${IS}priv[aeio] di effett[oi]`), before: before(`${IS}${GONE}|cess(?:a|ano) (?:di (?:avere|produrre) \\p{L}+|di applicarsi)`) },
  { signal: 'term', after: after(`${IS}(?:${MOVED}|(?:stabilit|fissat)[aeio] (?:\\p{L}+ )?(?:al|alla|il|entro))|continua(?:no)? ad? \\p{L}+|(?:puo'|possono) proseguire|(?:e'|sono) in vigore|rest(?:a|ano) (?:in vigore|(?:altresi' )?preclus[aeio])|si proroga(?:no)?`), before: before(`${IS}${MOVED}|continua(?:no)? ad? \\p{L}+|la proroga|rest(?:a|ano) (?:in vigore|(?:altresi',? )?preclus[aeio])`, 320) },
  { signal: 'amount', after: after(`${IS}${SET}`), before: before(`${IS}(?:incrementat|ridott|rideterminat|rifinanziat|elevat|aumentat|diminuit|definanziat|ampliat)[aeio]`, 120) },
  { signal: 'derogation', before: before(`in deroga|derogando|non opera(?:no)?|oltre (?:i|il|al|ai) limit[ei]|in luogo d\\p{L}+'?|(?:superament|esclusion)[aeio]`) },
  { signal: 'scope', after: after(`(?:si applica(?:no)?|trova(?:no)? applicazione|ha(?:nno)? effetto|ha(?:nno)? efficacia)${LATER}|non (?:si applica(?:no)?|trova(?:no)? applicazione)|${IS}(?:estes|esclus|esonerat|esentat)[aeio]|(?:puo'|possono) essere applicat[aeio]`), before: new RegExp(`(?<![\\p{L}'])(?:non (?:si applica(?:no)?|trova(?:no)? applicazione)|si applica(?:no)? (?:fino|sino|a decorrere))(?![\\p{L}])(?:(?!(?<!di cui )(?<![\\p{L}])(?:ai|agli|alle|alla) )[^;]){0,200}?$`, 'iu') },
];

const MARKS: Record<string, string> = { '«': '»', '“': '”', '"': '"', '‹': '›' };
/** Quotations found by their marks alone; one never closed ends with its line. */
export function quotations(t: string): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < t.length; i++) {
    const open = t[i]!, close = MARKS[open];
    if (!close) continue;
    let depth = 1, j = i + 1;
    for (; j < t.length; j++) {
      if (t[j] === close && (open !== '"' || /[\s;:.,)»]|$/.test(t[j + 1] ?? '') || !/\s/.test(t[j - 1]!))) { if (!--depth) break; }
      else if (t[j] === open) depth++;
    }
    if (depth) { j = t.indexOf('\n', i); if (j < 0) j = t.length; }
    out.push([i, j]); i = j;
  }
  return out;
}

/** Marks which characters of `t` the edits read, by looking for each clause without its spaces and quotation marks. */
export function covered(t: string, clauses: string[]): Uint8Array {
  const seen = new Uint8Array(t.length), at: number[] = [];
  const skip = /[\s«»“”"‹›]/;
  let bare = '';
  for (let i = 0; i < t.length; i++) if (!skip.test(t[i]!)) { bare += t[i]; at.push(i); }
  for (const c of new Set(clauses)) {
    const k = c.replace(/[\s«»“”"‹›]/g, '');
    if (!k) continue;
    for (let i = bare.indexOf(k); i >= 0; i = bare.indexOf(k, i + k.length)) seen.fill(1, at[i]!, at[i + k.length - 1]! + 1);
  }
  return seen;
}

const TOKEN = new RegExp(`(?<art>(?<![\\p{L}])(?:articol[oi]|artt?\\.))|(?<one>(?<![\\p{L}])(?:comma|lettera|numero|n\\.|lett\\.|punto|capoverso|paragrafo))|(?<many>(?<![\\p{L}])(?:commi|lettere|numeri|nn\\.|punti|paragrafi))|(?<num>(?<![\\p{L}\\d./-])${NUM}(?![\\d/]))`, 'giu');
/** What may stand between two articles of one list, or between an article and its act. */
const UNITS = `(?:[\\s,()]|(?:comm[ai]|letter[ae]|numer[oi]|punt[oi]|period[oi]|alinea|capovers[oi]|lett\\.|nn?\\.|artt?\\.|articol[oi]|rubrica|e|ed|nonche'|o|ovvero|da|a|al|ultimo|prim[oa]|second[oa]|terz[oa]|quart[oa]|quint[oa]|sest[oa]|settim[oa]|ottav[oa]|non[oa]|decim[oa]|ad esclusione|esclus[oi]|del(?:la|le|lo|l')?|dei|degli|agli|all'|gli|l'|dall'|dagli|dell'|quell[oi]|di cui|(?:alla|alle|la|le|dalla|dalle|della|delle) (?:previsione|previsioni|disposizione|disposizioni|norma|norme)|medesim[oi]|stess[oi]|citat[oi])(?![\\p{L}])|[a-z]{1,2}(?:-\\w+)?(?:\\.\\d+)?\\)|(?<!\\d)${NUM}(?!\\d))`;
const LINK = new RegExp(`^${UNITS}*$`, 'iu');
const TO_ACT = new RegExp(`^${UNITS}*?,? ?(?:del(?:la|lo|l')?|di cui (?:al|alla|all')|al|alla|allegat[oa])(?![\\p{L}])[^;:\\n]{0,260}$`, 'iu');

const SAME_ACT = /(?:medesim|stess|predett|suddett|citat|richiamat)[oa] (decreto legislativo|decreto[- ]legge|decreto del Presidente della Repubblica|regio decreto|decreto|legge|codice|testo unico)(?! (?:\d|n\.|(?:del|di|della) ))/gi;
const TYPE_OF: Record<string, string> = { 'decreto legislativo': 'decreto.legislativo:', 'decreto legge': 'decreto.legge:', 'decreto del presidente della repubblica': 'presidente.della.repubblica:', 'regio decreto': 'regio.decreto', decreto: 'decreto', legge: ':legge:' };
const SAME_ARTICLE = new RegExp(`(?:medesim|stess|predett|suddett|citat|richiamat)[oa] articolo (${NUM})(?!,? (?:[^;.]{0,40} )?(?:del|della|dello|dell')(?: \\p{L}+){0,3} ?(?:decreto|legge|codice|testo))`, 'giu');
/** Every act named in `t` with the articles of it that are named. */
export function refs(t: string, cites: Citations): Ref[] {
  const out: Ref[] = [];
  let from = 0;
  const acts = cites.all(t);
  // "del medesimo decreto-legge", named earlier in this very text: it goes before what older text named.
  const known = (type: string, at: number) => [...acts].reverse().find(a => a.end <= at && !a.back && a.urn.includes(type));
  for (const m of t.matchAll(SAME_ACT)) {
    const hit = known(TYPE_OF[m[1]!.toLowerCase().replace(/[- ]+/g, ' ')] ?? ':', m.index), had = acts.findIndex(a => a.at < m.index + m[0].length && a.end > m.index);
    if (hit) acts.splice(had < 0 ? acts.length : had, had < 0 ? 0 : 1, { urn: hit.urn, annex: hit.annex, at: m.index, end: m.index + m[0].length, back: true });
  }
  acts.sort((a, b) => a.at - b.at);
  for (const a of acts) {
    const act = { urn: a.urn, annex: a.annex }, own: Ref[] = [];
    const s = t.slice(from, a.at);
    let state: 'art' | 'one' | 'many' | '' = '', plural = false, over = false, group: { id: string; at: number }[] = [], last = 0;
    const groups: { ids: { id: string; at: number }[]; end: number; start: number }[] = [];
    for (const m of s.matchAll(TOKEN)) {
      const g = m.groups!;
      if (g.art) { state = 'art'; plural = /i|tt/i.test(g.art.slice(-3)); group = []; groups.push({ ids: group, end: m.index + m[0].length, start: m.index }); }
      else if (g.one) state = 'one';
      else if (g.many) state = 'many';
      else if (g.num) {
        if (state === 'art' && groups.length && LINK.test(s.slice(last, m.index))) { group.push({ id: normNum(g.num), at: from + m.index }); groups[groups.length - 1]!.end = m.index + m[0].length; if (!plural) state = ''; }
        // "agli articoli 1, 2, ad esclusione del comma 4, 3 e 5": after one comma the articles go on.
        else if (state === 'one') state = plural ? 'art' : '';
        // "agli articoli 23, commi 1, 3 e 7, e 24": a list closed by "e" is over, and a second "e" goes back to the articles.
        else if (state === 'many' && plural && over && /^, (?:e|ed) $/.test(s.slice(last, m.index)) && groups.length) { group.push({ id: normNum(g.num), at: from + m.index }); groups[groups.length - 1]!.end = m.index + m[0].length; state = 'art'; }
        over = state === 'many' && / (?:e|ed) $/.test(s.slice(last, m.index));
      } else over = false;
      last = m.index + m[0].length;
    }
    // From the act backwards, as long as one list of articles leads to the next.
    let to = s.length;
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i]!, gap = s.slice(g.end, to);
      if (!(to === s.length ? TO_ACT : LINK).test(gap)) break;
      for (const x of g.ids) own.push({ act, article: x.id, at: x.at, end: a.end, from: from + g.start });
      to = g.start;
    }
    // "al decreto-legge ..., all'articolo 5, comma 2"
    if (!own.length) {
      const m = new RegExp(`^(?:, convertit[oa][^;:]{0,90}\\d{4}, n\\. ?\\d+)?,? (?:all'|l'|dall'|dell'|nell'|gli |agli )?articol[oi] (${NUM})`, 'i').exec(t.slice(a.end));
      if (m) own.push({ act, article: normNum(m[1]!), at: a.at, from: a.at, end: a.end + m[0].length });
    }
    // "convertito dalla legge ...": the conversion law is not what is changed.
    if (/convertit[oa](?:,? con modificazioni,?)?,? (?:in legge )?dalla $/i.test(s)) { from = a.end; continue; }
    out.push(...(own.length ? own.reverse() : [{ act, at: a.at, from: a.at, end: a.end }]));
    from = a.end;
  }
  // "di cui al medesimo articolo 2", with no act: the one this text named with that article.
  for (const m of t.matchAll(SAME_ARTICLE)) {
    if (out.some(r => r.from <= m.index + m[0].length && r.end > m.index)) continue;
    const hit = [...out].reverse().find(r => r.end <= m.index && r.article === normNum(m[1]!));
    if (hit) out.push({ act: hit.act, article: hit.article, at: m.index, end: m.index + m[0].length, from: m.index });
  }
  return out;
}

/** The act is only the authority for something else. */
const AUTHORITY = /(?:ai sensi|a norma|in attuazione|in applicazione|in base|secondo|nel rispetto|in conformita'|per le finalita'|di concerto|sentita|fatt[oaie] salv[oaie]|salvo|ferm[oaie] restand[oaie]|(?:con|secondo) le (?:modalita'|procedure))[^,;:.]{0,40}$/i;

const BARE = /(?:(?:termin[ei]|import[oi]|limit[ei]|disposizion[ei]|norm[ae]|disciplin[ae]|efficacia|effetti|vigenza|tabell[ae]|allegat[oi]|dotazion[ei]|fond[oi])[^;,]{0,80}|(?:di cui|previst[aeio]|stabilit[aeio]) (?:al|alla|dal|dalla|all'|dall') ?|(?:(?:e'|è|sono|resta|restano) (?:\p{L}+ ){1,4}|continua(?:no)? ad \p{L}+(?:, in quanto compatibil[ei],)? )(?:il|la|i|le|l'|gli) ?|^\s*(?:\S+[.)] )?(?:il|la|i|le|l'|gli) ?)$/iu;
/** The reference stands in a frame of the sentence ("per i soggetti di cui all'articolo 5, ..."), not in what the sentence is about. */
function aside(left: string): boolean {
  for (const part of left.split(/[,:] /).reverse()) {
    // ", l'articolo 5 ... si applica": the reference itself is the subject.
    if (/^\s*(?:\S+[.)] )?(?:(?:e|ed|nonche') )?(?:l'|gli |il |i |le |la |lo )$/i.test(part)) return false;
    if (/^\s*(?:(?:e|ed|nonche') )?(?:di cui|previst|stabilit|disciplinat|introdott|istituit|autorizzat|primo|second|terz|comma|letter|articol|all'|dall'|dell'|agli |dagli |degli |alla |dalla |del |dal |al (?!fine)|\S{0,14}\s*$)/i.test(part)) continue;
    return /^\s*(?:\S+[.)] )?(?:(?:e|ed|nonche'|anche) )?(?:per|con|al fine|ai fini|nelle more|nel|nella|nei|nelle|negli|in|d'intesa|fino|sino|salv|ferm|fatt|quando|qualora|ove|se|a decorrere|dopo|prima|sentit|entro|mediante|tenendo|tenuto)(?![\p{Ll}])/iu.test(part) || /^\s*(?:fatt|ferm|salv)/i.test(part);
  }
  return false;
}
const LISTED = new RegExp(`(?:disposizion|termin|norm|provvediment)\\p{L}*[^.;:]{0,120}?(?:di cui|elencat\\p{L}+|indicat\\p{L}+|riportat\\p{L}+|contenut\\p{L}+) (?:al|all'|nell'|nella |alla )(?:allegat[oa]|tabella|elenco)(?: (?<label>[A-Z]|\\d+|[IVX]+)(?![\\p{L}\\d]))?[^.;:]{0,200}?${IS}(?:${MOVED}|${GONE})|(?:${IS})(?:${MOVED}|${GONE})[^.;:]{0,60}(?:disposizion|termin|norm|provvediment)\\p{L}*[^.;:]{0,80}?(?:di cui|elencat\\p{L}+|indicat\\p{L}+) (?:al|all'|nell'|nella |alla )(?:allegat[oa]|tabella|elenco)`, 'iu');
const LABEL = new RegExp(`^(?:(${NUM})\\. ?(?=\\D|$)|([a-z]{1,3}(?:-\\w+)?(?:\\.\\d+)?)\\) ?|(\\d+(?:[.-]\\w+)*)\\) ?)`, 'i');

/** Everything in the act that looks like a change of existing law and that no edit covers. */
export function secondLook(act: Act, edits: Edit[]): Finding[] {
  const cites = new Citations(), out: Finding[] = [];
  cites.learn(act.title);
  for (const a of act.articles) if (!a.annex) look(act, a, edits.filter(e => e.from.article === a.id), cites, out);
  // What the reader itself already doubts needs no second doubt.
  return out.filter(f => !edits.some(e => e.doubts.length && e.from.article === f.from.article && e.target?.urn === f.target?.urn && (e.article === f.article || !e.op && e.clause.includes(f.text.slice(-50).trim()))));
}

function look(act: Act, art: Article, edits: Edit[], cites: Citations, out: Finding[]) {
  const t = art.raw.join('\n'), seen = covered(t, edits.filter(e => e.op).map(e => e.clause));
  const quotes = quotations(t), inQuote = new Uint8Array(t.length);
  for (const [a, b] of quotes) inQuote.fill(1, a, b + 1);
  /** The text without what is quoted, at the same positions. */
  const plain = [...Array(t.length).keys()].map(i => inQuote[i] && !/["«»“”‹›\n]/.test(t[i]!) ? '\u2026' : t[i]!).join('');
  const read = (a: number, b: number) => { let n = 0, all = 0; for (let i = a; i < b; i++) if (/\S/.test(t[i]!)) { all++; n += seen[i]!; } return all ? n / all : 1; };
  // Where each line stands, and what the lines above it name.
  const above: { rank: number; label: string; ref?: Ref }[] = [];
  let pos = 0, target: Ref | undefined;
  const rows = plain.split('\n');
  for (const [row, line] of rows.entries()) {
    const start = pos; pos += line.length + 1;
    const m = inQuote[start] ? undefined : LABEL.exec(line);
    if (m) {
      const rank = m[1] ? 1 : m[2] ? 2 : 3;
      while (above.length && above[above.length - 1]!.rank >= rank) above.pop();
      above.push({ rank, label: m[0].trim() });
      target = [...above].reverse().find(x => x.ref)?.ref;
    }
    const path = above.map(x => x.label).join(' ');
    // Sentences and items; an abbreviation cut in two does no harm, since a reference is searched in the whole line.
    const all = refs(line, cites);
    for (const c of line.matchAll(/(?:[^.;]|[.;](?!\s+["«]?[\p{Lu}(]|\s*$)|(?<=(?<![\p{L}])(?:n|nn|art|artt|lett|co|[A-Z]))\.)+[.;]?/gu)) {
      const a = start + c.index, b = a + c[0].length;
      if (read(a, b) > 0.6) continue;
      const mine = all.filter(r => r.at >= c.index && r.at < c.index + c[0].length);
      const free = (r: { at: number; end: number }) => read(start + r.at, start + r.end) < 0.5;
      const add = (signal: Signal, r?: Ref) => {
        if (r && !r.act.urn) return;
        out.push({ signal, from: { article: art.id, path }, text: t.slice(a, b).trim(), target: r?.act, article: r?.article, why: WHY[signal] });
      };
      const s = c[0].replace(DESCRIBES, x => '\u2026'.repeat(x.length));
      // "Al decreto ... sono apportate le seguenti modificazioni:" opens a list, whose items are looked at one by one.
      if (/:\s*$/.test(s) && c.index + c[0].length >= line.trimEnd().length && row + 1 < rows.length) continue;
      if (target && !mine.some(r => r.act.urn) && ORDERS.test(s)) add('verb', target);
      const first = Math.min(...mine.map(r => r.from));
      for (const r of mine) if (free(r)) {
        const left = line.slice(c.index, Math.max(c.index, r.from)), right = line.slice(r.end, c.index + c[0].length);
        const above = AUTHORITY.test(left), off = above || aside(left);
        // "Per le societa' di cui all'articolo 5, le disposizioni ivi previste continuano ad applicarsi", "Il termine per X, ai sensi dell'articolo 5, e' prorogato".
        const there = /^[^;]{0,300}(?:disposizion|norm)\p{L}+ ivi (?:previst|contenut)/iu.test(right), end = /^\s*(?:\S+[.)] )?(?:il|i) termin[ei] /i.test(left);
        /** An act named without an article counts only when the sentence is about its provisions as a whole. */
        const sure = !!r.article || BARE.test(left);
        if (!above && ORDERS.test(s) && r.from === first) add('verb', r);
        for (const x of SIGNS) if (sure && (x.after?.test(right) && (!off || x.signal === 'meaning' || there && !above || end && x.signal === 'term') || !above && x.before?.test(left))) add(x.signal, r);
      }
    }
    // "I termini di cui all'allegato A sono prorogati": what is changed is named in the annex.
    const l = LISTED.exec(line);
    if (l && read(start + l.index, start + l.index + l[0].length) < 0.6) {
      const label = l.groups!.label?.toLowerCase(), of = act.articles.filter(a => a.annex && (!label || new RegExp(`(?<![\\p{L}\\d])${label}(?![\\p{L}\\d])`, 'iu').test(a.annex)));
      const names = new Citations();
      for (const x of of) for (const row of x.raw) {
        for (const r of refs(row, names)) if (r.act.urn && r.article && !edits.some(e => e.op && e.target?.urn === r.act.urn && e.article === r.article)) out.push({ signal: 'list', from: { article: art.id, path }, text: `${line.trim()} | ${row}`, target: r.act, article: r.article, why: WHY.list });
        names.learn(row);
      }
    }
    // The line gives its target to the lines below.
    if (above.length) { const r = all.find(r => r.act.urn); if (r) above[above.length - 1]!.ref = r; else if (target && /articol[oi] /i.test(line)) { const x = new RegExp(`articolo (${NUM})`, 'i').exec(line); if (x) above[above.length - 1]!.ref = { ...target, article: normNum(x[1]!) }; } }
    cites.learn(line);
    for (const [qa, qb] of quotes) if (qa >= start && qa < start + line.length && read(qa + 1, qb) < 0.5) {
      const near = line.slice(Math.max(0, qa - start - 220), qa - start), far = plain.slice(qb + 1, qb + 80).split('\n')[0]!;
      const r = [...all].reverse().find(r => start + r.at < qa) ?? above[above.length - 1]?.ref ?? target;
      if (r?.act.urn && (NEW_TEXT.test(near) || ORDERS.test(far))) out.push({ signal: 'quote', from: { article: art.id, path }, text: t.slice(Math.max(start, qa - 200), qb + 1), target: r?.act, article: r?.article, why: WHY.quote });
    }
  }
}

const UNBALANCED = 'virgolette non bilanciate';
const doubt = (f: Finding, i: number, edits: Edit[]): Edit => {
  // A doubt on an article that is edited too belongs to the day of that edit.
  const same = edits.find(e => e.op && e.article === f.article && e.target?.urn === f.target?.urn);
  return { id: `${f.from.article}:s${i + 1}`, from: f.from, clause: f.text, target: f.target, article: f.article, path: [], ...(same?.effective ? { effective: same.effective } : {}), doubts: [f.why] };
};
/**
 * What an act orders and what it may order besides: the edits, then one doubt for each finding, as an edit without an operation.
 * `text`, if at hand, gives an act as in force the day before, to see where an edit has to be carried on.
 */
export function readAll(act: Act, text?: (urn: string) => Act | undefined): Edit[] {
  const edits = readEdits(act), found = new Map<string, Finding>();
  for (const f of [...secondLook(act, edits), ...(text ? carried(edits, text) : [])]) {
    const k = JSON.stringify([f.from, f.target?.urn, f.article, f.why]);
    if (!found.has(k)) found.set(k, f);
  }
  // A quotation never closed may have swallowed the heading that says where the next edits go.
  const open = new Set<string>(), lost = (e: Edit): Edit => {
    const k = `${e.from.article}|${e.from.path.split(' ')[0]}`, after = open.has(k);
    if (e.doubts.includes(UNBALANCED)) open.add(k);
    return after && e.op && !e.doubts.length ? { ...e, doubts: [`preceduta da ${UNBALANCED}`] } : e;
  };
  return [...edits.map(lost), ...[...found.values()].map((f, i) => doubt(f, i, edits))];
}

/** The labels of a place in an act, from its commas down. */
const steps = (path: string) => path.toLowerCase().split(' ').map(x => x.replace(/^[(]|[.)]+$/g, '')).filter(Boolean);
/**
 * An edit to a provision that itself amends or bends a third act: the change may have to be carried there.
 * `text` gives an act as in force the day before; when it has none, nothing can be told.
 */
export function carried(edits: Edit[], text: (urn: string) => Act | undefined): Finding[] {
  const out: Finding[] = [], arts = new Map<string, { act: Act; whole: Act; commas: Node[] } | undefined>(), done = new Map<string, Inner[]>();
  for (const e of edits) {
    if (!e.target?.urn || !e.article || !e.op) continue;
    const target = e.target, tell = (x: Inner) => {
      if (!out.some(f => f.from.article === e.from.article && f.from.path === e.from.path && f.target?.urn === x.target.urn && f.article === x.article))
        out.push({ signal: 'carried', from: e.from, text: e.clause, target: x.target, article: x.article, why: WHY.carried, inner: x.by });
    };
    const fresh = 'text' in e.op ? e.op.text : '';
    // The day on which the amending act itself starts: all it orders moves with it.
    if (STARTS.test(fresh)) { const act = text(target.urn); if (act) for (const x of whole(act)) if (x.target?.urn && (x.article || x.op?.t === 'repealAct') && x.target.urn !== target.urn) tell({ by: 'start', path: [], text: fresh, target: x.target, article: x.article }); }
    // What is added or rewritten whole may itself give orders about a third act.
    if (e.op.t === 'insertUnit' || e.op.t === 'replaceUnit') {
      const raw = fresh.split('\n').map(x => x.trim()).filter(Boolean);
      for (const x of within({ urn: target.urn, type: '', title: '', published: '', closing: '', articles: [] }, e.article, raw)) if (x.target.urn !== target.urn) tell(x);
    }
    // And then it touches no older instruction.
    if (e.op.t === 'insertUnit' && e.op.kind !== 'period') continue;
    const k = `${target.urn}|${target.annex}|${e.article}`;
    if (!arts.has(k)) {
      const act = text(target.urn), art = act?.articles.find(a => a.id === e.article && (!target.annex || a.annex.toUpperCase().startsWith(target.annex)));
      arts.set(k, act && art ? { act: { ...act, articles: [] }, whole: act, commas: buildTree(art.raw).filter(n => n.kind === 'comma') } : undefined);
    }
    const held = arts.get(k); if (!held) continue;
    const units = e.op.t === 'repealUnit' || e.op.t === 'replaceUnit' ? e.op.units.filter(u => u.kind !== 'article') : [];
    const words = e.op.t === 'replaceWords' ? e.op.old : e.op.t === 'insertWords' ? e.op.anchor : '';
    for (const place of units.length ? units.map(u => [...e.path, u]) : [e.path]) {
      const labels = place.filter(s => /^(?:comma|letter|number|sub)$/.test(s.kind)), first = labels[0]?.kind === 'comma' ? labels[0].num : undefined;
      for (const c of held.commas) {
        if (first !== undefined && !(first.startsWith('#') ? held.commas.at(+first.slice(1) - (+first.slice(1) > 0 ? 1 : 0)) === c : c.num === first || !c.num)) continue;
        const id = `${k}|${held.commas.indexOf(c)}`;
        let inner = done.get(id);
        if (!inner) {
          const raw = lines(c);
          inner = within(held.act, e.article, raw).filter(x => x.target.urn !== target.urn);
          // The day on which the amending act itself starts: all it orders moves with it.
          if (STARTS.test(raw.join(' '))) inner = [...inner, ...whole(held.whole).filter(x => x.target?.urn && (x.article || x.op?.t === 'repealAct') && x.target.urn !== target.urn)
            .map(x => ({ by: 'start' as const, path: [], text: raw.join(' '), target: x.target!, article: x.article }))];
          done.set(id, inner);
        }
        const below = labels.slice(first === undefined ? 0 : 1).map(s => s.num);
        for (const x of inner) {
          if (!below.every((n, i) => n.startsWith('#') || x.path[i + 1] === undefined || x.path[i + 1] === n)) continue;
          if (words && !bare(x.text).includes(bare(words))) continue;
          tell(x);
        }
      }
    }
  }
  return out;
}
type Inner = { by: Signal | 'edit' | 'start'; path: string[]; text: string; target: ActRef; article?: string };
/** What a few lines of an article order about other acts. */
function within(act: Act, id: string, raw: string[]): Inner[] {
  const one: Act = { ...act, articles: [{ annex: '', id, label: '', nodes: buildTree(raw), raw, notes: [] }] }, its = readEdits(one);
  return [...its.map(x => ({ by: 'edit' as const, path: x.from.path, text: x.clause, target: x.target, article: x.article })), ...secondLook(one, its).map(x => ({ by: x.signal, path: x.from.path, text: x.text, target: x.target, article: x.article }))]
    // Amounts and quotas move all the time without touching the act they come from.
    .filter(x => /^(?:edit|term|scope|derogation)$/.test(x.by) && x.article && x.target?.urn).map(x => ({ ...x, path: steps(x.path), target: x.target! }));
}
const STARTS = /(?<![\p{L}])(?:(?:il|del|dal) presente decreto|(?:la|della|dalla) presente legge)(?![^.;]{0,20} di cui)[^.;]{0,120}(?<![\p{L}])(?:entra(?:no)? in vigore|si applica(?:no)?|ha(?:nno)? effetto|acquista(?:no)? efficacia)(?![\p{L}])[^.;]{0,80}(?:\d{4}|giorn|mes[ei]|ann[oi])/iu;
const read = new WeakMap<Act, Edit[]>();
const whole = (act: Act): Edit[] => { let r = read.get(act); if (!r) read.set(act, r = readEdits(act)); return r; };
const bare = (s: string) => s.replace(/[\s«»“”"‹›]/g, '');
const lines = (n: Node): string[] => [`${n.label} ${n.text}`.trim(), ...n.kids.flatMap(lines), ...(n.tail ? [n.tail] : [])];
