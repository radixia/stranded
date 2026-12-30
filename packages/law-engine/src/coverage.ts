import { Citations, type ActRef } from './cite.ts';
import type { Edit } from './directives.ts';
import { NUM, type Act, type Article } from './model.ts';
import { normNum } from './structure.ts';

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
export interface Finding { signal: Signal; from: { article: string; path: string }; text: string; target?: ActRef; article?: string; why: string }
/** An article of an act, as named in a text. */
export interface Ref { act: ActRef; article?: string; at: number; end: number }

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
const AMENDS = W(`(?:sostitu|inser|aggiun|sopprim|abrog|elimin|modific|premett|integr|riformul)(?:ono|iscono|e|isce|ano|ere|ire|are|gono)|(?:sostituit|sostitut|inserit|aggiunt|soppress|abrogat|eliminat|premess|antepost|modificat|rinumerat|ridenominat|riformulat|integrat)[aeio]|modific(?:he|azioni)|sono apportat[ei]`);
const ORDERS = W(`(?:e'|è|sono|viene|vengono|s'intend\\p{L}+|(?:si|deve|devono) intend\\p{L}+|si legge|leggasi) (?:[^.;:]{0,60}? )?(?:sostituit|sostitut|inserit|aggiunt|soppress|abrogat|eliminat|premess|antepost|modificat|rinumerat|ridenominat|riformulat|integrat|apportat)[aeio]|sostituiscono|sostituisce|e' (?:dis)?abrogat\\p{L}*`);
const DESCRIBES = W(`(?:come|gia'|da ultimo|cosi' come) (?:\\p{L}+ )?(?:sostituit|modificat|inserit|introdott|aggiunt|abrogat)[aeio]`);
const SIGNS: [Signal, RegExp][] = [
  ['meaning', W(`si interpreta(?:no)?|(?:va|vanno|deve|devono) (?:essere )?interpretat[aeio]|(?:si|deve|devono|deve essere) (?:\\p{L}+ )?intend(?:e|ono|ersi)|interpretazione autentica`)],
  ['ends', W(`(?:e'|è|sono) (?:\\p{L}+ )?(?:abrogat|soppress|revocat|annullat|disapplicat)[aeio]|cess(?:a|ano) (?:di (?:avere|produrre)|di applicarsi|l'efficacia|gli effetti)|perd(?:e|ono) (?:di )?efficacia|(?:e'|sono) privat?[aeio] di effett[oi]`)],
  ['term', W(`(?:prorogat|differit|rinviat|sospes|posticipat|anticipat|spostat|riapert|prolungat|estes|rifissat)[aeio]|proroga|(?:e'|è|sono) (?:\\p{L}+ )?(?:stabilit|fissat|concess)[aeio] (?:\\p{L}+ )?(?:al|alla|il|entro)|continua(?:no)? a(?:d)? |rest(?:a|ano) (?:ferm[aeio] fino|in vigore|sospes[aeio])`)],
  ['amount', W(`(?:incrementat|ridott|rideterminat|rifinanziat|elevat|aumentat|diminuit|innalzat|abbassat|raddoppiat|stabilit|fissat|integrat|definanziat|abrogat)[aeio]`)],
  ['derogation', W(`in deroga|derogando|anche in deroga|non opera(?:no)?|oltre i(?:l)? limit[ei]`)],
  ['scope', W(`(?:non )?si applica(?:no)?|(?:non )?trova(?:no)? applicazione|applicar(?:si|e)|(?:e'|sono) (?:altresi' )?estes[aeio]|(?:e'|è|sono) (?:esclus|esonerat|esentat|autorizzat)[aeio]`)],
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
const UNITS = `(?:[\\s,()]|(?:comm[ai]|letter[ae]|numer[oi]|punt[oi]|period[oi]|alinea|capovers[oi]|lett\\.|nn?\\.|artt?\\.|articol[oi]|rubrica|e|ed|nonche'|o|ovvero|da|a|al|ultimo|prim[oa]|second[oa]|terz[oa]|quart[oa]|quint[oa]|sest[oa]|settim[oa]|ottav[oa]|non[oa]|decim[oa]|ad esclusione|esclus[oi]|del(?:la|le|lo|l')?|dei|degli|agli|all'|gli|l'|dall'|dagli|dell'|quell[oi]|di cui|medesim[oi]|stess[oi]|citat[oi])(?![\\p{L}])|[a-z]{1,2}(?:-\\w+)?(?:\\.\\d+)?\\)|${NUM})`;
const LINK = new RegExp(`^${UNITS}*$`, 'iu');
const TO_ACT = new RegExp(`^${UNITS}*?,? ?(?:del(?:la|lo|l')?|di cui (?:al|alla|all')|al|alla|allegat[oa])(?![\\p{L}])[^;:\\n]{0,260}$`, 'iu');

/** Every act named in `t` with the articles of it that are named. */
export function refs(t: string, cites: Citations): Ref[] {
  const out: Ref[] = [];
  let from = 0;
  for (const a of cites.all(t)) {
    const act = { urn: a.urn, annex: a.annex }, own: Ref[] = [];
    const s = t.slice(from, a.at);
    let state: 'art' | 'one' | 'many' | '' = '', plural = false, group: { id: string; at: number }[] = [], last = 0;
    const groups: { ids: { id: string; at: number }[]; end: number; start: number }[] = [];
    for (const m of s.matchAll(TOKEN)) {
      const g = m.groups!;
      if (g.art) { state = 'art'; plural = /i|tt/i.test(g.art.slice(-3)); group = []; groups.push({ ids: group, end: m.index + m[0].length, start: m.index }); }
      else if (g.one) state = 'one';
      else if (g.many) state = 'many';
      else if (g.num) {
        if (state === 'art' && groups.length && LINK.test(s.slice(last, m.index))) { group.push({ id: normNum(g.num), at: from + m.index }); groups[groups.length - 1]!.end = m.index + m[0].length; if (!plural) state = ''; }
        else if (state === 'one') state = plural ? 'art' : '';
      }
      last = m.index + m[0].length;
    }
    // From the act backwards, as long as one list of articles leads to the next.
    let to = s.length;
    for (let i = groups.length - 1; i >= 0; i--) {
      const g = groups[i]!, gap = s.slice(g.end, to);
      if (!(to === s.length ? TO_ACT : LINK).test(gap)) break;
      for (const x of g.ids) own.push({ act, article: x.id, at: x.at, end: a.end });
      to = g.start;
    }
    // "al decreto-legge ..., all'articolo 5, comma 2"
    if (!own.length) {
      const m = new RegExp(`^(?:, convertit[oa][^;:]{0,90}\\d{4}, n\\. ?\\d+)?,? (?:all'|l'|dall'|dell'|nell'|gli |agli )?articol[oi] (${NUM})`, 'i').exec(t.slice(a.end));
      if (m) own.push({ act, article: normNum(m[1]!), at: a.at, end: a.end + m[0].length });
    }
    out.push(...(own.length ? own.reverse() : [{ act, at: a.at, end: a.end }]));
    from = a.end;
  }
  return out;
}

const LABEL = new RegExp(`^(?:(${NUM})\\. ?(?=\\D|$)|([a-z]{1,3}(?:-\\w+)?(?:\\.\\d+)?)\\) ?|(\\d+(?:[.-]\\w+)*)\\) ?)`, 'i');

/** Everything in the act that looks like a change of existing law and that no edit covers. */
export function secondLook(act: Act, edits: Edit[]): Finding[] {
  const cites = new Citations(), out: Finding[] = [];
  cites.learn(act.title);
  for (const a of act.articles) if (!a.annex) look(act, a, edits.filter(e => e.from.article === a.id), cites, out);
  return out;
}

function look(act: Act, art: Article, edits: Edit[], cites: Citations, out: Finding[]) {
  const t = art.raw.join('\n'), seen = covered(t, edits.map(e => e.clause));
  const quotes = quotations(t), inQuote = new Uint8Array(t.length);
  for (const [a, b] of quotes) inQuote.fill(1, a, b + 1);
  /** The text without what is quoted, at the same positions. */
  const plain = [...Array(t.length).keys()].map(i => inQuote[i] && !/["«»“”‹›\n]/.test(t[i]!) ? '\u2026' : t[i]!).join('');
  const read = (a: number, b: number) => { let n = 0, all = 0; for (let i = a; i < b; i++) if (/\S/.test(t[i]!)) { all++; n += seen[i]!; } return all ? n / all : 1; };
  // Where each line stands, and what the lines above it name.
  const above: { rank: number; label: string; ref?: Ref }[] = [];
  let pos = 0, target: Ref | undefined;
  for (const line of plain.split('\n')) {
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
      const signs = SIGNS.filter(([, re]) => re.test(s)).map(([k]) => k);
      for (const r of mine) if (free(r)) {
        if (ORDERS.test(s)) add('verb', r);
        for (const k of signs) add(k, r);
      }
    }
    // The line gives its target to the lines below.
    if (above.length) { const r = all.find(r => r.act.urn); if (r) above[above.length - 1]!.ref = r; else if (target && /articol[oi] /i.test(line)) { const x = new RegExp(`articolo (${NUM})`, 'i').exec(line); if (x) above[above.length - 1]!.ref = { ...target, article: normNum(x[1]!) }; } }
    cites.learn(line);
    for (const [qa, qb] of quotes) if (qa >= start && qa < start + line.length && read(qa + 1, qb) < 0.5) {
      const near = line.slice(Math.max(0, qa - start - 220), qa - start) + ' ' + plain.slice(qb + 1, qb + 80).split('\n')[0];
      const r = [...all].reverse().find(r => start + r.at < qa) ?? above[above.length - 1]?.ref ?? target;
      if (AMENDS.test(near)) out.push({ signal: 'quote', from: { article: art.id, path }, text: t.slice(Math.max(start, qa - 200), qb + 1), target: r?.act, article: r?.article, why: WHY.quote });
    }
  }
}
