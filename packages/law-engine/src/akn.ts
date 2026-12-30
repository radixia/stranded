import { restoreLost, type Host } from './lost.ts';
import { normNum, buildTree } from './structure.ts';
import { LATIN, NUM, node, type Act, type Article } from './model.ts';
import { all, find, isEl, kid, kids, parseXml, text, type El } from './xml.ts';

const squash = (s: string) => /\s\s|[^\S ]|^\s|\s$/.test(s) ? s.replace(/\s+/g, ' ').trim() : s;
const NOTE_START = /^\s*-{5,}(?:\s*$|\s*Nota redazionale)|^\s*AGGIORNAMENTO\s*\(/;
/** Reading notes that the Gazzetta prints under an article. They are not law. */
const GU_NOTE = /^\s*(?:N\s?O\s?T\s?E\b|Avvertenza:|Not[ae] (?:all'|agli |al |alle |alla |ai )(?:art|premess|titol|comm|punt|letter|tabell))/;

/** In the codes several commas share one paragraph, a line each: "1. ... \\n 2. ...". Only the next number starts a new comma. */
function commaLines(p: string): string[] {
  let last = +(/^\W*(?:\([^)]*\)\.?\s*)?(\d+)(?:-\w+)?\.\s/.exec(p)?.[1] ?? NaN);
  if (Number.isNaN(last)) return [p];
  const out: string[] = [];
  let from = 0;
  for (const m of p.matchAll(new RegExp(`\\n\\s*(?:\\(\\(\\s*)?(?=(\\d+)(-(?:${LATIN}))?\\.\\s+["«(]*\\p{Lu})`, 'gu'))) {
    if (+m[1]! !== last + (m[2] ? 0 : 1)) continue;
    out.push(p.slice(from, m.index)); from = m.index; last = +m[1]!;
  }
  return [...out, p.slice(from)];
}

/** Lines of an element. Labels held in <num> are put back in front of their text. */
export function lines(e: El): string[] {
  const out: string[] = [];
  const walk = (x: El, label: string) => {
    let pending = label;
    for (const k of kids(x)) {
      if (k.name === 'num') { pending = squash(text(k)); continue; }
      if (k.name === 'p' || k.name === 'heading' || k.name === 'formula') {
        // A blank line separates commas; a single newline is only wrapping,
        // unless the next line opens with a label.
        const parts = text(k).replace(/\r/g, '')
          .split(/\n[ \t\u00a0]*\n+|\n(?=\s*(?:\d+(?:-\w+)?(?:\.\d+)*\)|[a-z]{1,2}(?:-\w+)?\)|-{5,}|AGGIORNAMENTO))/).flatMap(commaLines);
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
    if (!label && next !== undefined && i < 2 && l.length < 200) return l;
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
      return squash(s).replace(/ ([,;.:)])/g, '$1').replace(/\( /g, '(');
    }).filter(Boolean),
  };
}

const ART = new RegExp(`^\\(*Art(?:icolo|t?)\\.?\\s*(${NUM}|unico)\\s*\\.?\\s*`, 'i');

function article(annex: string, ls: string[], heading = ''): Article | undefined {
  const { lines: clean, notes } = stripEditorial(ls);
  const m = ART.exec(clean[0] ?? '');
  if (!m) return undefined;
  const first = clean[0]!.slice(m[0].length);
  const body = [first, ...clean.slice(1)].filter(l => l.trim());
  // Codes print heading and first comma on one line: "(Titolo). 1. Testo".
  const one = annex && !heading && /^(\((?:[^()]|\([^()]*\))*\))\.?\s*(?=(?:\d+\.\s*)?["«]?\p{Lu})/u.exec(body[0] ?? '');
  if (one && one[0].length < body[0]!.length) body.splice(0, 1, one[1]!, body[0]!.slice(one[0].length));
  const h = stripEditorial([heading], true).lines.join(' ');
  const nodes = buildTree(body);
  if (h && h !== '()') nodes.unshift(node('rubric', '', '', h));
  // Codes print the heading as a first line without brackets.
  else if (annex && nodes.length > 1 && nodes[0]!.kind === 'comma' && !nodes[0]!.num && !nodes[0]!.kids.length
    && nodes[0]!.text.length < 160 && /^[A-Z(]/.test(nodes[0]!.text)) nodes[0]!.kind = 'rubric';
  // "(Titolo)." while the article is marked as new, "(Titolo)" once it is not: the full stop is layout.
  for (const n of nodes) if (n.kind === 'rubric') n.text = n.text.replace(/^(\(.*\))\.$/, '$1');
  return { annex, id: normNum(m[1]!), label: m[0].trim(), nodes, raw: h ? [h, ...body] : body, notes };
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
  const docs: { name: string; host: Host }[] = [];
  const att = find(act, 'attachments');
  if (att) for (const d of all(att, 'doc')) {
    const main = kid(d, 'mainBody');
    if (main) docs.push({ name: squash(d.attrs.name ?? ''), host: { head: '', lines: lines(main) } });
  }
  const mods = find(act, 'passiveModifications');
  if (mods) restoreLost([...hosts, ...docs.map(d => d.host)], [...all(mods, 'textualMod')].filter(m => m.attrs.type === 'insertion' && kid(m, 'destination')?.attrs.href?.startsWith('#ins'))
    .map(m => text(kid(m, 'new') ?? m)));
  const skip = (first: string) => { const m = only && ART.exec(first.replace(/^[(\s]+/, '')); return !!m && !only.has(normNum(m[1]!)); };
  for (const h of hosts) {
    if (skip(h.lines[0] ?? '')) continue;
    const art = article('', h.lines, h.head);
    if (art) { if (h.lost) art.lost = h.lost; articles.push(art); }
  }
  for (const { name, host } of docs) {
    if (skip(host.lines[0] ?? '')) continue;
    let art = article(name.replace(/-art\..*$/i, ''), host.lines);
    if (!art) {
      const c = stripEditorial(host.lines);
      art = { annex: name || 'allegato', id: '', label: '', nodes: buildTree(c.lines), raw: c.lines, notes: c.notes };
    }
    if (host.lost) art.lost = host.lost;
    articles.push(art);
  }
  const concl = find(act, 'conclusions');
  const pm = /eli\/id\/(\d{4})\/(\d\d)\/(\d\d)/.exec(eli);
  return {
    urn, type: /urn:nir:[^:]*:([^:]*)/.exec(urn)?.[1] ?? '',
    title: squash([...all(act, 'p')].slice(0, 2).map(text).join(' ')),
    published: pub?.attrs.date ?? (pm ? `${pm[1]}-${pm[2]}-${pm[3]}` : ''),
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
    return { fromArticle: src.split('#')[1] ?? '', toUrn: urn, toAnnex: (cut?.[1] ?? '').trim(),
      toArticle: normNum((cut?.[2] ?? frag).trim()) || named, note };
  });
}
