import { applyOp, readArticles, resolve, settle } from './apply.ts';
import { Citations } from './cite.ts';
import { readEdits, type Edit, type Op, type Step, type UnitKind } from './directives.ts';
import { clone, LATIN, node, NUM, type Act, type Article, type Node } from './model.ts';
import { merge } from './merge.ts';
import { closed, Q, QRE } from './quotes.ts';
import { ABBR, buildTree, labelOf, normNum } from './structure.ts';

/**
 * Decree-laws converted into law.
 *
 * A decree-law amends other laws from its publication. The conversion law
 * amends the decree-law itself, usually in an annex printed as one run of text:
 * "All'articolo 1: al comma 2, le parole: ...; dopo il comma 3 e' inserito ...".
 * From then on the edits that count are those ordered by the converted text.
 */
export interface Conversion {
  /** The decree-law converted. */
  urn: string;
  amended: boolean;
  /** Decree-laws, or some of their articles, that this law repeals before conversion, saving past effects. */
  dropped: { urn: string; articles?: string[] }[];
}
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

/** What a law converts, read from its own articles. */
export function conversionOf(law: Act): Conversion | undefined {
  if (law.type && law.type !== 'legge') return undefined;
  const cites = new Citations();
  let found: Conversion | undefined;
  const dropped: Conversion['dropped'] = [];
  for (const a of law.articles) if (!a.annex) for (const line of a.raw) {
    const t = mask(line).text;
    cites.learn(t);
    const dl = cites.all(t).filter(c => /:decreto\.legge:/.test(c.urn));
    if (!dl.length) continue;
    // "Il decreto-legge X e' convertito in legge" or "E' convertito in legge ... il decreto-legge X".
    const m = /\bconvertit[oi] in legge\b/i.exec(t);
    if (m && !found) {
      const own = dl[0]!.end <= m.index ? dl[0] : dl.find(c => c.at >= m.index);
      if (own) { found = { urn: own.urn, amended: /con (?:le |la )?(?:seguent[ei] )?modificazion/i.test(t), dropped }; continue; }
    }
    const gone = /\b(?:e'|è|sono) abrogat[oi]\b/i.exec(t);
    if (!gone || !/validi gli atti/i.test(t)) continue;
    const subject = t.slice(0, gone.index), arts = new RegExp(`^\\s*(?:\\d+\\S*\\.\\s*)?(?:L'articolo|Gli articoli) (${NUM}(?:(?:, | e )${NUM})*) del decreto-legge`, 'i').exec(subject);
    const acts = dl.filter(c => c.end <= gone.index);
    if (arts && acts[0]) dropped.push({ urn: acts[0].urn, articles: arts[1]!.split(/, | e /).map(normNum) });
    else if (/^\s*(?:\d+\S*\.\s*)?(?:Il|I) decret[oi]-legge\b/i.test(subject)) for (const c of acts) dropped.push({ urn: c.urn });
  }
  // The export can lose the sentence that converts: the title still says it.
  const said = /\bConversione in legge\b(,? con modificazioni,?)?/i.exec(law.title);
  if (!found && said) { const c = new Citations().all(law.title.slice(said.index)).find(x => /:decreto\.legge:/.test(x.urn)); if (c) found = { urn: c.urn, amended: !!said[1], dropped }; }
  return found;
}

/** An edit to the decree-law. */
export interface DecreeEdit {
  edit: Edit;
  /**
   * Where to make it, most likely first. `inner` is set when the place is inside
   * the text that the decree-law quotes ("al capoverso 2-bis").
   */
  at: { path: Step[]; inner?: Step[] }[];
}

const ORDINALS = ['primo', 'secondo', 'terzo', 'quarto', 'quinto', 'sesto', 'settimo', 'ottavo', 'nono', 'decimo', 'undicesimo', 'dodicesimo'];
const O = `(?:${ORDINALS.join('|')}|ultimo|penultimo)`;
const LET = `[a-z]{1,2}(?:[ -](?:${LATIN}))?(?:\\.\\d+)*`;
const N1 = `\\d+(?:[ -](?:${LATIN}))?(?:\\.\\d+)*`;
const PREP = `(?:al |alla |allo |all'|ai |agli |alle |nel |nella |nello |nell'|nei |nelle |negli )`;
const OF = `(?:del |della |dello |dell')`;
const ITEM = [
  `(?<ocap>${O}) capoverso`, `(?<cap>capovers[oi])(?: (?<capn>(?:(?:comma|lettera|numero|articolo|art\\.) )?(?:${LET}\\)|${N1}\\)?)))?`,
  `articolo (?<art>${NUM})`, `comma (?<com>${NUM})`, `(?<como>${O}) comma`, `lettera (?<let>${LET})\\)`,
  `numero (?<num>${N1})\\)`, `(?<per>${O}) periodo`, `(?<ali>alinea|parte introduttiva)`, `(?<rub>rubrica)`,
].join('|');
const FIRST = new RegExp(`^\\s*(?:e,? )?${PREP}(?:medesim[oa] |stess[oa] )?(?:${ITEM})(?![\\w-])`, 'i');
const NEXT = new RegExp(`^(?:\\s*[:,]\\s*|\\s+)(?:e,? )?(?:${PREP}|${OF})?(?:${ITEM})(?![\\w-])`, 'i');
const RANK: Record<UnitKind, number> = { article: 0, rubric: 1, comma: 1, alinea: 1.5, letter: 2, number: 3, sub: 4, period: 5 };

const ordinal = (w: string) => { const i = ORDINALS.indexOf(w.toLowerCase()); return i >= 0 ? `#${i + 1}` : /^pen/i.test(w) ? '#-2' : '#-1'; };
function label(s: string): Step {
  const m = /^(?:(comma|lettera|numero|articolo|art\.) )?(.+?)(\)?)$/i.exec(s.trim())!, num = normNum(m[2]!);
  const kind: UnitKind = /^art/i.test(m[1] ?? '') ? 'article' : /^[a-z]/i.test(num) ? 'letter' : m[3] || /^num/i.test(m[1] ?? '') ? 'number' : 'comma';
  return { kind, num };
}
const words = (path: Step[]) => path.map(s => {
  const n = +s.num.slice(1), o = s.num[0] !== '#' ? '' : n === -1 ? 'ultimo' : n === -2 ? 'penultimo' : ORDINALS[n - 1]!;
  switch (s.kind) {
    case 'comma': return o ? `${o} comma` : `comma ${s.num}`;
    case 'letter': return `lettera ${s.num})`;
    case 'number': case 'sub': return `numero ${s.num})`;
    case 'period': return `${o} periodo`;
    case 'alinea': return 'alinea';
    case 'rubric': return 'rubrica';
    default: return '';
  }
}).filter(Boolean).join(', ');

/** Places named at the head of an instruction: "al comma 1, lettera a), capoverso 2-bis, secondo periodo". */
function head(t: string): { steps: Step[]; quoted?: Step[]; article?: string; rest: string } {
  const steps: Step[] = []; let quoted: Step[] | undefined, article: string | undefined, rest = t;
  for (let re = FIRST; ; re = NEXT) {
    const m = re.exec(rest); if (!m) break;
    const g = m.groups!;
    // "al secondo capoverso": a paragraph without a number, inside the text quoted.
    if (g.ocap) quoted = [{ kind: 'comma', num: ordinal(g.ocap) }];
    else if (g.cap) quoted = g.capn ? [label(g.capn)] : [];
    else if (g.art && !quoted) article = normNum(g.art);
    else {
      const s: Step = g.art ? { kind: 'article', num: normNum(g.art) } : g.com ? { kind: 'comma', num: normNum(g.com) } : g.como ? { kind: 'comma', num: ordinal(g.como) }
        : g.let ? { kind: 'letter', num: normNum(g.let) } : g.num ? { kind: 'number', num: normNum(g.num) }
        : g.per ? { kind: 'period', num: ordinal(g.per) } : g.ali ? { kind: 'alinea', num: '' } : { kind: 'rubric', num: '' };
      (quoted ?? steps).push(s);
    }
    rest = rest.slice(m[0].length);
  }
  const sort = (x: Step[]) => x.sort((a, b) => RANK[a.kind] - RANK[b.kind]);
  sort(steps); if (quoted) sort(quoted);
  return { steps, quoted, article, rest: rest.replace(/^\s*[:,]\s*/, '') };
}
/** Go from one place to the next: what ranks at or below the new place is left behind. */
const move = (from: Step[], to: Step[]): Step[] => to.length
  ? [...from.filter(s => s.kind !== 'rubric' && RANK[s.kind] < RANK[to[0]!.kind] && !(s.kind === 'alinea' && to[0]!.kind !== 'period')), ...to] : from;

/** Readings of a place named after another one: inside the law quoted there, or in the decree-law itself. */
function onward(w: DecreeEdit['at'][number], steps: Step[]): DecreeEdit['at'] {
  const flatter = { path: move(w.path, steps) }, inner = w.inner;
  if (!inner) return [flatter];
  const deep = { path: w.path, inner: move(inner, steps) }, r = RANK[steps[0]!.kind];
  const within = inner.length ? r >= Math.min(...inner.map(s => RANK[s.kind])) : r > 0,
    // A comma named after "capoverso Art. 3-bis" is that article's, not the decree-law's.
    outside = !(inner[0]?.kind === 'article' && steps[0]!.kind === 'comma') && w.path.some(s => RANK[s.kind] >= r);
  return within && !outside ? [deep, flatter] : [flatter, deep];
}

const SUBJECT = new RegExp(`^\\s*(?:dopo |prima del(?:la |l'| )?)?(?:l'|il |la |i |le |gli )?(?:${O} )?(comm[ai]|letter[ae]|numer[oi]|period[oi]|rubrica)(?= )(?!:)`, 'i');
const VERB = /\b(?:sostituit|inserit|aggiunt|soppress|abrogat|premess|eliminat|precedut)[aeio]\b/i;
const START = `(?:l[ae] parol[ae]\\b|il segno\\b|dopo\\b|prima del|${PREP}(?:parol[ae]\\b|${ITEM.replace(/\?<\w+>/g, '?:')})|(?:il|la|i|le|gli|l')\\s?(?:${O} (?:comma|periodo)|comm[ai]|letter[ae]|numer[oi]|capovers[oi]|articol[oi]|rubrica|period[oi]|alinea)\\b|(?:e'|sono) aggiunt)`;
const CUT = new RegExp(`(?:,? e,? |, )(?=${START})`, 'gi');
/** One instruction may hold several, joined by commas and "e". */
function pieces(t: string): string[] {
  const out: string[] = []; let from = 0;
  for (const m of t.matchAll(CUT)) {
    if (!VERB.test(t.slice(from, m.index)) || !VERB.test(t.slice(m.index))) continue;
    out.push(t.slice(from, m.index)); from = m.index + m[0].length;
  }
  out.push(t.slice(from));
  return out;
}

const ANNEX = /^(?:allegato.*|modificazioni apportate.*|\(?(?:di cui all')?art(?:icolo|\.).{0,40}\)?)$/i;
/** Text that lists the changes: the annex, or what follows "con le seguenti modificazioni:". */
function changes(law: Act): string {
  const annex = law.articles.filter(a => a.annex || !a.id).flatMap(a => a.raw)
    .flatMap(l => { const h = /^(?:allegato\s+)?modificazioni apportate[^«]*?decreto-legge [^«]*?\d{4}, n\. ?\d+\.?/i.exec(l); return h ? [h[0].replace(/^allegato\s+/i, ''), l.slice(h[0].length).trim()].filter(Boolean) : [l]; });
  const title = annex.findIndex(l => /^modificazioni apportate/i.test(l.trim()));
  // The title may be printed over several lines, all in capitals.
  let after = title + 1; while (title >= 0 && after < annex.length && !/\p{Ll}/u.test(annex[after]!) && !/n\. ?\d+\.?$/i.test(annex[after - 1]!.trim())) after++;
  const at = title >= 0 ? after : annex.findIndex(l => /^(?:all'|dopo |l'articolo|gli articoli|prima del|all[ae] |al |nel)/i.test(l.trim()) && !ANNEX.test(l.trim()));
  if (at >= 0) return annex.slice(at).join('\n');
  const body = law.articles.filter(a => !a.annex).map(a => a.raw.join('\n')).join('\n');
  const m = /convertito in legge[^«]{0,400}?con le seguenti modificazioni\s*:/i.exec(body);
  return m ? body.slice(m.index + m[0].length) : '';
}

/** Read the changes a conversion law makes to its decree-law. */
export function readConversion(law: Act, urn: string): DecreeEdit[] {
  const src = changes(law), out: DecreeEdit[] = [];
  if (!src) return out;
  // One unclosed quotation mark must not hide the rest: read article by article.
  const all = mask(src, true).broken ? src.split(CHUNK) : [src];
  for (const part of all) readPart(part, urn, out);
  // A new article printed in the annex that no instruction gave us must be flagged, not lost.
  const known = new Set(out.map(d => d.edit.article));
  // One quoted inside a change already read belongs to the law that change amends.
  const plain = (t: string) => squash(t.replaceAll('\u2060', '')), quoted = out.flatMap(d => { const o = d.edit.op, w = o && 'text' in o ? mask(o.text) : undefined; return w && !w.broken ? w.quotes.map(plain) : []; });
  for (const m of src.matchAll(new RegExp(`(?<![,;] |[a-z] )\\bArt\\. (\\d+-(?:${LATIN})|0\\d+)\\b\\.? ?[(-]`, 'g'))) {
    const id = normNum(m[1]!); if (known.has(id) || quoted.some(q => q.includes(squash(src.slice(m.index, m.index! + 50).split(/[»"”]/)[0]!)))) continue;
    known.add(id);
    out.push({ at: [{ path: [] }], edit: { id: `conv:${out.length + 1}`, from: { article: 'Allegato', path: '' }, clause: src.slice(m.index, m.index! + 160), target: { urn, annex: '' }, article: id, path: [], doubts: ['articolo nuovo stampato in allegato, istruzione non letta'] } });
  }
  return out;
}
/** Marks inside a quote are kept out of the reader's sight: this file already knows where the quote ends. */
const INNER = '«»“”"', hide = (s: string) => s.replace(/[«»“”"]/g, c => String.fromCharCode(0xe000 + INNER.indexOf(c)));
const unhide = (s: string) => s.replace(/[\ue000-\ue004]/g, c => INNER[c.charCodeAt(0) - 0xe000]!);
const bare = (e: Edit): Edit => ({ ...e, clause: unhide(e.clause), doubts: e.doubts.map(unhide),
  ...(e.op ? { op: Object.fromEntries(Object.entries(e.op).map(([k, v]) => [k, typeof v === 'string' ? unhide(v) : v])) as Edit['op'] } : {}) });
const PART = '(?:titolo|capo|parte|sezione)', HEADING = new RegExp(`(?:(?:TITOLO|CAPO|SEZIONE|PARTE|Titolo|Capo|Sezione|Parte) [IVXL]+(?:-[a-z]+)?\\b(?:(?!Art\\.).){0,300}?)(?=Art\\. ?\\d)`, 'gs');
/** Say with articles what an instruction says with chapters: "nel capo II, all'articolo 8 e' premesso", "dopo il capo I sono inseriti". */
function byArticle(piece: string, quotes: string[]): string {
  let p = piece.replace(new RegExp(`^\\s*(?:nel(?:la)?|al(?:la)?) ${PART} [\\w-]+(?:,? del(?:la)? ${PART} [\\w-]+)*,\\s*`, 'i'), '');
  // "e' soppresso il seguente segno d'interpunzione: «,»", "il segno d'interpunzione: «,» e' soppresso"
  p = p.replace(new RegExp(`,? e' soppresso il seguente segno d(?:i |')interpunzione:? ?(${QRE})`, 'i'), " il segno di interpunzione $1 e' soppresso")
    .replace(/(?<!seguente )\bsegno d(?:i |')interpunzione:? ?(?=\u27e6)/gi, 'segno di interpunzione ');
  const q = new RegExp(QRE).exec(p), text = q && quotes[+q[1]!]!;
  if (!q || !text) return p;
  if (/^\s*Art\./.test(text)) p = p.replace(new RegExp(`^\\s*all'articolo (${NUM}) (?:e'|sono) premess[oi] `, 'i'), "prima dell'articolo $1 e' inserito ");
  if (new RegExp(`^\\s*dopo (?:il|la) ${PART} [^:]*(?:inserit|aggiunt)`, 'i').test(p)) {
    const first = /Art\. ?(\d+)/.exec(text);
    if (first && HEADING.test(text)) { quotes[+q[1]!] = text.replace(HEADING, ''); p = `dopo l'articolo ${first[1]} sono inseriti i seguenti: ${q[0]}`; }
    HEADING.lastIndex = 0;
  }
  return p;
}
/** Forms that the reader of edits does not know, said in words it knows. */
function plainly(piece: string, quotes: string[]): string {
  let p = piece;
  // "dopo le parole: «X» e' soppressa la virgola", "... il segno di interpunzione «,» e' soppresso": that mark, not the first one.
  p = p.replace(new RegExp(`dopo (?:le parole|la parola):? ?${QRE},? (?:(?:e'|sono) soppress[ae] l[ae] virgol[ae]|l[ae] virgol[ae] (?:e'|sono) soppress[ae]|il segno d(?:i |')interpunzione:? ?${QRE} e' soppresso|e' soppresso il (?:seguente )?segno d(?:i |')interpunzione:? ?${QRE})`, 'i'), (all, i: string, x?: string, y?: string) => {
    const w = quotes[+i]!, mark = x ?? y; if (mark && !/^[,;:.]$/.test(quotes[+mark]!)) return all;
    quotes.push(`${w}${mark ? quotes[+mark]! : ','}`, w);
    return `le parole: ${Q(quotes.length - 2)} sono sostituite dalle seguenti: ${Q(quotes.length - 1)}`;
  });
  p = p.replace(/la numerazione del capoverso:? ?(?=\u27e6)/i, 'le parole: ').replace(/\bpunt([oi]) (\d+(?:\.\d+)*)\)?((?:(?:, | e )\d+(?:\.\d+)*\)?)*)(?![\w-])/gi, (_, x: string, a: string, more: string) => `numer${x} ${a})${more.replace(/(\d)\)?(?=$|,| )/g, '$1)')}`);
  return p;
}
/** Where the changes to the next article start, when quotes cannot be trusted. */
const CHUNK = new RegExp(`(?<=[»a-z]\\.)(?<!\\d-[a-z]+\\.)\\s+(?=(?:All'articolo ${NUM}(?::|(?<=».{0,40}),)|(?:Dopo|Prima del)\\s?l'articolo ${NUM}(?:,| e'| sono)|L'articolo ${NUM} e' (?:soppr|sost)|Gli articoli ))`);
function readPart(src: string, urn: string, out: DecreeEdit[]) {
  // Outside the quotes, slips of the drafter: "All'articolo16", "e' sostituto dal", "sono inserire le".
  const m = mask(src, true), t = squash(m.text).replace(/(articolo|comma)(?=\d)/gi, '$1 ').replace(/((?:e'|è|sono) sostitu)t(?=[aeio] d)/g, '$1it').replace(/(sono (?:inseri|aggiun|sostitui))re(?= [ld][ea])/g, (_, x: string) => `${x}te`);
  m.quotes = m.quotes.map(q => q.replace(/^Art (?=\d)/, 'Art. ')).map(q => {
    // A new article may quote whole articles of the law it amends: they are not the decree-law's.
    const w = /^Art\. ?\d/.test(q) ? mask(q) : undefined;
    if (!w || w.broken || !w.quotes.some(x => /\bArt\./.test(x))) return q;
    w.quotes = w.quotes.map(x => x.replace(/\bArt(?=\. ?\d)/g, 'Art\u2060'));
    return unmask(w.text, w);
  });
  const show = (s: string, f = (q: string) => q) => s.replace(new RegExp(QRE, 'g'), (_, i: string) => `«${f(m.quotes[+i]!)}»`);
  const id = /decreto\.legge:(\d{4})-(\d\d)-(\d\d);(\w+)/.exec(urn);
  const MONTHS = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
  const act = id ? `decreto-legge ${+id[3]!} ${MONTHS[+id[2]! - 1]} ${id[1]}, n. ${id[4]}` : 'decreto-legge 1 gennaio 1900, n. 1';
  const target = { urn, annex: '' };
  // A full stop outside the quotes closes the changes to one article.
  for (const sentence of t.split(/(?<!\bn)\.\s+(?=[A-Z])/)) {
    // Where the last instruction stood, most likely reading first.
    let article: string | undefined, spots: DecreeEdit['at'] = [{ path: [] }], annexed = '';
    for (const clause of sentence.split(/;\s*/)) for (let piece of pieces(clause)) {
      if (!piece.trim()) continue;
      const said = piece = byArticle(piece, m.quotes);
      piece = plainly(piece, m.quotes);
      const h = head(piece);
      if (h.article) { article = h.article; spots = [{ path: [] }]; }
      const alt = /^\s*(?:all'|all[ae] |nell[ae]? ?|al )\s?(?:allegat|tabell|titol|cap[oi]\b|part[ei]\b|sezion)[^:,]*/i.exec(h.rest);
      if (alt && !h.article) annexed = squash(alt[0]);
      let rest = h.rest;
      // "dopo il capoverso 2-bis e' inserito": the unit named is inside the quoted text.
      const cap = /\bcapovers[oi]\b/i.test(rest.replace(new RegExp(QRE, 'g'), ''));
      if (h.quoted) spots = spots.map(w => ({ path: move(w.path, h.steps), inner: h.quoted }));
      else if (h.steps.length) spots = spots.flatMap(w => onward(w, h.steps));
      spots = spots.filter((w, i) => spots.findIndex(x => JSON.stringify(x) === JSON.stringify(w)) === i).slice(0, 3);
      let at = h.steps.length || h.quoted ? spots : spots.flatMap(w => w.inner ? [w, { path: w.path }] : [w]);
      if (cap) {
        rest = rest.replace(new RegExp(`^(\\s*(?:il |l'|dopo (?:il |l'))?${O}) capoverso(?! \\d)`, 'i'), '$1 comma').replace(new RegExp(`(?:l'|il |i )?capovers[oi] ((?:(?:comma|lettera|numero) )?(?:${LET}\\)|${N1}\\)?))(?: e (${LET}\\)|${N1}\\)?))?`, 'gi'), (_, a: string, b?: string) => {
          const x = label(a), y = b ? label(b) : undefined, two = !!y;
          const w = x.kind === 'letter' ? two ? 'le lettere' : 'la lettera' : x.kind === 'number' ? two ? 'i numeri' : 'il numero' : two ? 'i commi' : 'il comma';
          const p = x.kind === 'comma' ? '' : ')';
          return `${w} ${x.num}${p}${y ? ` e ${y.num}${p}` : ''}`;
        });
        at = spots.slice(0, 1).map(w => ({ path: w.path, inner: w.inner ?? [] }));
      }
      // "la rubrica", "il comma 3", "dopo la lettera a)": the unit named replaces what stood at its level.
      const unit = SUBJECT.exec(rest);
      if (unit) {
        const r = /^ru/i.test(unit[1]!) ? 0 : /^comm/i.test(unit[1]!) ? 1 : /^lett/i.test(unit[1]!) ? 2 : /^num/i.test(unit[1]!) ? 3 : 5;
        const up = (p: Step[]) => p.filter(s => s.kind !== 'rubric' && RANK[s.kind] < r && !(r < 5 && s.kind === 'alinea'));
        if (r === 0) at = spots = [{ path: [] }];
        else at = at.map(w => w.inner ? { path: w.path, inner: up(w.inner) } : { path: up(w.path) });
        // Drafters call "capoverso" a comma of quoted law: "dopo il comma 3" is the decree-law's, unless a whole article is quoted.
        if (r === 1 && !cap && !h.quoted) {
          // Changes go forward: with "comma 6, capoverso Art. 9-ter" behind, "dopo il comma 1" is the quoted article's.
          const no = +(/^\s*(?:dopo |prima del(?:la |l'| )?)?(?:il |i |l')?comm[ai] (\d+)/i.exec(rest)?.[1] ?? NaN), back = (w: DecreeEdit['at'][number]) => w.inner?.[0]?.kind === 'article' && no < +(/^\d+/.exec(spots[0]!.path.find(s => s.kind === 'comma')?.num ?? '')?.[0] ?? 0);
          at = [...at.filter(w => !w.inner || back(w)), ...at.map(w => ({ path: up(w.path) })), ...at.filter(w => w.inner)];
        }
        // After a quoted comma, "la lettera b)" may be the decree-law's own.
        if (at.length === 1 && at[0]!.inner && !h.quoted && !cap) at.push({ path: up(at[0]!.path) });
        at = at.filter((w, i) => at.findIndex(x => JSON.stringify(x) === JSON.stringify(w)) === i);
      }
      const from = { article: 'Allegato', path: article ? `art. ${article}` : '' };
      const moved = [...piece.matchAll(new RegExp(QRE, 'g'))].some(x => m.fixed.has(+x[1]!)) ? ['virgolette chiuse nel posto sbagliato'] : [];
      const bad = (why: string) => out.push({ at, edit: { id: `conv:${out.length + 1}`, from, clause: show(squash(said)), target, article, path: at[0]!.path, doubts: [why] } });
      if (annexed) { article = undefined; bad(`modifica fuori dagli articoli (${annexed.slice(0, 60)})`); continue; }
      if (!VERB.test(rest)) { if (rest.trim()) bad('istruzione non compresa'); continue; }
      // "l'alinea e' sostituito dal seguente": the words before the list or the quoted law, which stay.
      const intro = new RegExp(`^\\s*l'alinea (?:e'|è) sostituito dal seguente:? ?${QRE}\\s*$`, 'i').exec(rest);
      if (intro) {
        out.push({ at, edit: { id: `conv:${out.length + 1}`, from, clause: show(squash(said)), target, article, path: at[0]!.path, doubts: [], op: { t: 'replaceUnit', units: [{ kind: 'alinea', num: '' }], text: m.quotes[+intro[1]!]! } } });
        continue;
      }
      let got = false;
      const lead = (p: Step[]) => `${article ? `All'articolo ${article} del ${act}` : `Al ${act}`}${p.length ? `, ${words(p)}` : ''}, `;
      const read = (p: Step[]) => readEdits({ urn: '', type: '', title: '', published: '', closing: '',
        articles: [{ annex: '', id: 'x', label: '', nodes: [], raw: [`1. ${lead(p)}${show(rest, hide)}.`], notes: [] }] }).map(bare);
      const reads = at.map(w => read(w.inner ?? w.path)), main = reads[0]!;
      main.forEach((e, i) => {
        got = true;
        const ways = at.flatMap((w, k) => reads[k]!.length !== main.length ? [] : [w.inner ? { path: w.path, inner: reads[k]![i]!.path } : { path: reads[k]![i]!.path }]);
        const same = ways.length > 1 && ways.every(w => !w.inner) && new Set(ways.map(w => JSON.stringify(w))).size === 1;
        out.push({ at: same ? [ways[0]!] : ways, edit: { ...e, id: `conv:${out.length + 1}`, from, clause: show(squash(said)), target, article: e.article ?? article, path: ways[0]!.path,
          doubts: [...e.doubts, ...(m.broken ? ['virgolette non bilanciate'] : []), ...moved] } });
      });
      if (!got) bad('istruzione non compresa');
    }
  }
}

const SPLIT = /(?<=[;:.»"])\s+(?=(?:\d+(?:-\w+)?(?:\.\d+)*[.)]|[a-z]{1,2}(?:-\w+)?(?:\.\d+)?\))\s)/;
/** Quoted law printed as one run of text, unit by unit. "1994, n. 383. Il progetto" names no unit 383. */
function units(l: string): string[] {
  const out: string[] = []; let from = 0;
  for (const m of l.matchAll(new RegExp(SPLIT, 'g'))) {
    const t = l.slice(from, m.index); if (ABBR.test(t) && !/\)\.$/.test(t)) continue;
    out.push(t); from = m.index + m[0].length;
  }
  return [...out, l.slice(from)];
}
const unmask = (s: string, m: Masked) => s.replace(new RegExp(QRE, 'g'), (_, i: string) => `${m.marks[+i]![0]}${m.quotes[+i]}${m.marks[+i]![1]}`);
const linesOf = (ns: Node[]): string[] => ns.flatMap(n => [squash(`${n.label} ${n.text}`), ...linesOf(n.kids), ...(n.tail ? [n.tail] : [])]);

const POINT = '\u2061';
/** "a) ...: 1. ...; 2. ...": below a letter "1." counts points, not paragraphs. The mark tells which labels to print back with a full stop. */
function points(src: string): string {
  const m = mask(src); if (m.broken) return src;
  let comma = 0, letter = false, run = 0;
  const lines = m.text.split('\n').map(l => {
    const c = /^(\d+)(-\w+)?\. ?(?=\D)/.exec(l);
    if (!c) { if (/^[a-z]{1,2}(?:-\w+)?\)/.test(l)) { letter = true; run = 0; } return l; }
    const k = +c[1]!;
    if (letter && (k === 1 && comma >= 1 && !c[2] || run && k === run + 1 && !c[2])) { run = k; return `${k}) ${POINT} ${l.slice(c[0].length)}`; }
    comma = k; letter = false; run = 0; return l;
  });
  return unmask(lines.join('\n'), m);
}
/**
 * The article with quoted law kept inside the unit that quotes it. In the
 * official layout a quoted "b-bis)" stands on its own line and looks like a
 * letter of the decree-law.
 */
export function nested(a: Article): Article {
  const top = a.nodes[0]; let rub = top?.kind === 'rubric' ? clone(top) : undefined;
  let body = rub && a.raw[0] === rub.text ? a.raw.slice(1) : a.raw;
  // Heading and text printed on one line.
  const cut = rub && !body.length ? /^(.*?[^\s:]) (?=1\. ["«A-ZÈ])/.exec(rub.text) : undefined;
  if (rub && cut) { rub.text = cut[1]!; body = units(a.raw[0]!.slice(cut[0].length)); }
  const plain = !rub && !a.nodes.some(n => n.num) ? /^([A-ZÈ][^.;:«»]{4,300}) (?=1\. ["«A-ZÈ])/.exec(body[0] ?? '') : null;
  if (plain) { rub = node('rubric', '', '', plain[1]!); body = [...units(body[0]!.slice(plain[0].length)), ...body.slice(1)]; }
  // "di cui all'articolo 2, lett." and "a) della legge" are one line cut in two.
  const src = points(body.join('\n').replace(/(?<=\b(?:lett|lettera|lettere|numero|n)\.?)\n(?=[a-z\d]{1,3}\))/g, ' ')), m = mask(src);
  if (m.broken) return clone(a);
  const back = (s: string) => unmask(s, m);
  const walk = (n: Node) => { if (n.text[0] === POINT) { n.text = n.text.slice(1).trim(); n.label = n.label.replace(')', '.'); } n.text = back(n.text); n.tail = back(n.tail); n.kids.forEach(walk); };
  const nodes = buildTree(m.text.split('\n'));
  nodes.forEach(walk);
  return { ...a, nodes: rub ? [rub, ...nodes.filter(n => n.kind !== 'rubric')] : nodes, raw: a.raw };
}

/** New text for the decree-law, with the law it quotes kept on one line: its commas are not the decree-law's. */
function shield(text: string): string {
  const m = mask(text); if (m.broken || !m.quotes.length) return text;
  m.quotes = m.quotes.map(q => q.replace(/\s*\n\s*/g, ' ').replace(/(?<=[;:.])\s+(?=(?:\d+(?:-\w+)?(?:\.\d+)*[.)]|[a-z]{1,2}(?:-\w+)?(?:\.\d+)?\))\s)/g, ' \u2060'));
  return unmask(m.text, m);
}
/** New words before a list or before quoted law, which stay as they were. */
function newAlinea(a: Article, path: Step[], text: string): Tried {
  const spot = resolve(a, path.filter(s => s.kind !== 'alinea')), n = typeof spot === 'string' ? undefined : spot.nodes[0];
  if (!n) return { ok: false, doubts: [typeof spot === 'string' ? spot : 'alinea non trovato'] };
  const m = mask(n.text), i = m.broken ? -1 : m.quotes.findIndex((_, k) => LAW.test(m.text.slice(0, m.text.indexOf(Q(k)))));
  n.text = i >= 0 && !/[«"“]/.test(text) ? `${squash(text)} ${unmask(m.text.slice(m.text.indexOf(Q(i))), m)}` : squash(text);
  return { ok: true, doubts: [] };
}
/** What stands before new law quoted by a decree-law. */
const LAW = /seguent[ei][^\u27e6]{0,40}$/i;

/** "alla lettera a) e' premessa la seguente: «0a) ...»": a new unit before the one named. */
function placed(op: NonNullable<Edit['op']>, w: DecreeEdit['at'][number]): { op: NonNullable<Edit['op']>; w: DecreeEdit['at'][number] } {
  const steps = w.inner ?? w.path, last = steps[steps.length - 1];
  if (op.t !== 'prepend' || !last || !['comma', 'letter', 'number'].includes(last.kind)) return { op, w };
  const l = labelOf(squash(op.text)); if (!l || l.kind !== last.kind) return { op, w };
  const up = steps.slice(0, -1);
  return { op: { t: 'insertUnit', kind: last.kind, anchor: last, where: 'before', text: op.text }, w: w.inner ? { path: w.path, inner: up } : { path: up } };
}
const alinea = (op: NonNullable<Edit['op']>): op is Extract<Op, { t: 'replaceUnit' }> => op.t === 'replaceUnit' && op.units[0]!.kind === 'alinea';
interface Tried { ok: boolean; doubts: string[] }
/** Edit the law quoted at a place of the decree-law. */
function applyInside(a: Article, path: Step[], inner: Step[], op: NonNullable<Edit['op']>): Tried {
  const spot = resolve(a, path.filter(s => s.kind !== 'period' && s.kind !== 'alinea'));
  if (typeof spot === 'string') return { ok: false, doubts: [spot] };
  const want = inner[0]?.kind === 'article' ? inner[0] : undefined, steps = want ? inner.slice(1) : inner;
  const named = steps[0] && steps[0].num[0] !== '#' && RANK[steps[0].kind] <= 3 ? steps[0] : op.t === 'insertUnit' ? op.anchor : op.t === 'replaceUnit' || op.t === 'repealUnit' ? op.units[0] : undefined;
  interface Hit { n: Node; field: 'text' | 'tail'; m: ReturnType<typeof mask>; i: number; lead: string; nodes: Node[] }
  const hits: Hit[] = [];
  const look = (n: Node) => {
    for (const field of ['text', 'tail'] as const) {
      const src = n[field]; if (!/[«“"]/.test(src)) continue;
      const m = mask(src);
      m.quotes.forEach((q, i) => {
        q = q.replaceAll('\u2060', '');
        if (!LAW.test(m.text.slice(0, m.text.indexOf(Q(i))))) return;
        let body = q, lead = '';
        const h = new RegExp(`^\\s*Art(?:icolo|\\.) ?(${NUM})\\s*\\.?\\s*(?:\\((?:[^()]|\\([^()]*\\))*\\)\\.?)?\\s*[-–.]*\\s*`, 'i').exec(q);
        if (want) { if (!h || normNum(h[1]!) !== want.num) return; }
        if (h) { lead = q.slice(0, h[0].length); body = q.slice(h[0].length); }
        const nodes = buildTree(body.replace(new RegExp(`(?<=(?:^|[.;:] )\\d+)- (?=(?:${LATIN})\\. )`, 'g'), '-').split('\n').flatMap(units));
        const has = (ns: Node[]): boolean => ns.some(x => x.num === named!.num && (x.kind === named!.kind || x.kind === 'sub') || has(x.kids));
        if (named && named.num[0] !== '#' && RANK[named.kind] >= 1 && RANK[named.kind] <= 3 && named.kind !== 'alinea' && !has(nodes)) return;
        if (!named && !steps.length && 'old' in op && !squash(q).includes(squash(op.old))) return;
        hits.push({ n, field, m, i, lead, nodes });
      });
    }
    n.kids.forEach(look);
  };
  spot.nodes.forEach(look);
  if (!hits.length) return { ok: false, doubts: ['capoverso non trovato'] };
  if (hits.length > 1) return { ok: false, doubts: ['capoverso presente piu\' volte'] };
  // Quoted letters stand below no comma of their own.
  const h = hits[0]!, bare = !h.nodes.some(n => n.kind === 'comma') ? node('comma', '', '', '') : undefined;
  if (bare) bare.kids = h.nodes;
  const sub: Article = { annex: '', id: '', label: '', nodes: bare ? [bare] : h.nodes, raw: [], notes: [] };
  const r = alinea(op) ? newAlinea(sub, steps, op.text) : applyOp(sub, steps, op);
  if (!r.ok) return r;
  h.m.quotes[h.i] = `${h.lead}${linesOf(sub.nodes).filter(Boolean).join('\n')}`;
  h.n[h.field] = unmask(h.m.text, h.m);
  return h.m.broken ? { ...r, doubts: [...r.doubts, 'virgolette non chiuse nel testo citato'] } : r;
}

export interface Converted {
  act: Act;
  /** Changes by article of the decree-law, with what is not certain. */
  /** `at`: the places the instruction may mean. */
  log: { edit: Edit; ok: boolean; doubts: string[] ; at?: DecreeEdit['at'] }[];
  before: Map<string, Article>;
}
/** Quotation marks that do not match up. */
const unpaired = (x: Article | undefined) => { const t = x ? linesOf(x.nodes).join(' ') : '', c = (r: RegExp) => t.match(r)?.length ?? 0; return c(/"/g) % 2 > 0 || c(/«/g) !== c(/»/g); };
/**
 * Between «...» the annex prints the decree-law's own « and » as straight marks.
 * One without its fellow in the new text is the other half of a mark that stays.
 */
function decreeMarks(text: string): string {
  const open: number[] = [], lone = new Map<number, string>();
  for (const { index: i } of text.matchAll(/"/g)) {
    const opens = i + 1 < text.length && !/[\s;:,.)]/.test(text[i + 1]!) && (!i || /[\s(:'\u2060]/.test(text[i - 1]!));
    if (opens) open.push(i); else if (open.length) open.pop(); else lone.set(i, '»');
  }
  for (const i of open) lone.set(i, '«');
  return text.replace(/"/g, (c, i: number) => lone.get(i) ?? c);
}
/** Apply a conversion to the decree-law as first published. */
export function convert(decree: Act, edits: DecreeEdit[]): Converted {
  const act = clone(decree), log: Converted['log'] = [], before = new Map<string, Article>(), touched = new Set<string>();
  for (const a of decree.articles) if (!a.annex) before.set(a.id, a);
  const get = (id: string | undefined) => act.articles.find(a => !a.annex && a.id === id);
  let last: string | undefined;
  for (const { edit, at } of edits) {
    const given = edit.op, id = edit.article, op = given && 'text' in given ? { ...given, text: shield(given.text) } : given;
    const put = (r: Tried) => { log.push({ edit, at, ok: r.ok, doubts: [...new Set([...edit.doubts, ...r.doubts])] }); };
    if (!op || !id) { put({ ok: false, doubts: edit.doubts.length ? [] : ['istruzione non compresa'] }); continue; }
    const cur = get(id);
    if (op.t === 'insertUnit' && op.kind === 'article' || op.t === 'replaceUnit' && op.units[0]!.kind === 'article') {
      const fresh = readArticles(closed(op.text), '').find(a => a.id === id);
      if (!fresh) { put({ ok: false, doubts: ['articolo non leggibile nel testo nuovo'] }); continue; }
      const there = op.t === 'insertUnit' && !!cur;
      const m = /(dopo|prima del)\s?l'articolo (\S+)/i.exec(edit.clause.split('«')[0]!);
      const anchor = m && normNum(m[2]!), i = act.articles.findIndex(a => !a.annex && a.id === (get(last)?.id && log[log.length - 1]?.edit.clause === edit.clause ? last : anchor));
      if (cur) act.articles[act.articles.indexOf(cur)] = fresh;
      else if (i < 0) act.articles.push(fresh);
      else act.articles.splice(/^dopo/i.test(m?.[1] ?? 'dopo') ? i + 1 : i, 0, fresh);
      touched.add(id); last = id;
      put({ ok: true, doubts: there ? ['articolo gia\' presente, sostituito'] : !cur && i < 0 ? ['posizione del nuovo articolo non trovata'] : [] });
      continue;
    }
    if (!cur) { put({ ok: false, doubts: ['articolo da modificare non trovato'] }); continue; }
    if (op.t === 'repealUnit' && op.units[0]!.kind === 'article') {
      cur.nodes = [{ kind: 'comma', num: '', label: '', text: '[ARTICOLO ABROGATO]', kids: [], tail: '' }];
      touched.add(id); put({ ok: true, doubts: [] }); continue;
    }
    if (!touched.has(id)) {
      const n = nested(cur), [r, one] = n.nodes;
      // Some decree-laws print the heading as a first line without brackets.
      if (r?.kind === 'comma' && !r.num && !r.kids.length && one?.kind === 'comma' && one.num && r.text.length < 300 && !/[:;]$/.test(r.text) && (one.num === '1' || !/\.$/.test(r.text))) r.kind = 'rubric';
      act.articles[act.articles.indexOf(cur)] = n; touched.add(id); }
    const a = get(id)!;
    // Try each reading of the place on a copy. Two that both work are a doubt.
    const tried = (op: Op, p: DecreeEdit['at'][number]) => { const { op: o, w } = placed(op, p), c = clone(a); return { c, r: w.inner ? applyInside(c, w.path, w.inner, o) : alinea(o) ? newAlinea(c, w.path, o.text) : applyOp(c, w.path, o) }; };
    const other = 'text' in op && !unpaired(a) ? { ...op, text: decreeMarks(op.text) } as Op : op;
    const tries = at.map(p => {
      const x = tried(op, p); if (!x.r.ok || other === op || !unpaired(x.c)) return x;
      const y = tried(other, p); return y.r.ok && !unpaired(y.c) ? { ...y, r: { ok: true, doubts: [...y.r.doubts, 'virgolette del testo nuovo scritte come quelle del decreto-legge'] } } : x;
    });
    const good = tries.filter(x => x.r.ok);
    // Words that occur once need no finer place: look in the units around the one named.
    if (!good.length && op && (op.t === 'replaceWords' || op.t === 'insertWords')) {
      for (let up = at[0]!.path.filter(s => s.kind !== 'alinea' && s.kind !== 'period'), first = at[0]!.inner; ; up = up.slice(0, -1), first = undefined) {
        const c = clone(a), r = applyOp(c, up, op), sure = r.ok && !r.doubts.some(d => /ricorrono/.test(d));
        if (r.ok && first || sure) { good.push({ c, r: first ? r : { ok: true, doubts: [...r.doubts, 'posizione non trovata: parole uniche nel testo'] } }); break; }
        if (!up.length) break;
      }
    }
    const best = good.find(x => !x.r.doubts.length) ?? good[0];
    if (best) act.articles[act.articles.indexOf(a)] = best.c;
    const texts = new Set(good.filter(x => !x.r.doubts.length).map(x => linesOf(x.c.nodes).join(' ')));
    // "Added at the end" of a clause that ends with a quotation: the site has put the words inside it and after it.
    const tail = best && op.t === 'append' ? squash(op.text).replace(/[.;,\s]+$/, '').slice(0, 60) : '', all = tail && squash(linesOf(best!.c.nodes).join(' '));
    const beyond = !!tail && all.split(tail).slice(0, -1).some(x => /[»"”][.;\s\u2060]*$/.test(x));
    put(best ? { ok: true, doubts: [...best.r.doubts, ...(beyond ? ["parole aggiunte dopo una citazione: forse ne fanno parte"] : []), ...(texts.size > 1 ? ['posizione letta in due modi'] : [])] } : tries[0]!.r);
  }
  // Marks left open by a change would cut the law quoted after them.
  for (const id of touched) if (before.has(id) && unpaired(get(id)) && !unpaired(before.get(id))) log.push({ edit: { id: 'conv:marks', from: { article: 'Allegato', path: '' }, clause: '', article: id, path: [], doubts: [] }, ok: true, doubts: ['virgolette non bilanciate nel testo convertito'] });
  for (const id of touched) { const a = get(id); if (a) { settle(a.nodes); a.raw = linesOf(a.nodes).filter(l => !/^(?:\S+ )?\[\w+ ABROGATO\]$/.test(l)); } }
  return { act, log, before };
}

/**
 * The decree-law on the eve of its conversion. The export of a later day can lack
 * the decree-law, one of its articles or some commas that the first text has.
 */
export function eve(prev: Act | undefined, first: Act): Act {
  if (!prev) return first;
  const whole = (n: Node) => linesOf([n]).join(' ');
  const articles = prev.articles.map(a => {
    const o = a.annex ? undefined : first.articles.find(x => !x.annex && x.id === a.id); if (!o) return a;
    const has = new Set(o.nodes.map(whole)), more = o.nodes.filter(n => n.num && !a.nodes.some(x => x.num === n.num));
    return more.length && a.nodes.every(n => has.has(whole(n))) ? o : a;
  });
  return { ...prev, articles };
}

/** What changes for one article of a third law when the decree-law is converted. */
export interface Turn { urn: string; annex: string; id: string; was: Edit[]; now: Edit[]; altered: boolean; doubts: string[] }
const sig = (e: Edit) => JSON.stringify([e.path, e.op, e.effective ?? '']);
/** Acts are known by type, year and number: a decree-law may cite a wrong day that the conversion corrects. */
export const sameAct = (urn: string) => urn.replace(/(\d{4})-\d\d-\d\d(?=;)/, '$1');
/** Whether a change to the decree-law touches, or may touch, the clause that gives an edit. In doubt, it does. */
function concerns(l: Converted['log'][number], e: Edit): boolean {
  if (e.from.article !== l.edit.article) return false;
  if (l.doubts.some(d => /^posizione non trovata/.test(d))) return true; // made outside the place named
  const op = l.edit.op, num = (p: Step[], k: UnitKind) => { const n = p.find(s => s.kind === k)?.num; return n && n[0] !== '#' ? n : undefined; };
  const [, comma, letter] = /^(?:comma )?(\d+(?:-[a-z]+)?(?:\.\d+)*)\b\.?(?:\s+([a-z]{1,2}(?:-[a-z]+)?(?:\.\d+)?)\))?/.exec(e.from.path) ?? [];
  return (l.at ?? [{ path: l.edit.path }]).some(({ path }) => {
    const c = num(path, 'comma'), x = num(path, 'letter');
    if (!c && !path.length && op?.t === 'insertUnit' && op.kind === 'comma') return !comma || new RegExp(`(?:^|\\n)\\s*${comma.replace('.', '\\.')}\\.`).test(op.text);
    return (!c || !comma || c === comma) && (!x || !letter || x === letter);
  });
}
/** Articles of other laws that the decree-law edits, before and after conversion. Only those with `altered` change. */
export function turns(decree: Act, c: Converted, read: { was: Edit[]; now: Edit[] } = { was: readEdits(decree), now: readEdits(c.act) }): Turn[] {
  const map = new Map<string, Turn>();
  const put = (es: Edit[], k: 'was' | 'now') => {
    for (const e of es) if (e.target && (e.article || e.op?.t === 'repealAct' || e.everywhere)) {
      const id = e.article ?? '*', key = `${sameAct(e.target.urn)}|${id}`;
      let t = map.get(key); if (!t) map.set(key, t = { urn: e.target.urn, annex: e.target.annex, id, was: [], now: [], altered: true, doubts: [] });
      t[k].push(e);
    }
  };
  put(read.was, 'was'); put(read.now, 'now');
  // A change to the decree-law that could not be made may concern an edit that now looks untouched.
  const failed = c.log.filter(l => !l.ok && (l.edit.article || l.doubts.some(d => /^istruzione/.test(d)))), unsure = c.log.filter(l => l.doubts.length && l.edit.article);
  const out: Turn[] = [];
  for (const t of map.values()) {
    t.altered = t.was.map(sig).join() !== t.now.map(sig).join();
    if (!t.altered) {
      for (const l of failed) if (t.now.some(e => concerns(l, e)))
        t.doubts.push(`testo convertito dell'art. ${l.edit.article}: ${l.doubts[0] ?? 'modifica non applicata'}`);
      t.doubts = [...new Set(t.doubts)]; out.push(t); continue;
    }
    for (const l of unsure) if ([...t.was, ...t.now].some(e => concerns(l, e))) for (const d of l.doubts) t.doubts.push(`testo convertito dell'art. ${l.edit.article}: ${d}`);
    t.doubts = [...new Set(t.doubts)];
    out.push(t);
  }
  return out;
}

const parts = (a: Article) => {
  const seen = new Map<string, number>();
  return a.nodes.map(n => { const k = n.kind === 'rubric' ? 'rubric' : n.num || 'plain', i = seen.get(k) ?? 0; seen.set(k, i + 1); return { key: `${k}#${i}`, n, text: linesOf([n]).join(' ') }; });
};
/**
 * Carry the changes of a conversion into the article as it stood the day before.
 * `own` is the article with the decree-law's first edits, `mine` with the converted
 * ones, `now` the article in force. Paragraph by paragraph, and word by word in
 * one that differs from all: what others wrote in between stays. Says what could
 * not be kept, because both changed the same words.
 */
export function carry(own: Article, now: Article, mine: Article): { article: Article; clash: string[]; /** Paragraphs that the conversion changes. */ changed: Set<string> } {
  const o = parts(own), n = parts(now), m = parts(mine), find = (x: typeof o, k: string) => x.find(p => p.key === k);
  const out: Node[] = [], clash: string[] = [], changed = new Set<string>(), order = n.map(p => p.key);
  for (const [i, p] of m.entries()) if (!order.includes(p.key)) { const prev = i ? order.indexOf(m[i - 1]!.key) : -1; order.splice(prev + 1, 0, p.key); }
  const name = (k: string) => k.replace(/#0$/, '').replace(/^rubric.*/, 'rubrica').replace(/^plain.*/, 'comma non numerato').replace(/^(?=\d)/, 'comma ');
  for (const k of order) {
    const a = find(o, k), b = find(n, k), c = find(m, k);
    if (a?.text !== c?.text) changed.add(k.split('#')[0]!);
    if (a?.text === c?.text || b?.text === c?.text) { if (b) out.push(clone(b.n)); continue; }
    if (a?.text === b?.text || !b && !a) { if (c) out.push(clone(c.n)); continue; }
    if (!a || !b || !c) {
      if (c) out.push(clone(c.n));
      // Only spelling differs from what the conversion takes away: nothing is lost.
      if (!(a && b && bareText(a.text) === bareText(b.text))) clash.push(name(k));
      continue;
    }
    const r = merge(a.text, c.text, b.text);
    if (r.clash.length) clash.push(`${name(k)}: «${r.clash[0]!.slice(0, 60)}»`);
    if (r.text === c.text) out.push(clone(c.n));
    else { const label = c.n.label && r.text.startsWith(c.n.label) ? c.n.label : ''; out.push({ ...clone(c.n), label, text: r.text.slice(label.length).trim(), kids: [], tail: '' }); }
  }
  return { article: { ...clone(mine), nodes: out }, clash, changed };
}
const bareText = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
/** The same, or nothing when the two changes meet. */
export function replay(own: Article, now: Article, mine: Article): Article | undefined {
  const r = carry(own, now, mine);
  return r.clash.length ? undefined : r.article;
}

/** A new unit right after a closing mark: the quotation was closed too soon. */
const GOES_ON = new RegExp(`^\\s*[.;]?\\s*(?:\\d+(?:-(?:${LATIN}))?(?:\\.\\d+)*[.)]|[a-z]{1,2}(?:-(?:${LATIN}))?\\))\\s`);
const NEXT_PAR = new RegExp(`^\\s*(?:\\.?\\s*Art\\. ?\\d+-(?:${LATIN}) ?\\(|\\.?\\s*\\d+(?:-(?:${LATIN}))?\\. [A-ZÈ]|[;.]?\\n[a-z]{1,2}(?:-(?:${LATIN}))?\\) )`);
/** `marks` holds the pair of quotation marks around each quote. */
interface Masked { text: string; quotes: string[]; broken: boolean; marks: [string, string][]; /** Quotes whose end was moved. */ fixed: Set<number> }
/**
 * Annexes are one run-on paragraph with whole articles inside «...», quoted law
 * and all. Only the outer marks count here; an act's own text is read by quotes.ts.
 */
function mask(src: string, annex = false): Masked {
  const m = scan(src, annex);
  if (!m.broken || !m.fixed.size) return m;
  // Closed too soon and never again: the last mark of the instruction closes it, if nothing else begins in between.
  const last = m.quotes.length - 1, q = m.quotes[last]!;
  if (m.fixed.has(last) && /[»"]\s*\.?\s*$/.test(q) && !CHUNK.test(q)) { m.quotes[last] = q.replace(/»?\s*\.?\s*$/, ''); m.marks[last] = ['«', '»']; return { ...m, broken: false }; }
  return scan(src, false);
}
/** `patient`, for an annex, where no paragraph stands outside the quotes: a new paragraph right after a closing mark means that the new article or comma goes on. */
function scan(src: string, patient: boolean): Masked {
  const quotes: string[] = [], marks: [string, string][] = [], fixed = new Set<number>();
  let out = '', buf = '', depth = 0, broken = false, after = 0;
  const guill = src.includes('«');
  const open = guill ? '«' : src.includes('“') ? '“' : '"';
  const close = guill ? '»' : src.includes('“') ? '”' : '"';
  const own = guill || open !== '"' ? undefined : pairs(src);
  // Converted decree-laws mix «...» and "...": outside «» the straight marks quote too, if they pair up.
  const mixed = guill && straightOutside(src);
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (mixed && !depth && c === '"') {
      const j = src.indexOf('"', i + 1);
      quotes.push(src.slice(i + 1, j)); marks.push(['"', '"']); out += Q(quotes.length - 1); i = j; continue;
    }
    if (own && c === '"' && own.has(i)) {
      const j = own.get(i)!;
      quotes.push(src.slice(i + 1, j)); marks.push(['"', '"']); out += Q(quotes.length - 1); i = j; continue;
    }
    if (open === close && c === open) {
      if (depth) { depth = 0; quotes.push(buf); marks.push([open, close]); out += Q(quotes.length - 1); buf = ''; } else depth = 1;
    } else if (c === open) { if (depth++) buf += c; }
    else if (c === close && depth) {
      if (patient && guill && depth === 1 && /^\s*(?:Art\. ?\d|\d+(?:-\w+)?\. )/.test(buf) && NEXT_PAR.test(src.slice(i + 1, i + 40))) { fixed.add(quotes.length); if (!/^\s*\.?\s*Art/.test(src.slice(i + 1, i + 9))) buf += c; }
      else if (--depth) buf += c; else { quotes.push(buf); marks.push([open, close]); out += Q(quotes.length - 1); buf = ''; after = out.length; }
    } else if (guill && c === close && quotes.length) {
      // A closing mark with no opening one.
      const last = quotes.length - 1, rest = out.slice(after), lead = /^.*seguent[ei](?: \w+)?:\s*(?=[^:;]+$)/s.exec(rest);
      if (GOES_ON.test(rest)) { quotes[last] += close + rest; out = out.slice(0, after); fixed.add(last); }
      else if (lead) { quotes.push(rest.slice(lead[0].length)); marks.push([open, close]); fixed.add(last + 1); out = out.slice(0, after + lead[0].length) + Q(last + 1); after = out.length; }
      else out += c;
    } else if (depth) buf += c; else out += c;
  }
  if (depth) { broken = true; quotes.push(buf); marks.push([open, '']); out += Q(quotes.length - 1); }
  return { text: out, quotes: quotes.map(q => q.trim()), broken, marks, fixed };
}
/** Straight marks matched by what touches them, so that a quotation may hold another. Nothing when they do not match up. */
function pairs(src: string): Map<number, number> | undefined {
  const out = new Map<number, number>(), stack: number[] = [];
  for (let i = src.indexOf('"'); i >= 0; i = src.indexOf('"', i + 1)) {
    const opens = !i || /[\s(:'\u2060]/.test(src[i - 1]!), closes = i === src.length - 1 || /[\s;:,.)']/.test(src[i + 1]!);
    if (opens !== closes ? opens : !stack.length) { stack.push(i); continue; }
    const from = stack.pop(); if (from === undefined) return undefined;
    if (!stack.length) out.set(from, i);
  }
  return stack.length ? undefined : out;
}
function straightOutside(src: string): boolean {
  let depth = 0, n = 0;
  for (const c of src) if (c === '«') { if (n % 2) return false; depth++; } else if (c === '»') { if (n % 2) return false; depth = Math.max(0, depth - 1); } else if (c === '"' && !depth) n++;
  return n > 0 && n % 2 === 0;
}
