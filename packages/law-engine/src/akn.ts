import { annexKey, annexNodes } from './annex.ts';
import { restoreLost, type Host } from './lost.ts';
import { normNum, buildTree } from './structure.ts';
import { elide, LATIN, NUM, node, type Act, type Article } from './model.ts';
import { all, find, isEl, kid, kids, parseXml, text, type El } from './xml.ts';

const squash = (s: string) => /\s\s|[^\S ]|^\s|\s$/.test(s) ? s.replace(/\s+/g, ' ').trim() : s;
/** Also the Gazzetta's own notes, "Note al capo III: - Per il testo dell'art. ...". */
const NOTE_START = /^\s*Not[ae] (?:al |all'|alle |alla |ai |agli )(?:capo|titolo|art|premess|comma)[^:]{0,30}:|^\s*-{5,}(?:\s*$|\s*Nota redazionale)|^\s*AGGIORNAMENTO\s*\(/;
/** Reading notes that the Gazzetta prints under an article. They are not law. */
const GU_NOTE = /^\s*(?:N\s?O\s?T\s?E\b|Avvertenza:|Not[ae] (?:all'|agli |al |alle |alla |ai )(?:art|premess|titol|comm|punt|letter|tabell))/;

/**
 * Several commas can share one paragraph, a line each: "1. ... \\n a) ... \\n 2. ...".
 * Only the next number, or the same one with a suffix, starts a new comma. `seen` runs through the parts of the paragraph.
 */
function commaLines(p: string, seen: { last: number }): string[] {
  const first = /^\W*(?:\([^)]*\)\.?\s*)*(\d+)(?:-\w+)?\.\s/.exec(p)?.[1];
  if (first) seen.last = +first;
  const out: string[] = [];
  let from = 0;
  for (const m of p.matchAll(new RegExp(`\\n\\s*(?:\\(\\(\\s*)?(?=(\\d+)(-(?:${LATIN}))?\\.\\s+["«(]*\\p{Lu})`, 'gu'))) {
    const n = +m[1]!;
    if (Number.isNaN(seen.last) ? n > 2 || !!m[2] : n !== seen.last + (m[2] ? 0 : 1)) continue;
    out.push(p.slice(from, m.index)); from = m.index; seen.last = n;
  }
  return [...out, p.slice(from)];
}

/** Older acts do not number their commas: each is one line of a paragraph. Text wrapped at a fixed width is left alone. */
function plainCommas(p: string): string[] {
  const parts = p.split(/\n(?=[ \t\u00a0]*(?:\(\(\s*)?["«]?\p{Lu})/u), rows = p.trim().split('\n');
  return parts.length > 1 && rows.slice(0, -1).every(l => /[.;:)]\s*$/.test(l)) && parts.slice(0, -1).every(l => /[.:]\s*(?:\)\))?\s*$/.test(l)) ? parts : [p];
}

/** Lines of an element. Labels held in <num> are put back in front of their text. */
export function lines(e: El, points = false): string[] {
  const out: string[] = [];
  const walk = (x: El, label: string) => {
    let pending = label;
    for (const k of kids(x)) {
      if (k.name === 'num') { pending = squash(text(k)); continue; }
      if (k.name === 'p' || k.name === 'heading' || k.name === 'formula') {
        // A blank line separates commas; a single newline is only wrapping,
        // unless the next line opens with a label.
        const seen = { last: +(/^\W*(\d+)/.exec(pending)?.[1] ?? NaN) };
        const parts = text(k).replace(/\r/g, '')
          .replace(points ? /(?<!\bArt(?:icolo|t)?\.?[ \t\u00a0]*)\n(?=[ \t\u00a0]*(?:\d+(?:\.\d+)+(?:-\w+)?\.?|\d+(?:-\w+)?\.)[ \t\u00a0]+\S)/g : /$^/, '\n\n')
          .split(/\n[ \t\u00a0]*\n+|(?<!\b(?:letter[ae]|numer[oi]|punt[oi]|articol[oi]|n\.|nn\.|e|ed|o)\s*)\n(?=\s*(?:\d+(?:-\w+)?(?:\.\d+)*\)|[a-z]{1,2}(?:-\w+)?\)|-{5,}|AGGIORNAMENTO))/).flatMap(l => points ? [l] : commaLines(l, seen).flatMap(x => pending ? [x] : plainCommas(x)));
        for (const p of parts) {
          const q = squash(p);
          if (!q && !pending) continue;
          out.push(pending ? `${pending} ${q}`.trim() : q); pending = '';
        }
      } else { walk(k, pending); pending = ''; }
    }
    if (pending) out.push(pending);
  };
  walk(e, '');
  return rejoin(out);
}
/** The export takes "di cui alle lettere a) e b)" for a list, and leaves a closing mark on a line of its own. */
function rejoin(ls: string[]): string[] {
  const out: string[] = [];
  let open = false;
  for (const l of ls) {
    const last = out.length - 1;
    if (last >= 0 && (/^\)\)$/.test(l) || open && /^(?:[a-z]{1,2}|\d+)(?:-\w+)?\)/.test(l))) out[last] += ` ${l}`; else out.push(l);
    open = /\b(?:letter[ae]|numer[oi])$/.test(l) || open && /^\S+\) (?:e|ed|o|,)$/.test(l);
  }
  return out;
}

const LABEL = /^[(\s]*(\d+(?:[ -]?\w+)?(?:\.\d+)*\.|(?:[a-z]{1,2}|\d+)(?:-\w+)?(?:\.\d+)*\))/;
const isComma = (l: string) => LABEL.exec(l)?.[1]!.endsWith('.') ?? false;
/**
 * Normattiva prints a unit inserted whole as "((2-bis. Testo)).", and the export
 * loses whatever follows the closing mark. The next version, without marks, has
 * the full stop again. The same holds for the ";" between items of a list.
 */
function lostStops(ls: string[]): string[] {
  return ls.map((l, i) => {
    if (!/[^\s.;:,]\s*\)\)$/.test(l) || /\(\(\s*\d+[a-z]*\s*\)\)$/.test(l)) return l;
    const label = LABEL.exec(l)?.[1], next = ls[i + 1];
    // A heading printed as a line of its own has no full stop.
    if (!label && i < 2 && next !== undefined && (l.length < 200 || /^[(\s]*1\s*\./.test(next))) return l;
    // "a) ...; o" runs into the next item.
    if (/[\s;,](?:e|ed|o|ovvero|oppure|nonche'|e\/o)\s*\)\)$/.test(l)) return l;
    if (/^\(\(\s*\(.*\)\s*\)\)$/.test(l)) return l;
    const item = label && !isComma(l) && next !== undefined && LABEL.test(next) && !isComma(next);
    return `${l}${item ? ';' : '.'}`;
  });
}

/** Remove Normattiva's editorial layer: (( )) marks, update notes and their markers. */
export function stripEditorial(ls: string[], heading = false): { lines: string[]; notes: string[] } {
  const notes: string[] = [];
  let cut = ls.length;
  ls.forEach((l, i) => {
    const m = /AGGIORNAMENTO\s*\((\d+[a-z]*)\)/.exec(l);
    if (m) notes.push(m[1]!);
    if ((NOTE_START.test(l) || i > 0 && GU_NOTE.test(l)) && i < cut) cut = i;
  });
  const any = notes.join('|');
  const marker = notes.length ? new RegExp(`\\s*(?:\\(\\(\\s*(?:${any})\\s*\\)\\)|\\((?:${any})\\))`, 'g') : undefined;
  return {
    notes,
    lines: (heading ? (x: string[]) => x : lostStops)(ls.slice(0, cut).map(l => squash(marker ? l.replace(marker, ' ') : l))).map(l => {
      let s = l;
      s = s.replace(/\(\(\s*\.\s*\.\s*\.\s*\)\)/g, ' ').replace(/\(\(|\)\)/g, ' ');
      return elide(squash(s)).replace(/ ([,;.:)])/g, '$1').replace(/\( /g, '(');
    }).filter(Boolean),
  };
}

/**
 * A law that amends another quotes new units, with labels of their own. While a
 * quotation is open they are its words, not units of this article.
 */
export function joinQuoted(ls: string[]): string[] {
  const out: string[] = [];
  let i = 0;
  while (i < ls.length) {
    let text = ls[i]!, depth = 0, close = '';
    const scan = (l: string) => {
      for (let k = 0; k < l.length; k++) {
        const c = l[k]!;
        if (!close) {
          if (c === '«' || c === '“') { close = c === '«' ? '»' : '”'; depth = 1; }
          else if (c === '"' && /[\s:(]$/.test(l.slice(0, k) || ' ') && /\S/.test(l[k + 1] ?? '')) { close = '"'; depth = 1; }
        } else if (c === close) { if (!--depth) close = ''; }
        else if (close === '»' && c === '«') depth++;
      }
    };
    scan(text);
    let j = i + 1;
    // Never closed: a mark was lost, and nothing is joined.
    if (close) { while (j < ls.length && close) { text += ` ${ls[j]!}`; scan(ls[j++]!); } if (close) { text = ls[i]!; j = i + 1; } }
    out.push(text); i = j;
  }
  return out;
}

const SUFFIXES = ['bis', 'ter', 'quater', 'quinquies', 'sexies', 'septies', 'octies', 'novies', 'decies', 'undecies', 'duodecies'];
/** Labels that can follow this one: "a-ter" and "b" after "a-bis". */
function successors(l: string): string[] {
  const m = /^(\d+|[a-z])(?:-([a-z]+))?$/.exec(l);
  if (!m) return [];
  const next = /\d/.test(m[1]!) ? `${+m[1]! + 1}` : m[1] === 'i' ? '(?:j|l)' : String.fromCharCode(m[1]!.charCodeAt(0) + 1);
  const s = SUFFIXES[m[2] ? SUFFIXES.indexOf(m[2]) + 1 : 0];
  return [next, ...(s && (!m[2] || SUFFIXES.includes(m[2])) ? [`${m[1]}-${s}`] : [])];
}

const LINE_LABEL = new RegExp(`^(?:(\\d+(?:-(?:${LATIN}))?)((?:\\.\\d+)*)\\s*\\.(?=\\s+\\D|\\s*$)|([a-z]{1,2}(?:-(?:${LATIN}))?)((?:\\.\\d+)*)\\)|(\\d+)\\))`);
/**
 * Labels the export leaves in the middle of a line: "10.1." and "c-bis.1)" stay
 * glued to the unit before them, and the first items of a list to its opening words.
 */
export function splitLabels(ls: string[]): string[] {
  const out: string[] = [];
  let comma = '', cn = 0, letter = '', ln = 0;
  const esc = (x: string) => x.replace(/[.]/g, '\\.');
  const opens = new Map<string, number>();
  // Numberings still open, the outer first: a quoted article counts by itself, then the outer count goes on.
  const counts: string[] = [];
  const count = (n: string) => {
    let k = counts.length - 1;
    while (k >= 0 && counts[k] !== n && !successors(counts[k]!).includes(n)) k--;
    if (k < 0) counts.push(n); else counts.splice(k, counts.length, n);
  };
  ls.forEach((l, i) => { const m = LINE_LABEL.exec(l); if (m?.[1] && !m[2]) opens.set(m[1], i); });
  for (let i = 0; i < ls.length; i++) {
    let l = ls[i]!;
    const next = ls[i + 1] ?? '';
    for (;;) {
      const m = LINE_LABEL.exec(l);
      if (m?.[1]) { if (m[1] !== comma) cn = 0; count(comma = m[1]); if (m[2]) cn = +m[2].split('.').pop()!; letter = ''; }
      else if (m?.[3]) { if (m[3] !== letter) ln = 0; letter = m[3]; if (m[4]) ln = +m[4].split('.').pop()!; }
      const from = m?.[0].length ?? 0, spots: number[] = [];
      const seek = (re: RegExp) => { const x = re.exec(l.slice(from)); if (x) spots.push(from + x.index + x[0].length); };
      if (comma) seek(new RegExp(`[.;]\\s+(?=${esc(comma)}\\.${cn + 1}\\.\\s+["«]?\\p{Lu})`, 'u'));
      if (letter) seek(new RegExp(`[.;]\\s+(?=${esc(letter)}\\.${ln + 1}\\)\\s)`, 'u'));
      // "...: a) uno; b) due": only when the second item is there to confirm the first.
      for (const [a, b] of [['a', 'b'], ['1', '2']] as const) {
        const x = new RegExp(`:\\s+(?=${a}\\)\\s)`).exec(l.slice(from));
        if (x && !/["«]/.test(l.slice(from, from + x.index)) && (new RegExp(`^${b}\\)`).test(next) || new RegExp(`[;.]\\s+${b}\\)\\s`).test(l.slice(from + x.index)))) spots.push(from + x.index + x[0].length);
      }
      // "a-bis) uno; a-ter) due; b) tre" on one line.
      for (const next of successors(m?.[5] ?? m?.[3] ?? '')) seek(new RegExp(`^[^"«]*?;\\s+(?=${next}\\)\\s)`));
      // The paragraph after this one, left at the end of its line or of its last letter: only if it opens no other line.
      for (const next of new Set(counts.flatMap(successors))) if ((opens.get(next) ?? -1) <= i) {
        for (const x of l.slice(from).matchAll(new RegExp(`(?<!(?:^|[\\s('’])(?:nn?|artt?|co?|pp?|pagg?|lett|cap|num|tab|all|reg|cod|vol|sez|par))\\.[»")]?\\s+(?=${next}\\.(?:\\s+["«]?\\p{L}|\\p{Lu}))`, 'gu'))) {
          const at = from + x.index + x[0].length, before = l.slice(0, at);
          // Not after a label printed twice, nor in a list with numbers of its own.
          if (/^\d+(?:-[a-z]+)?\.\s*$/.test(before) || /[:;]\s+1\.\s/.test(before)) continue;
          if (before.split('«').length !== before.split('»').length || before.split('"').length % 2 === 0) continue;
          spots.push(at); break;
        }
      }
      if (!spots.length) break;
      const at = Math.min(...spots);
      out.push(l.slice(0, at).trim()); l = l.slice(at).replace(/^(\d+(?:-[a-z]+)?\.)(?=\p{Lu})/u, '$1 ');
    }
    out.push(l);
  }
  return out;
}

const ART = new RegExp(`^\\(*Art(?:icolo|t?)\\.?\\s*(${NUM}|unico)\\s*\\.?\\s*`, 'i');

/**
 * How the site prints a heading when its article stops being new: "(( (Titolo). ))" becomes
 * "(Titolo)" (122 of 135 times, in 57 laws), and now and then "Titolo).", which lost its first bracket with the marks.
 */
function heading1(t: string): string {
  const n = (c: string) => t.split(c).length;
  if (n(')') === n('(') + 1 && /^[^(].*\)\.?$/.test(t)) t = `(${t}`;
  return t.replace(/^(\(.*\))\.$/, '$1');
}
/**
 * Each article as Normattiva shows it: with the units that only the export forgets, which the site's page has,
 * and with none of the full stops and brackets levelled above. `newHead`: its heading is marked as new, in the
 * place Normattiva keeps for headings. Older codes hold theirs in the text, where the full stop outlives the marks.
 */
export const asPrinted = new WeakMap<Article, () => { article: Article; newHead: boolean; forgotten: string[] } | undefined>();
const keepPrinted = (art: Article, h: Host, annex: string) => asPrinted.set(art, () => {
  const p = article(annex, h.lines, h.head, true);
  if (p) p.id = art.id;
  return p && { article: p, newHead: /^\s*\(\(/.test(h.head), forgotten: h.forgotten ?? [] };
});
/** One article from its lines, the first of which opens with "Art. N". */
export function article(annex: string, ls: string[], heading = '', bare = false): Article | undefined {
  const { lines: clean, notes } = stripEditorial(ls, bare);
  const m = ART.exec(clean[0] ?? '');
  if (!m) return undefined;
  const first = clean[0]!.slice(m[0].length);
  const body = splitLabels([first, ...clean.slice(1)].filter(l => l.trim()));
  // A lone "((" and "." between heading and text belong to the marks, not to the law.
  while (body.length && !/[\p{L}\d]/u.test(body[0]!)) body.shift();
  // Codes print heading and first comma on one line: "(Titolo). 1. Testo".
  const one = annex && !heading && /^(\((?:[^()]|\([^()]*\))*\))\.?\s*(?=(?:\d+\.\s*)?["«]?\p{Lu})/u.exec(body[0] ?? '');
  if (one && one[0].length < body[0]!.length) body.splice(0, 1, bare ? one[0].trim() : one[1]!, body[0]!.slice(one[0].length));
  const h = stripEditorial([heading], true).lines.join(' ');
  let made: Article['nodes'] | undefined;
  const tree = () => {
    const nodes = buildTree(joinQuoted(body));
    if (h && h !== '()') nodes.unshift(node('rubric', '', '', h));
    // Codes print the heading as a first line without brackets.
    else if (nodes.length > 1 && (annex || nodes[1]!.num === '1' && !/[.;:]$/.test(nodes[0]!.text)) && nodes[0]!.kind === 'comma' && !nodes[0]!.num && !nodes[0]!.kids.length
      && nodes[0]!.text.length < 160 && /^[A-Z(]/.test(nodes[0]!.text)) nodes[0]!.kind = 'rubric';
    // "(Titolo)." while the article is marked as new, "(Titolo)" once it is not: the full stop is layout.
    for (const n of nodes) if (n.kind === 'rubric' && !bare) n.text = heading1(n.text);
    return nodes;
  };
  // An act has hundreds of articles and an edit needs one: the tree is built when first read.
  return { annex, id: normNum(m[1]!), label: m[0].trim(), get nodes() { return made ??= tree(); }, set nodes(v) { made = v; }, raw: h ? [h, ...body] : body, notes };
}

/** Read a file. With `only`, articles with other numbers are left out: large codes take seconds. */
export function parseAkn(xml: string, only?: ReadonlySet<string>): Act {
  const act = find(parseXml(xml), 'act') ?? (() => { throw new Error('no <act>'); })();
  const alias = all(find(act, 'meta') ?? act, 'FRBRalias');
  const urn = alias.find(a => a.attrs.name === 'urn:nir')?.attrs.value ?? '';
  const pub = find(act, 'publication');
  const eli = alias.find(a => a.attrs.name === 'eli')?.attrs.value ?? '';
  const articles: Article[] = [];
  const body = find(act, 'body');
  const hosts: Host[] = [];
  if (body) for (const a of all(body, 'article')) {
    const num = squash(text(kid(a, 'num') ?? { name: '', attrs: {}, kids: [] }));
    const head = kid(a, 'heading');
    const rest: El = { ...a, kids: a.kids.filter(k => !isEl(k) || (k.name !== 'num' && k.name !== 'heading')) };
    hosts.push({ head: head ? text(head) : '', lines: [num, ...lines(rest)] });
  }
  const docs: { name: string; num?: string; table: boolean; host: Host }[] = [];
  const att = find(act, 'attachments');
  if (att) for (const d of all(att, 'doc')) {
    const main = kid(d, 'mainBody');
    if (!main) continue;
    const name = squash(d.attrs.name ?? '') || 'allegato', num = /-\s*art\. ?(.+)$/i.exec(name)?.[1];
    // Attachments often start a point on a new line with no blank line before.
    let ls = lines(main, !num);
    if (num) {
      ls = ls.flatMap((l, i) => /^\W*Art(?:icolo|t)?\.?$/i.test(ls[i - 1] ?? '') ? [] : /^\W*Art(?:icolo|t)?\.?$/i.test(l) ? [`${l} ${ls[i + 1] ?? ''}`] : [l]);
      // Titles of the code or annex stand above its first article; a repealed article has only its document's name.
      const own = new RegExp(`(?:^|\\s)(?=\\(*Art(?:icolo|t)?\\.? ?${num.replace(/[ -]+/g, '[ -]')}(?![\\w-]|\\.\\d|, ))`, 'i');
      const first = ls.slice(0, 8).findIndex(l => own.test(l));
      if (first >= 0) ls = [ls[first]!.slice(own.exec(ls[first]!)!.index).trim(), ...ls.slice(first + 1)];
      else if (squash(ls[0] ?? '') === name) ls = ls.slice(1);
    }
    docs.push({ name, num, table: !!find(main, 'table'), host: { head: '', lines: ls } });
  }
  const mods = find(act, 'passiveModifications');
  if (mods) restoreLost([...hosts, ...docs.map(d => d.host)], [...all(mods, 'textualMod')].filter(m => m.attrs.type === 'insertion' && kid(m, 'destination')?.attrs.href?.startsWith('#ins'))
    .map(m => text(kid(m, 'new') ?? m)));
  const skip = (first: string) => { const m = only && ART.exec(first.replace(/^[(\s]+/, '')); return !!m && !only.has(normNum(m[1]!)); };
  for (const h of hosts) {
    if (skip(h.lines[0] ?? '')) continue;
    const art = article('', h.lines, h.head);
    if (art) { if (h.lost) art.lost = h.lost; if (cutList(art.raw)) art.incomplete = true; keepPrinted(art, h, ''); articles.push(art); }
  }
  for (const { name, num, table, host } of docs) {
    if (num ? only && !only.has(normNum(num)) : skip(host.lines[0] ?? '')) continue;
    const annex = name.replace(/-art\..*$/i, '');
    let art = article(annex, host.lines);
    if (art) {
      // The document's name says which article it is, whatever its first line looks like.
      if (num) art.id = normNum(num);
      keepPrinted(art, host, annex);
    }
    if (!art) {
      const read = (bare: boolean): Article => {
        const c = stripEditorial(host.lines, bare);
        return { annex: num ? annex : name, id: num ? normNum(num) : annexKey(name), label: '', nodes: num ? buildTree(c.lines) : annexNodes(c.lines), raw: c.lines, notes: c.notes, ...(table ? { tables: true } : {}) };
      };
      art = read(false); asPrinted.set(art, () => ({ article: read(true), newHead: false, forgotten: host.forgotten ?? [] }));
    }
    if (host.lost) art.lost = host.lost;
    articles.push(art);
  }
  const concl = find(act, 'conclusions');
  const pm = /eli\/id\/(\d{4})\/(\d\d)\/(\d\d)/.exec(eli);
  const front = squash([...all(act, 'p')].slice(0, 2).map(text).join(' '));
  return {
    urn, type: /urn:nir:[^:]*:([^:]*)/.exec(urn)?.[1] ?? '',
    title: front
      // The front matter goes on to name later laws, even in a text dated before them.
      .replace(/(Entrata in vigore[^:]*:\s*\d+\/\d+\/\d{4}).*$/, '$1').replace(/\s*Decreto-Legge (?:convertito|decaduto|non convertito)\b.*$/i, ''),
    published: pub?.attrs.date ?? (pm ? `${pm[1]}-${pm[2]}-${pm[3]}` : ''),
    fate: /Decreto-Legge (?:convertito|decaduto|non convertito)\b.*$/i.exec(front)?.[0] ?? '',
    articles, closing: concl ? squash(text(concl)) : '',
  };
}

export interface OfficialEdit {
  fromArticle: string; toUrn: string; toAnnex: string; toArticle: string; note: string;
}
/** The editors' own list of what an act ordered. Used only to score, never to edit. */
export function officialEdits(xml: string): OfficialEdit[] {
  const act = find(parseXml(xml), 'activeModifications');
  if (!act) return [];
  // Entries without a URN and a note are machine-made duplicates of the same edits.
  const editors = [...all(act, 'textualMod')].filter(m => kid(m, 'destination')?.attrs.href?.startsWith('urn:') && kid(m, 'new'));
  return editors.map(m => {
    const src = kid(m, 'source')?.attrs.href ?? '', dst = kid(m, 'destination')?.attrs.href ?? '';
    const [urn = '', frag = ''] = dst.split('#');
    const cut = /^(.*?)-?art\. ?(.*)$/i.exec(frag);
    const note = squash(text(kid(m, 'new') ?? m));
    // Budget laws: the article is only named in the note.
    const named = /dell'art\.? ?([\d]+(?:-\w+)?)/.exec(note)?.[1] ?? '';
    // "parte-ii---allegato-iv": a whole annex, under the name the engine uses.
    const whole = !cut && frag && !/^\d/.test(frag) ? annexKey(frag.replace(/---?/g, ' - ')) : '';
    return { fromArticle: src.split('#')[1] ?? '', toUrn: urn, toAnnex: (cut?.[1] ?? '').trim(),
      toArticle: whole || normNum((cut?.[2] ?? frag).trim()) || named, note };
  });
}

/** A heading alone, or "sono apportate le seguenti modificazioni:" followed by b): the export lost what came before. */
function cutList(raw: string[]): boolean {
  const ls = raw.join('\n').split('\n').filter(l => l.trim());
  // A heading with nothing under it.
  if (ls.length && ls.length < 3 && /^\([^()]*(?:\([^()]*\)[^()]*)*\)\.?\s*(?:1\.)?\s*$/.test(ls.join(' '))) return true;
  return ls.some((l, i) => i > 0 && /^(?:[b-z]|[2-9])\)\s/.test(l) && /seguenti (?:modificazioni|modifiche)\s*:\s*$/.test(ls[i - 1]!));
}
