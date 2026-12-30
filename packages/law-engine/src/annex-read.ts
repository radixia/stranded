import { AID, docWord, findAnnex, HEADING, isAnnexKey, normId, sameBook, segments, TABLE, type Slot } from './annex.ts';
import { Citations, refOf, type ActRef } from './cite.ts';
import { clauseDate } from './dates.ts';
import { REFERS, RULES, UNIT, UNREAD } from './annex-rules.ts';
import type { Edit, Op, Step } from './directives.ts';
import { LATIN, type Act, type Article, type Node } from './model.ts';
import { closed, mask, QRE } from './quotes.ts';
import { buildTree } from './structure.ts';

/**
 * Reads the instructions that change an annex, a table or a schedule.
 * It walks the act on its own, beside the general reader: `mergeAnnex` then
 * puts each instruction it understood in the place of the general reading.
 */
const ORD_F: Record<string, string> = { prima: 'i', seconda: 'ii', terza: 'iii', quarta: 'iv', quinta: 'v', sesta: 'vi', settima: 'vii', ottava: 'viii', nona: 'ix', decima: 'x' };
const PER: Record<string, string> = { primo: '#1', secondo: '#2', terzo: '#3', quarto: '#4', quinto: '#5', sesto: '#6', settimo: '#7', ottavo: '#8', nono: '#9', decimo: '#10', ultimo: '#-1', penultimo: '#-2' };
const PN = `\\d+(?:\\.\\d+)*(?:[ .-]?(?:${LATIN})(?!\\w))?(?:\\.\\d+)*(?!\\w)`;
const LN = `[a-z]{1,2}(?:[ -](?:${LATIN}))?(?:\\.\\d+)?`;
const SEP = `(?:, nonche' |, | e | ed )(?:(?:il |la |i |le |lo |l'|al |alla |ai |alle |all'))?`;
const LIST = (x: string) => `${x}(?:${SEP}${x})*`;
const DOCS = `[Aa]llegat[oi]|ALLEGATO|[Tt]abell[ae]|TABELLA|[Tt]ariffa|[Ee]lenc[oi]|[Aa]nness[oi]|[Aa]ppendice|[Pp]rospett[oi]|[Qq]uadr[oi]`;
const LOC = new RegExp([
  `(?<doc>${DOCS})(?:,? (?:n\\. ?)?(?<docn>${LIST(AID)}))?(?![\\w])`,
  `(?<part>[Pp]art[ei]|PARTE) (?<partn>${LIST(`(?:${AID}|${Object.keys(ORD_F).join('|')})`)})(?![\\w])`,
  `(?<sec>[Ss]ezion[ei]|SEZIONE) (?<secn>${LIST(`(?:${AID}|${Object.keys(ORD_F).join('|')})`)})(?![\\w])`,
  `(?<tit>[Tt]itolo) (?<titn>${AID})(?![\\w])`,
  `(?<pt>[Pp]unt[oi]|[Nn]umer[oi]|[Pp]aragraf[oi]|[Vv]oc[ei]|(?<=\\b(?:al|il|del|nel|dal|dopo il) )n\\.) ?(?<ptn>${LIST(`${PN}\\)?`)})`,
  `(?<let>[Ll]etter[ae]) (?<letn>${LIST(`${LN}\\)`)})`,
  `(?<note>[Nn]ot[ae]) (?<noten>${LIST(`\\(?(?:\\d+|\\*+|[IVX]+)(?:[ -]?(?:${LATIN}))?\\)?`)})`,
  `(?<pern>${LIST(`(?:${Object.keys(PER).join('|')})`)}) (?<per>period[oi])`,
  `(?<col>colonn[ae])(?: \\w+)?`, `(?<row>rig(?:o|a|he|hi))(?: \\w+)?`, `(?<ali>alinea)`,
  `(?<art>[Aa]rticol[oi]|artt?\\.) (?<artn>\\d+(?:-(?:${LATIN}))?)`,
].join('|'), 'g');

interface Loc { kind: Slot['kind'] | 'doc' | 'article'; nums: string[]; word: string; at: number; end: number }
const cut = (s: string) => s.split(new RegExp(SEP)).filter(Boolean);
const SING: [RegExp, string][] = [[/^punt/i, 'punto'], [/^(?:numer|n\.)/i, 'numero'], [/^voc/i, 'voce'], [/^paragraf/i, 'paragrafo'], [/^letter/i, 'lettera'], [/^not/i, 'nota'], [/^part/i, 'parte'], [/^sezion/i, 'sezione'], [/^tabell/i, 'tabella']];
const single = (w: string) => SING.find(([re]) => re.test(w))?.[1] ?? docWord(w);

/** A document named without a number counts only where the words show it is the annex of an act. */
const BARE_BEFORE = /(?:all'|nell'|dell'|\bl'|dall'|\balla |\bnella |\bdella |\bla |(?:medesim|citat|predett|stess)[oa] )$/i;
const BARE_AFTER = /^(?:,? (?:allegat[ao]|anness[ao]|di cui) | (?:al|alla|del|della|dello) (?:(?:medesim|citat|predett|stess|richiamat)[oa] )?(?:decreto|legge|testo unico|regolamento|codice|d\.|l\.)|\s*[,;:]|\s*$| (?:e'|è|sono) )/i;

export function locs(t: string): Loc[] {
  const out: Loc[] = [];
  let skipped = -1;
  for (const m of t.matchAll(LOC)) {
    const g = m.groups!, at = m.index, end = at + m[0].length, before = t.slice(0, at);
    if (/[\p{L}\d'-]$/u.test(before) && !/'$/.test(before)) continue;
    const push = (kind: Loc['kind'], nums: string[], word: string) => out.push({ kind, nums, word: single(word), at, end });
    // "della tariffa, parte I, di cui all'allegato A": the second name is the one the annex is filed under.
    const box = out.findLast(f => f.kind === 'doc');
    if (g.doc && g.docn && box && !box.nums[0] && /^(?:, part[ei] [^,]{1,12})?,? di cui all'$/.test(t.slice(box.end, at))) {
      box.nums = [normId(g.docn)]; box.word = single(g.doc); continue;
    }
    // "delle norme di attuazione, di cui all'allegato 2": the annex that holds them, not a reference.
    const holds = !!g.doc && /(?:norme|disposizioni|codice|regolamento|testo unico|tariffa)\b[^;.]{0,60}?,? di cui all[a']? ?$/i.test(before);
    if (!holds && REFERS.test(before) || skipped >= 0 && /^,? ?(?:(?:del|della|dell'|dei|al|alla|all'|e) ?)?$/.test(t.slice(skipped, at))) { skipped = end; continue; }
    skipped = -1;
    if (g.doc) {
      const after = t.slice(end);
      if (!g.docn && (!BARE_BEFORE.test(before) || !BARE_AFTER.test(after) || /^(?:elenc|quadr|prospett)/i.test(g.doc))) continue;
      push('doc', g.docn ? cut(g.docn).map(normId) : [''], g.doc);
    } else if (g.part) push('part', cut(g.partn!).map(x => ORD_F[x] ?? normId(x)), g.part);
    else if (g.sec) push('section', cut(g.secn!).map(x => ORD_F[x] ?? normId(x)), g.sec);
    else if (g.tit) push('title', [normId(g.titn!)], g.tit);
    else if (g.pt) push('point', cut(g.ptn!).map(x => normId(x.replace(/\)$/, ''))), g.pt);
    else if (g.let) push('letter', cut(g.letn!).map(x => normId(x.replace(/\)$/, ''))), g.let);
    else if (g.note) push('note', cut(g.noten!).map(x => normId(x.replace(/[()]/g, ''))), g.note);
    else if (g.per) push('period', cut(g.pern!).map(x => PER[x.trim()] ?? '#1'), 'periodo');
    else if (g.col) push('column', [''], 'colonna');
    else if (g.row) push('line', [''], 'riga');
    else if (g.ali) push('alinea', [''], 'alinea');
    else if (g.art) push('article', [normId(g.artn!)], 'articolo');
  }
  return out;
}

const RANK: Record<Loc['kind'], number> = { doc: 2, title: 3, part: 3, section: 4, table: 5, article: 5, point: 6, note: 6, line: 6, column: 6, hint: 6, letter: 7, alinea: 8, period: 9 };

export interface Spot { outer: string[]; doc?: string; article?: string; inner: Slot[]; many?: Loc }
const INSIDE = /^(?:tabella|quadro|elenco|prospetto)$/;
/**
 * Join the places a clause names to those above it. "al punto 8 dell'allegato
 * IV" climbs, "all'allegato IV, punto 8" goes down: the link word tells which.
 */
export function join(base: Spot, found: Loc[], t: string): Spot {
  if (!found.length) return base;
  const chain: Loc[] = [];
  found.forEach((f, i) => {
    const prev = found[i - 1];
    if (!prev) { chain.push(f); return; }
    const link = t.slice(prev.end, f.at), wide = f.kind === 'part' || f.kind === 'section' || f.kind === 'title';
    const up = /(?:^|[ ,)])(?:del|della|dello|dell'|dei|degli|delle|nel|nell'|nella) ?(?:(?:medesim|citat|predett|stess)[oa] )?$/.test(link) && RANK[f.kind] < 6 && (RANK[f.kind] < RANK[prev.kind] || wide && link.length < 24)
      || /^\)? (?:al|alla|all'|allo) ?$/.test(link) && RANK[f.kind] < 6
      // "all'articolo 1 delle norme di attuazione, di cui all'allegato 2"
      || f.kind === 'doc' && /\bdel(?:le|la|lo|l')? ?(?:norme|disposizioni|codice|regolamento|testo unico|tariffa)\b[^;.]{0,60}?,? di cui all[a']? ?$/i.test(link)
      // "il quadro X della tabella 2": the table is the annex, the other a part of it.
      || f.kind === 'doc' && prev.kind === 'doc' && INSIDE.test(prev.word) && f.word !== prev.word && /^ (?:del|della|dell') ?$/.test(link)
      || /^\)?, ?$/.test(link) && wide && prev.kind !== 'doc' && prev.kind !== 'article' && RANK[f.kind] < RANK[prev.kind];
    if (!up) { chain.push(f); return; }
    let j = chain.indexOf(prev);
    while (j > 0 && RANK[chain[j - 1]!.kind] > RANK[f.kind]) j--;
    chain.splice(j, 0, f);
  });
  let s: Spot = { outer: [...base.outer], doc: base.doc, article: base.article, inner: [...base.inner] };
  let docAt = chain.findIndex(f => f.kind === 'doc'), deep = false;
  // "i quadri I e II" under a table already named are parts of it, not annexes.
  if (docAt >= 0 && base.doc && INSIDE.test(chain[docAt]!.word) && !base.doc.startsWith(chain[docAt]!.word) && !chain.slice(0, docAt).some(x => x.kind === 'part')) docAt = -1;
  chain.forEach((f, i) => {
    if (f.kind === 'doc' && i === docAt) {
      s = { outer: i || !base.doc ? s.outer : [], doc: f.nums[0] ? `${f.word}-${f.nums[0]}` : f.word, inner: [], ...(f.nums.length > 1 ? { many: f } : {}) };
      return;
    }
    if (f.kind === 'article') { s = { ...s, article: f.nums[0], inner: [], ...(docAt < 0 && !base.doc ? { doc: undefined } : {}) }; return; }
    if ((f.kind === 'part' || f.kind === 'title') && (docAt > i || docAt < 0 && !s.doc)) {
      s = { outer: [...s.outer.filter(o => !o.startsWith(f.word)), `${f.word}-${f.nums[0]}`], doc: undefined, inner: [] };
      return;
    }
    const g: Loc = f.kind === 'doc' ? { ...f, kind: 'table' } : f;
    s.inner = [...s.inner.filter(p => deep ? p.kind !== g.kind : RANK[p.kind] < RANK[g.kind]), { kind: g.kind as Slot['kind'], num: g.nums[0]!, word: g.word }];
    s.many = g.nums.length > 1 ? g : undefined; deep = true;
  });
  return s;
}

const units2 = () => `(?:punt[oi]|voc[ei]|not[ae]|sezion[ei]|part[ei]|righ?[aeoi]|tabell[ae]|${UNIT.slice(3)}`;
const VERB = `(?:e'|è|sono) (?:integralmente |interamente )?`;
const rx = (s: string) => new RegExp(s.replaceAll('%Q', QRE), 'i');
/** The general rules, taught the names annexes give their units, after a few of our own. */
let rules: typeof RULES | undefined; // built on first use: the general reader imports this file
const mine = () => rules ??= [
  [rx(`(?:(?:e'|è|sono) )?(?:aggiunt|inserit)[aeio],?(?: (?:in fine|infine),?)? (?:l[ae]|il|i|gli|l') ?seguent[ei] (?:punt[oi]|voc[ei]|not[ae])(?: \\S{1,12})?:? ?%Q`),
    (m, q) => ({ t: 'insertUnit', kind: 'number', where: 'end', text: q(m[1]) })],
  ...RULES.map(([re, f]) => [new RegExp(re.source.replaceAll(UNIT, units2()), 'i'), f] as (typeof RULES)[number]),
];
const DOCREF = `(?:${DOCS})`;
const DAL = `(?:da|dal|dalla|dallo|dall'|dagli|dalle|dai|con|con la|con l'|con il)`;
const OWN = rx(`(?:l'|la |il |lo |gli |le |i )?(?:${DOCREF})([^\u27e6;]{0,260}?),? (?:e'|è|sono)(?: integralmente| interamente|, [^,;]{0,40},)? sostituit[aeio],? (?:integralmente )?${DAL} ?(?:quell[aoie] |corrispondent[ei] )?([^\u27e6;]{0,60}?(?:${DOCREF})(?: n\\. ?\\d+)?[^\u27e6;.]{0,120}?(?:present[ei]|anness[aoie]\\b|allegat[aoie]\\b|di cui all'[Aa]llegato (?:${AID}))[^\u27e6;.]{0,40})`);
const NEW = rx(`(?:dopo (?:l'|la |il )(${DOCREF}) ?(?:n\\. ?)?(${AID})?[^\u27e6;]{0,200}?)?,? ?(?:e'|è|sono) (?:aggiunt|inserit)[aeio],?(?: in fine,?)? (?:l'|la |il |i |gli |le )?(?:seguente )?(${DOCREF}) (?:n\\. ?)?(${AID})[^\u27e6;.]{0,30}?(?:di cui|riportat[ao]|contenut[ao]|previst[ao]|allegat[ao]|anness[ao])[^\u27e6;.]{0,20}?(?:all' ?|alla |nell'|nella |al |nel )(${DOCREF})(?: (?:n\\. ?)?(${AID}))?`);
const NEWS = rx(`sono (?:aggiunt|inserit)[aei],?(?: in fine,?)? (?:le |i |gli )?(?:seguenti )?(${DOCREF}) (${LIST(`${AID}(?!\\w)`)}),? (?:di cui|riportat[aei]|contenut[aei]|allegat[aei]|anness[aei]) (?:agli |alle |ai |negli |nelle )(${DOCREF}) (${LIST(`${AID}(?!\\w)`)})`);
const NEWQ = rx(`(?:dopo (?:l'|la |il )(${DOCREF}) ?(?:n\\. ?)?(${AID})?[^\u27e6;]{0,200}?),? ?(?:e'|è|sono) (?:aggiunt|inserit)[aeio],? (?:il|la|l'|i|le) ?seguent[ei](?: ${DOCREF})?:? ?%Q`);
const QUOTED = rx(`(?:l'|la |il )?(${DOCREF})[^\u27e6;]{0,260}?,? ${VERB}sostituit[aeio],? (?:dal|dalla|dai|dalle)l?a?(?: seguent[ei])?[:.]? ?%Q`);
const DROP = new RegExp(`(?:l'|la |il |gli |le |i )?(?:${DOCREF})[^\u27e6;]{0,260}? ${VERB}(?:abrogat|soppress)[aeio]`, 'i');

/** A text that names what the items under it change. An act cited in any other text is only a reference. */
const HEADER = /(?:modific|integrazion|variazion|abrogat|soppress|sostituit|inserit|aggiunt)[^.]*:?\s*$|^(?:all'|allo |alla |alle |agli |al |ai |nel|l'|la |il |le |i ).{0,400}:\s*$/i;

const CHANGED = /(?:e'|è|sono)(?: \w+mente| altresi'|,[^,]{0,60},)? (?:incrementat|aumentat|ridott|rideterminat|ridefinit|adeguat|aggiornat|modificat|integrat|sostituit|inserit|aggiunt|soppress)[aeio](?!\w)/i;

interface Ctx { target?: ActRef; spot: Spot; repeal?: 'abrogato' | 'soppresso'; effective?: string }
/** Where the reader found an annex: the instruction, and the edits it gives. */
export interface AnnexReading { edits: Edit[]; /** Instructions of a numbered article inside an annex, with the annex's name. */ books: { clause: string; doc: string; note: boolean }[]; claimed: { article: string; text: string }[] }

export function readAnnexes(act: Act): AnnexReading {
  const r: AnnexReading = { edits: [], books: [], claimed: [] };
  const cites = new Citations();
  for (const a of act.articles) if (!a.annex) readOne(act, a, cites, r);
  return r;
}
const locsOwn = (t: string): Loc[] => [...t.matchAll(LOC)].filter(m => m.groups!.doc && m.groups!.docn).map(m => ({ kind: 'doc', nums: cut(m.groups!.docn!).map(normId), word: single(m.groups!.doc!), at: m.index, end: m.index + m[0].length }));
const IMAGE = /^\W*(?:Parte di provvedimento in formato grafico|Parte del provvedimento in formato grafico)\W*$/i;
/**
 * The text of a new annex as the amending act prints it in one of its own.
 * Above it stand the title of the amending act's annex and, at times, a line
 * saying what it replaces; when the new text is in quotes, only that counts.
 */
export function ownAnnex(act: Act, names: string, wanted = ''): { raw?: string[]; doubts: string[] } {
  const refs = locsOwn(names).map(l => `${l.word}-${l.nums[0]}`), docs = act.articles.filter(a => a.annex && !/^\d/.test(a.id));
  const box = [...refs].reverse().map(r => findAnnex(act.articles, r, [], false).article).find(a => a) ?? (docs.length === 1 ? docs[0] : undefined);
  const head = (l: string, r: string) => new RegExp(`^\\W*(?:${DOCS})`).test(l) && segments(HEADING.exec(l)?.[0] ?? '').includes(r);
  const holder = box ?? docs.find(d => d.raw.some(l => refs.some(r => head(l, r))));
  if (!holder) return { doubts: ['testo del nuovo allegato non trovato nell\'atto'] };
  let raw = holder.raw.filter(l => l.trim());
  const body = raw.join('\n'), doubts: string[] = [];
  const open = new RegExp(`[«"“]\\s*(?=(?:${DOCS})\\b)`).exec(body.slice(0, 600));
  if (open) {
    const inside = body.slice(open.index + open[0].length), end = Math.max(inside.lastIndexOf('»'), inside.lastIndexOf('”'), open[0][0] === '"' ? inside.lastIndexOf('"') : -1);
    if (end < 0) doubts.push('virgolette del nuovo allegato non chiuse');
    if (end >= 0 && /^\s*\.\s*$/.test(inside.slice(end + 1)) && !/[.;:]\s*$/.test(inside.slice(0, end))) doubts.push('punto finale fuori dalle virgolette: non e\' certo che sia dell\'allegato');
    // Text after the last closing mark belongs to the annex too: the mark closes something else, or is out of place.
    const out = end >= 0 && inside.slice(end + 1).replace(/[\s.;»”"]/g, '').length > 3;
    if (out) doubts.push('virgolette del nuovo allegato chiuse prima della fine');
    raw = (end < 0 || out ? inside : inside.slice(0, end)).split('\n');
  } else {
    // "Allegato 2 (articolo 23, comma 8) Allegato 1 (articolo 1, comma 1)": the title of the annex replaced follows the act's own.
    const [w = '', ...n] = wanted.split('-'), twin = wanted && wanted !== holder.id ? new RegExp(`(?<=\\)|\\n|[.]) ?${w[0]?.toUpperCase()}${w.slice(1)} ${n.join('[ -]')}(?![\\w-])`, 'i').exec(body.slice(0, 400)) : null;
    if (twin && twin.index > 0) raw = body.slice(twin.index).trim().split('\n');
    // "tabella A di cui all'allegato 3": the table wanted is inside the annex named last.
    const from = twin ? undefined : refs.map(r => raw.findIndex((l, i) => (i > 0 || holder.id !== r) && head(l, r))).find(i => i >= 0);
    if (from !== undefined && from >= 0) {
      const kind = /^\W*([\p{L}]+)/u.exec(raw[from]!)![1]!, next = raw.findIndex((l, i) => i > from && new RegExp(`^\\W*${kind} (?:${AID})\\b`).test(l));
      raw = raw.slice(from, next < 0 ? undefined : next);
    } else if (!twin && refs[0] !== holder.id || /^\W*(?:sostituisce|aggiunge|modifica)/i.test(raw[1] ?? '')) doubts.push('intestazione del nuovo allegato da controllare');
    if (/^\W*[»"]\W*$/.test(raw[raw.length - 1]!)) raw = raw.slice(0, -1);
  }
  raw = raw.map(l => l.trim()).filter(Boolean);
  if (raw.some(l => IMAGE.test(l))) return { doubts: ['il nuovo allegato e\' pubblicato come immagine: testo da inserire a mano'] };
  if (holder.tables || raw.some(l => TABLE.test(l))) doubts.push('il nuovo allegato contiene tabelle: impaginazione da controllare');
  return raw.length ? { raw, doubts } : { doubts: ['testo del nuovo allegato non trovato nell\'atto'] };
}

function readOne(act: Act, art: Article, cites: Citations, out: AnnexReading) {
  const m = mask(art.raw.join('\n'));
  const show = (s: string) => s.replace(new RegExp(QRE, 'g'), (_, i: string) => `«${m.quotes[+i]}»`);
  const q = (i?: string) => m.quotes[+i!] ?? '';
  /** Text of an annex of this act, from the names an instruction gives it ("dalla tabella A di cui all'allegato 3"). */
  const own = (names: string, wanted?: string): { raw?: string[]; doubts: string[] } => ownAnnex(act, names, wanted);
  const push = (path: string, clause: string, c: Ctx, op: Op | undefined, extra: string[] = [], spot = c.spot) => {
    const key = [...spot.outer, spot.doc].filter(Boolean).join('/');
    const doubts = [...([...clause.matchAll(new RegExp(QRE, 'g'))].some(x => m.bad.has(+x[1]!)) ? ['virgolette non bilanciate'] : []), ...extra, ...(c.target ? [] : ['atto da modificare non identificato'])];
    out.edits.push({ id: `${art.id}:a${out.edits.length + 1}`, from: { article: art.id, path }, clause: show(clause.trim()),
      target: c.target && { urn: c.target.urn, annex: '' }, article: key, path: [], place: spot.inner, op, effective: c.effective, doubts });
    out.claimed.push({ article: art.id, text: show(clause.trim()) });
  };
  /** The act a text names as the one to change, passing over the present one and references. */
  const act0 = (t: string, from: Loc[]) => {
    const as = cites.all(t).filter(a => !/(?:convertit[oa],? con modificazioni,? dalla|come modificat[oa] (?:dal|dalla)|ai sensi (?:del|della)) $/i.test(t.slice(0, a.at)));
    const d = from.find(f => f.kind === 'doc' || f.kind === 'part');
    return (d && as.find(a => a.at > d.at && /(?:al|alla|allo|del|della|dell'|all'|di cui al|di cui alla|codice|citato|medesimo|predetto|legge|decreto)[^.;:]*$/i.test(t.slice(d.at, a.at)))) ?? as[0];
  };
  const step = (c: Ctx, t: string): Ctx => {
    const f = locs(t), a = act0(t, f);
    const base: Ctx = a ? { target: refOf(a), spot: { outer: [], inner: [] }, repeal: c.repeal, effective: c.effective } : c;
    return { ...base, spot: join(base.spot, f, t), effective: clauseDate(t) ?? c.effective };
  };
  const places = (l: Loc[]): Slot[] => {
    if (!l.length) return [];
    const d = l.reduce((a, b) => RANK[b.kind] > RANK[a.kind] ? b : a);
    if (d.kind === 'article' || d.kind === 'doc' && !INSIDE.test(d.word)) return [];
    return d.nums.map(num => ({ kind: d.kind === 'doc' ? 'table' : d.kind as Slot['kind'], num, word: d.word }));
  };
  const units = (s: string): Step[] => places(locs(s)).map(place => ({ kind: place.kind === 'period' ? 'period' : place.kind === 'letter' ? 'letter' : place.kind === 'alinea' ? 'alinea' : 'number', num: place.num, place }));

  const whole = (all: string, ctx: Ctx, path: string): boolean => {
    // Only the sentence that orders the change: what comes before it can speak of other annexes.
    let t = all, x: RegExpExecArray | null;
    const exec = (re: RegExp) => {
      const y = re.exec(all);
      if (!y) return null;
      const verb = y.index + y[0].search(/(?:e'|è|sono) /);
      t = all.slice(Math.max(0, ...[...all.matchAll(/(?<!\b(?:n|art|artt|lett|co|nn|d|l|r|lgs|p))[.;] (?=[A-Z]|\d+(?:\.\d+)*\. )/gi)].map(m => m.index + 2).filter(i => i < verb)));
      return re.exec(t);
    };
    const at = (re: RegExp) => step(ctx, t.slice(0, x!.index + x![0].search(re)));
    const said = () => t.slice(0, x!.index + x![0].length);
    /** An act that drops its own annex when a later rule comes is not amending another act. */
    const self = (c: Ctx) => !c.target && !/decreto|legge|regolamento/i.test(said().replace(/presente (?:decreto|legge|regolamento)/gi, ''));
    if ((x = exec(OWN))) {
      const c = at(/,? (?:e'|è|sono) (?:integralmente |interamente |, )?sostituit/i);
      if (!c.spot.doc || c.spot.article || self(c)) return false;
      const names = locsOwn(x[2]!), many = c.spot.many, last = c.spot.inner[c.spot.inner.length - 1];
      // One new text for each old one, in the same order.
      const nums = many?.nums ?? [undefined];
      nums.forEach((d, i) => {
        const g = nums.length === 1 ? own(x![2]!, c.spot.doc) : names[0]?.nums.length === nums.length ? own(`${names[0].word} ${names[0].nums[i]}${x![2]!.slice(names[0].end)}`) : { doubts: ['piu\' allegati sostituiti da un solo testo: associazione non certa'] };
        const spot: Spot = d ? many!.kind === 'doc' ? { ...c.spot, doc: `${many!.word}-${d}` } : { ...c.spot, inner: c.spot.inner.map(p => p.kind === many!.kind ? { ...p, num: d } : p) } : c.spot;
        const op: Op | undefined = !g.raw ? undefined : last ? { t: 'replaceUnit', units: [{ kind: 'number', num: last.num, place: spot.inner[spot.inner.length - 1]! }], text: g.raw.join('\n') } : { t: 'setAnnex', raw: g.raw };
        push(path, said(), c, op, g.doubts, last ? { ...spot, inner: spot.inner.slice(0, -1) } : spot);
      });
      return true;
    }
    if ((x = exec(NEW))) {
      const c = at(/(?:e'|è|sono) (?:aggiunt|inserit)/i);
      if (c.spot.inner.length || self(c)) return false;
      const g = own(x[0].slice(x[0].search(/(?:di cui|riportat[ao]|contenut[ao]|previst[ao]|allegat[ao]|anness[ao]) (?:all'|alla |nell'|nella |al |nel )/i)));
      push(path, said(), c, g.raw && { t: 'setAnnex', raw: g.raw }, g.doubts, { outer: c.spot.outer, doc: `${docWord(x[3]!)}-${normId(x[4]!)}`, inner: [] });
      return true;
    }
    if ((x = exec(NEWS))) {
      const c = at(/sono (?:aggiunt|inserit)/i), names = cut(x[2]!), from = cut(x[4]!);
      if (names.length < 2 || names.length !== from.length || c.spot.inner.length || self(c)) return false;
      names.forEach((d, i) => {
        const g = own(`${x![3]} ${from[i]}`, `${docWord(x![1]!)}-${normId(d)}`);
        push(path, said(), c, g.raw && { t: 'setAnnex', raw: g.raw }, g.doubts, { outer: c.spot.outer, doc: `${docWord(x![1]!)}-${normId(d)}`, inner: [] });
      });
      return true;
    }
    if ((x = exec(NEWQ))) {
      const c = at(/(?:e'|è|sono) (?:aggiunt|inserit)/i), raw = closed(q(x[3])).split('\n'), name = segments(raw[0]!.slice(0, 60));
      if (c.spot.inner.length || !name.length || !isAnnexKey(name[0]!) || !new RegExp(`^\\W*(?:${DOCS})`).test(raw[0]!)) return false;
      push(path, said(), c, { t: 'setAnnex', raw }, [], { outer: c.spot.outer, doc: name[name.length - 1]!, inner: [] });
      return true;
    }
    for (const [re, kind] of [[QUOTED, 'set'], [DROP, 'drop']] as const) if ((x = exec(re))) {
      const c = at(/,? (?:e'|è|sono) /i);
      if (!c.spot.doc || c.spot.article || c.spot.inner.length) continue;
      // "Le disposizioni elencate nell'allegato 1 sono abrogate": not the annex.
      if (kind === 'drop' && /(?:disposizion|norm|provvediment|att)[ei] (?:\p{L}+ )?(?:di cui|elencat|indicat|riportat|contenut)[^.;:]*$/iu.test(t.slice(0, x.index + 1))) continue;
      if (self(c)) {
        // "l'allegato I.2 e' abrogato a decorrere da ...": the act's own annex; the acts cited after it are not repealed.
        if (kind === 'drop') out.claimed.push({ article: art.id, text: show(t.trim()) });
        continue;
      }
      for (const d of c.spot.many?.nums ?? [undefined]) push(path, said(), c, kind === 'set' ? { t: 'setAnnex', raw: closed(q(x[2])).split('\n') } : { t: 'repealAct' }, [], d ? { ...c.spot, doc: `${c.spot.many!.word}-${d}` } : c.spot);
      return true;
    }
    return false;
  };

  /** A sentence that changes an annex without giving its new text, or in words no rule reads, is handed to a person. */
  const unsaid = (all: string, ctx: Ctx, path: string) => {
    if (out.edits.some(e => e.from.article === art.id && show(all).includes(e.clause))) return;
    for (const part of all.split(/(?<!\b(?:n|art|artt|lett|co|nn|d|l|r|lgs|p))[.;] (?=[A-Z])/i)) {
      // "la dotazione di cui alla tabella A e' incrementata": here the table is what changes, not a reference.
      const s = /incrementat|aumentat|ridott|rideterminat/i.test(part) ? part.replace(/(dotazion[ei] organic(?:a|he)\b[^,.;]{0,80}?) di cui all/i, '$1 dell') : part;
      const v = CHANGED.exec(s), f = v ? locs(s.slice(0, v.index + v[0].length)) : [], d = f.find(x => x.kind === 'doc');
      if (!v || !d || d.at > v.index || !(cites.all(s.slice(d.at, v.index))[0] || ctx.target && /^\W*(?:\w{1,6}[).] )?(?:all'|alla |nell'|nella |l'|la |il |dopo )/i.test(s))) continue;
      const c = step(ctx, s.slice(0, v.index));
      if (!c.spot.doc || c.spot.article || !c.target) continue;
      push(path, part, c, undefined, [/increment|aument|ridott|ridetermin|ridefin|adeguat|aggiornat/i.test(v[0]) ? 'l\'atto dice di quanto cambia l\'allegato, non il nuovo testo: da ricalcolare a mano' : 'istruzione sull\'allegato non compresa']);
      out.claimed.pop();
    }
  };

  const visit = (n: Node, ctx: Ctx, path: string) => {
    const here = `${path}${n.label ? ` ${n.label}` : ''}`.trim();
    cites.learn(n.text);
    const c = n.kind === 'rubric' ? ctx : clause(n.text, ctx, here, n.kids.length > 0);
    for (const k of n.kids) visit(k, c, here);
  };
  const clause = (t: string, ctx: Ctx, path: string, hasKids: boolean): Ctx => {
    if (whole(t, ctx, path)) return ctx;
    let rest = t, cur = ctx, any = false;
    for (;;) {
      let best: { m: RegExpExecArray; op: Op; pre: string } | undefined;
      for (const [re, make] of mine()) {
        const x = re.exec(rest);
        if (!x || best && x.index >= best.m.index) continue;
        const op = make(x, q, { units, pre: rest.slice(0, x.index) });
        if (op) best = { m: x, op, pre: rest.slice(0, x.index) };
      }
      if (!best) break;
      any = true;
      let op = best.op;
      const inner = 'units' in op || op.t === 'insertUnit' ? best.m[0].replace(new RegExp(QRE, 'g'), '') : '';
      // What stands before the action, then what the action itself names above its unit.
      const next = step(cur, best.pre);
      let spot = next.spot;
      if (inner) {
        const l = locs(inner), low = l.length ? Math.max(...l.map(f => RANK[f.kind])) : 0;
        spot = join(spot, l.filter(f => RANK[f.kind] < low), inner);
        const a = cites.all(inner)[0]; if (a) next.target = refOf(a);
        if (l.length) spot = { ...spot, inner: spot.inner.filter(p => RANK[p.kind] < low) };
      }
      const clauseText = best.pre + best.m[0];
      if (spot.doc && spot.article) out.books.push({ clause: show(clauseText.trim()), doc: [...spot.outer, ...spot.inner.filter(p => p.kind === 'part').map(p => `parte-${p.num}`), spot.doc].join('/'), note: spot.inner.some(p => p.kind === 'note') });
      else if (spot.doc && next.target) {
        if (op.t === 'append' && /^\W*(?:\d+(?:\.\d+)*(?:-\w+)?|[a-z]{1,2}(?:-\w+)?)\)\s|^\d+(?:-\w+)?\.\s/.test(op.text)) op = { t: 'insertUnit', kind: 'number', where: 'end', text: op.text };
        const doubts = UNREAD.test(best.pre) ? ['parte dell\'istruzione non letta'] : [];
        // "alla riga «capitano»": the place is told by words of the table, not by a number.
        const told = [...best.pre.matchAll(new RegExp(QRE, 'g'))].map(x => q(x[1]));
        if (told.length || /capovers[oi]|trattin[oi]|declaratoria/i.test(best.pre)) spot = { ...spot, inner: [...spot.inner, ...(told.length ? told : ['']).map(num => ({ kind: 'hint' as const, num, word: 'posizione' }))] };
        const targets = spot.many?.kind === 'doc' ? spot.many.nums.map(d => ({ ...spot, doc: `${spot.many!.word}-${d}` }))
          : spot.many && spot.inner.some(p => p.kind === spot.many!.kind) ? spot.many.nums.map(num => ({ ...spot, inner: spot.inner.map(p => p.kind === spot.many!.kind ? { ...p, num } : p) })) : [spot];
        for (const s of targets) push(path, clauseText, next, op, doubts, s);
      }
      cur = { ...next, spot: { ...spot, many: undefined } };
      rest = rest.slice(best.m.index + best.m[0].length);
    }
    const here = step(cur, any ? '' : rest);
    if (!any && here.spot.doc && !here.spot.article && !hasKids && new RegExp(QRE).test(rest) && /sostituit|inserit|aggiunt|soppress|premess/i.test(rest)) {
      out.edits.push({ id: `${art.id}:a${out.edits.length + 1}`, from: { article: art.id, path }, clause: show(rest.trim()), target: here.target && { urn: here.target.urn, annex: '' },
        article: [...here.spot.outer, here.spot.doc].join('/'), path: [], place: here.spot.inner, effective: here.effective, doubts: ['istruzione sull\'allegato non compresa'] });
      out.claimed.push({ article: art.id, text: show(rest.trim()) });
    }
    if (!any) unsaid(t, ctx, path);
    return hasKids ? any || HEADER.test(t) ? here : ctx : cur;
  };
  for (const n of buildTree(m.text.split('\n'))) visit(n, { spot: { outer: [], inner: [] } }, '');
}

/** Put the annex readings in the place of what the general reader made of the same instructions. */
export function mergeAnnex(act: Act, general: Edit[]): Edit[] {
  // "Il decreto n. 9 e' abrogato. ... Gli uffici istituiti dal decreto n. 9 continuano ad operare": the text may stay published.
  for (const e of general) if (e.op?.t === 'repealAct' && e.target) {
    const num = e.target.urn.split(';').pop()!, from = act.articles.find(a => a.id === e.from.article && !a.annex);
    if (/^\d+$/.test(num) && from?.raw.some(l => new RegExp(`\\bn\\. ?${num}\\b`).test(l) && /\bcontinua(?:no)? ad? (?:applicar|operar|trovare)/.test(l)))
      e.doubts.push('atto abrogato ma richiamato da una norma transitoria: verificare che cosa resta applicabile');
  }
  const r = readAnnexes(act);
  if (!r.edits.length && !r.claimed.length && !r.books.length) return general;
  const same = (a: string, b: string) => a.includes(b) || b.includes(a);
  const kept = general.filter(e => !r.claimed.some(c => c.article === e.from.article && same(c.text, e.clause)));
  for (const e of kept) {
    const b = e.target && r.books.find(b => same(b.clause, e.clause));
    if (!b) continue;
    // "Testo unico" may already be there: the annex the clause names says more.
    e.target = { ...e.target!, annex: b.doc };
    // The general reader could not place the annex; now it has a name.
    e.doubts = e.doubts.filter(d => !d.startsWith('parte dell\'atto non gestita'));
    // A note under an article has commas of its own: look for the words in the whole article instead.
    if (b.note && (e.op?.t === 'replaceWords' || e.op?.t === 'insertWords')) e.path = [];
  }
  return [...kept, ...r.edits];
}
export { isAnnexKey, sameBook };
