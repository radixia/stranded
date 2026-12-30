import { annexKey, annexNodes } from './annex.ts';
import { normNum, buildTree } from './structure.ts';
import { NUM, node, type Act, type Article } from './model.ts';
import { all, find, isEl, kid, kids, parseXml, text, type El } from './xml.ts';

const squash = (s: string) => s.replace(/\s+/g, ' ').trim();
const NOTE_START = /^\s*-{5,}\s*$|^\s*AGGIORNAMENTO\s*\(/;
/** Reading notes that the Gazzetta prints under an article. They are not law. */
const GU_NOTE = /^\s*(?:N\s?O\s?T\s?E\b|Avvertenza:|Not[ae] (?:all'|agli |al |alle |alla |ai )(?:art|premess|titol|comm|punt|letter|tabell))/;

/** Lines of an element. Labels held in <num> are put back in front of their text. */
function lines(e: El, points = false): string[] {
  const out: string[] = [];
  const walk = (x: El, label: string) => {
    let pending = label;
    for (const k of kids(x)) {
      if (k.name === 'num') { pending = squash(text(k)); continue; }
      if (k.name === 'p' || k.name === 'heading' || k.name === 'formula') {
        // A blank line separates commas; a single newline is only wrapping,
        // unless the next line opens with a label.
        const parts = text(k).replace(/\r/g, '')
          .replace(points ? /(?<!\bArt(?:icolo|t)?\.?[ \t\u00a0]*)\n(?=[ \t\u00a0]*(?:\d+(?:\.\d+)+(?:-\w+)?\.?|\d+(?:-\w+)?\.)[ \t\u00a0]+\S)/g : /$^/, '\n\n')
          .split(/\n[ \t\u00a0]*\n+|\n(?=\s*(?:\d+(?:-\w+)?(?:\.\d+)*\)|[a-z]{1,2}(?:-\w+)?\)|-{5,}|AGGIORNAMENTO))/);
        for (const p of parts) {
          if (!squash(p) && !pending) continue;
          out.push(squash(`${pending} ${p}`)); pending = '';
        }
      } else { walk(k, pending); pending = ''; }
    }
    if (pending) out.push(pending);
  };
  walk(e, '');
  return out;
}

/** Remove Normattiva's editorial layer: (( )) marks, update notes and their markers. */
export function stripEditorial(ls: string[]): { lines: string[]; notes: string[] } {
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
    lines: ls.slice(0, cut).map(l => {
      let s = marker ? l.replace(marker, ' ') : l;
      s = s.replace(/\(\s*\(\s*\.\.\.\s*\)\s*\)/g, ' ').replace(/\(\(|\)\)/g, ' ');
      return squash(s).replace(/ ([,;.:)])/g, '$1').replace(/\( /g, '(');
    }).filter(Boolean),
  };
}

const ART = new RegExp(`^\\(*Art(?:icolo|t?)\\.?\\s*(${NUM}|unico)\\s*\\.?\\s*`, 'i');

/** One article from its lines, the first of which opens with "Art. N". */
export function article(annex: string, ls: string[], heading = ''): Article | undefined {
  const { lines: clean, notes } = stripEditorial(ls);
  const m = ART.exec(clean[0] ?? '');
  if (!m) return undefined;
  const first = clean[0]!.slice(m[0].length);
  const body = [first, ...clean.slice(1)].filter(l => squash(l));
  // Older codes print "(Heading). 1. Text" on one line.
  const run = annex ? /^\((?:[^()]|\([^()]*\))*\)\.?(?= 1\. )/.exec(body[0] ?? '') : null;
  if (run) body.splice(0, 1, run[0], body[0]!.slice(run[0].length).trim());
  const h = stripEditorial([heading]).lines.join(' ');
  let made: Article['nodes'] | undefined;
  const tree = () => {
    const nodes = buildTree(body);
    if (h && h !== '()') nodes.unshift(node('rubric', '', '', h));
    // Codes print the heading as a first line without brackets.
    else if (annex && nodes.length > 1 && nodes[0]!.kind === 'comma' && !nodes[0]!.num && !nodes[0]!.kids.length
      && nodes[0]!.text.length < 160 && /^[A-Z(]/.test(nodes[0]!.text)) nodes[0]!.kind = 'rubric';
    return nodes;
  };
  // An act has hundreds of articles and an edit needs one: the tree is built when first read.
  return { annex, id: normNum(m[1]!), label: m[0].trim(), get nodes() { return made ??= tree(); }, set nodes(v) { made = v; }, raw: h ? [h, ...body] : body, notes };
}

export function parseAkn(xml: string): Act {
  const act = find(parseXml(xml), 'act') ?? (() => { throw new Error('no <act>'); })();
  const urn = [...all(act, 'FRBRalias')].find(a => a.attrs.name === 'urn:nir')?.attrs.value ?? '';
  const pub = find(act, 'publication');
  const eli = [...all(act, 'FRBRalias')].find(a => a.attrs.name === 'eli')?.attrs.value ?? '';
  const articles: Article[] = [];
  const body = find(act, 'body');
  if (body) for (const a of all(body, 'article')) {
    const num = squash(text(kid(a, 'num') ?? { name: '', attrs: {}, kids: [] }));
    const head = kid(a, 'heading');
    const rest: El = { ...a, kids: a.kids.filter(k => !isEl(k) || (k.name !== 'num' && k.name !== 'heading')) };
    const art = article('', [num, ...lines(rest)], head ? text(head) : '');
    if (art) articles.push(art);
  }
  const att = find(act, 'attachments');
  if (att) for (const d of all(att, 'doc')) {
    const main = kid(d, 'mainBody');
    if (!main) continue;
    const annex = squash(d.attrs.name ?? '').replace(/-art\..*$/i, '');
    const name = squash(d.attrs.name ?? 'allegato'), num = /-art\. ?(.+)$/i.exec(name)?.[1];
    // Attachments often start a point or a comma on a new line with no blank line before.
    let ls = lines(main, true);
    if (num) {
      // In a code with unnumbered commas "1. ..., 2. ..." are items of a list: only an article that opens with "1." has numbered ones.
      const one = ls.findIndex(l => /^\W*1\.\s|\)\.? 1\. /.test(l));
      if (one > 0 && (one > 3 || /[:;,]\s*$/.test(ls[one - 1]!)) && !/\)\.? 1\. /.test(ls[one]!)) ls = lines(main);
      ls = ls.flatMap((l, i) => /^\W*Art(?:icolo|t)?\.?$/i.test(ls[i - 1] ?? '') ? [] : /^\W*Art(?:icolo|t)?\.?$/i.test(l) ? [`${l} ${ls[i + 1] ?? ''}`] : [l]);
      // Titles of the code or annex stand above its first article; a repealed article has only its document's name.
      const own = new RegExp(`(?:^|\\s)(?=\\(*Art(?:icolo|t)?\\.? ?${num.replace(/[ -]+/g, '[ -]')}(?![\\w-]|\\.\\d|, ))`, 'i');
      const first = ls.slice(0, 8).findIndex(l => own.test(l));
      if (first >= 0) ls = [ls[first]!.slice(own.exec(ls[first]!)!.index).trim(), ...ls.slice(first + 1)];
      else if (squash(ls[0] ?? '') === name) ls = ls.slice(1);
    }
    const art = article(annex, ls);
    if (art) articles.push(num && normNum(num) !== art.id ? { ...art, id: normNum(num) } : art);
    else {
      const c = stripEditorial(ls);
      articles.push({ annex: num ? annex : name, id: num ? normNum(num) : annexKey(name), label: '', nodes: num ? buildTree(c.lines) : annexNodes(c.lines), raw: c.lines, notes: c.notes, ...(find(main, 'table') ? { tables: true } : {}) });
    }
  }
  const concl = find(act, 'conclusions');
  const pm = /eli\/id\/(\d{4})\/(\d\d)\/(\d\d)/.exec(eli);
  return {
    urn, type: /urn:nir:[^:]*:([^:]*)/.exec(urn)?.[1] ?? '',
    title: squash([...all(act, 'p')].slice(0, 2).map(text).join(' '))
      // The front matter goes on to name later laws, even in a text dated before them.
      .replace(/(Entrata in vigore[^:]*:\s*\d+\/\d+\/\d{4}).*$/, '$1').replace(/\s*Decreto-Legge (?:convertito|decaduto|non convertito)\b.*$/i, ''),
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
    // "parte-ii---allegato-iv": a whole annex, under the name the engine uses.
    const whole = !cut && frag && !/^\d/.test(frag) ? annexKey(frag.replace(/---?/g, ' - ')) : '';
    return { fromArticle: src.split('#')[1] ?? '', toUrn: urn, toAnnex: (cut?.[1] ?? '').trim(),
      toArticle: whole || normNum((cut?.[2] ?? frag).trim()) || named, note };
  });
}
