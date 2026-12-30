import { annexKey, annexNodes } from './annex.ts';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { article, stripEditorial } from './akn.ts';
import { readDate } from './dates.ts';
import { BUILD_CUTOFF, curl, CutoffError, MissingError, NotCachedError, sleep } from './fetcher.ts';
import { NUM, type Act, type Article } from './model.ts';
import { buildTree, labelOf } from './structure.ts';

/**
 * Same-day intake from the Gazzetta Ufficiale, Serie Generale.
 *
 * Only three kinds of page are used: the year's list of issues, an issue's
 * summary, and the ORIGINAL text of an act, article by article. Two easier
 * pages are avoided on purpose, because the site keeps updating them:
 * - "Atto completo" (/atto/stampa) prints articles that a later conversion law added;
 * - the act's cover page (caricaDettaglioAtto) names later laws.
 * Either would show the builders law from after the cutoff.
 */
const BASE = 'https://www.gazzettaufficiale.it';
const squash = (s: string) => s.replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------- characters

const NAMED: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', deg: '°', ordm: 'º', ordf: 'ª',
  laquo: '«', raquo: '»', agrave: 'à', egrave: 'è', eacute: 'é', igrave: 'ì', ograve: 'ò', ugrave: 'ù',
  Agrave: 'À', Egrave: 'È', Eacute: 'É', Igrave: 'Ì', Ograve: 'Ò', Ugrave: 'Ù', euro: '€', rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…' };
/** Plain text of a piece of HTML: tags dropped, entities read, line breaks kept. */
export const plain = (html: string) => html.replace(/<!--[\s\S]*?-->/g, '').replace(/<br\s*\/?>/gi, '\n').replace(/<\/?[a-z][^>]*>/gi, '')
  .replace(/&(#x?[\da-f]+|\w+);/gi, (m, e: string) => e[0] === '#'
    ? String.fromCodePoint(/^#x/i.test(e) ? parseInt(e.slice(2), 16) : +e.slice(1)) : NAMED[e] ?? m)
  .replace(/\r/g, '');

/**
 * Normattiva's spelling: "letter plus apostrophe" for an accent at the end of
 * a word (perche', E'), straight quotes. Accents inside a word, and foreign
 * letters, stay as they are (Südtirol). Safe to run on converted text.
 */
export function toNormattiva(s: string): string {
  return s.normalize('NFC').replace(/[’‘`´]/g, "'").replace(/[“”„]/g, '"').replace(/[–—]/g, '-').replace(/…/g, '...')
    .replace(/[àáèéìíòóùúÀÁÈÉÌÍÒÓÙÚ](?![\p{L}\p{M}])/gu, c => `${c.normalize('NFD')[0]}'`);
}

// ------------------------------------------------------------------ the issue

export interface Entry {
  date: string; code: string;
  /** Heading as printed: "LEGGE 1 marzo 2023, n. 5". */
  heading: string; title: string;
  section: string; issuer: string;
  /** Number of the ordinary supplement, or "". */
  supplement: string;
  type: string; urn: string;
  /** Law and acts with its force first; other decrees rarely amend law. */
  priority: 'high' | 'low';
}
export interface Issue { date: string; number: string; extra: boolean; acts: Entry[]; skipped: number;
  /** Notices that correct acts already published. They do not become edits: a person must read them. */
  corrections: string[] }
export interface IssueKey { date: string; number: string; path: string }

/** The year's list of issues. */
export function parseArchive(html: string): IssueKey[] {
  const out = new Map<string, IssueKey>();
  for (const m of html.matchAll(/href="(\/gazzetta\/serie_generale\/caricaDettaglio\?dataPubblicazioneGazzetta=(\d{4}-\d\d-\d\d)(?:&amp;|&)numeroGazzetta=(\w+)[^"]*)"/g))
    out.set(`${m[2]}/${m[3]}`, { date: m[2]!, number: m[3]!, path: m[1]!.replace(/&amp;/g, '&') });
  return [...out.values()].sort((a, b) => a.date.localeCompare(b.date) || +a.number - +b.number);
}

const TYPES: [RegExp, string, 'high' | 'low'][] = [
  [/^LEGGE COSTITUZIONALE\b/i, 'legge.costituzionale', 'high'],
  [/^LEGGE\b/i, 'legge', 'high'],
  [/^DECRETO[- ]LEGGE\b/i, 'decreto.legge', 'high'],
  [/^DECRETO LEGISLATIVO\b/i, 'decreto.legislativo', 'high'],
  [/^DECRETO DEL PRESIDENTE DELLA REPUBBLICA\b/i, 'decreto.del.presidente.della.repubblica', 'high'],
  [/^DECRETO DEL PRESIDENTE DEL CONSIGLIO DEI MINISTRI\b/i, 'decreto.del.presidente.del.consiglio.dei.ministri', 'low'],
  [/^DECRETO(?: INTERMINISTERIALE| MINISTERIALE)?\s+\d/i, 'decreto', 'low'],
];
/** "MINISTERO DELL'ECONOMIA E DELLE FINANZE" -> "ministero.economia.e.finanze" */
const authority = (issuer: string) => toNormattiva(issuer).toLowerCase()
  .replace(/\b(?:dell|all|nell|sull)'/g, ' ').replace(/\b(?:del|della|dello|dei|degli|delle|di|per|il|la|le|i|gli)\b/g, ' ')
  .replace(/'/g, '').replace(/[^a-z\d]+/g, '.').replace(/^\.|\.$/g, '');

/** What an entry is, from its printed heading. Undefined when it cannot amend law. */
export function classify(heading: string, issuer: string): { type: string; urn: string; priority: 'high' | 'low' } | undefined {
  const h = squash(toNormattiva(heading));
  const t = TYPES.find(([re]) => re.test(h));
  if (!t) return undefined;
  if (t[1] === 'decreto' && !/^(?:MINISTERO|PRESIDENZA DEL CONSIGLIO)/i.test(issuer.trim())) return undefined;
  const date = readDate(h), n = /,? n\. ?(\d+(?:-?bis)?)\b/i.exec(h)?.[1];
  const who = t[1] === 'decreto' ? authority(issuer) : 'stato';
  // Decrees without a number appoint, authorise or dissolve; they are kept only as low priority.
  return { type: t[1], urn: date ? `urn:nir:${who}:${t[1]}:${date}${n ? `;${n}` : ''}` : '', priority: n ? t[2] : 'low' };
}

export function parseIssue(html: string, key: { date: string; number: string }): Issue {
  const acts: Entry[] = [], corrections: string[] = [];
  let section = '', issuer = '', skipped = 0;
  const seen = new Set<string>();
  const src = html.replace(/<!--[\s\S]*?-->/g, '');
  const head = squash(plain(/class="colonna_ultima intestazione"[^>]*>([\s\S]*?)<\/div>/.exec(src)?.[1] ?? ''));
  for (const m of src.matchAll(/<span class="(rubrica|emettitore)"[^>]*>([\s\S]*?)<\/span>|<span class="risultato"[^>]*>([\s\S]*?)(?=<span class="(?:risultato|rubrica|emettitore)"|<a class="ancora_som"|$)/g)) {
    if (m[1] === 'rubrica') { section = squash(plain(m[2]!)); issuer = ''; continue; }
    if (m[1] === 'emettitore') { issuer = squash(plain(m[2]!)); continue; }
    const b = m[3]!;
    const link = /dataPubblicazioneGazzetta=(\d{4}-\d\d-\d\d)(?:&amp;|&)atto\.codiceRedazionale=(\w+)/.exec(b);
    if (!link || seen.has(link[2]!)) continue;
    seen.add(link[2]!);
    const heading = squash(plain(/<span class="data"[^>]*>([\s\S]*?)<\/span>/.exec(b)?.[1] ?? ''));
    const title = squash(plain(b.replace(/<span class="(?:data|pagina|riferimento)"[^>]*>[\s\S]*?<\/span>/g, ' ')));
    if (/rettific|errata/i.test(`${section} ${heading}`)) { corrections.push(squash(`${heading} ${title}`)); continue; }
    const c = classify(heading, issuer);
    if (!c) { skipped++; continue; }
    acts.push({ date: link[1]!, code: link[2]!, heading, title, section, issuer, ...c,
      supplement: /Suppl\. Ordinario n\. ?(\w+(?:\/\w+)?)/i.exec(plain(b))?.[1] ?? '' });
  }
  return { ...key, extra: /straordinari/i.test(head), acts, skipped, corrections };
}

// -------------------------------------------------------------------- the act

/** One page of an act's original text. */
export interface Part { path: string; group: number; label: string }
export function parseIndex(html: string): Part[] {
  const out: Part[] = [];
  for (const m of html.matchAll(/<a[^>]*href="(\/atto\/serie_generale\/caricaArticolo\?[^"#]*)[^"]*"[^>]*>([\s\S]*?)<\/a>/g)) {
    const path = m[1]!.replace(/&amp;/g, '&');
    if (!/art\.versione=1(?:&|$)/.test(path)) throw new Error(`not an original text: ${path}`);
    out.push({ path, group: +(/flagTipoArticolo=(\d+)/.exec(path)?.[1] ?? 0), label: squash(plain(m[2]!)) });
  }
  return out;
}
/** What a page of text holds: which annex, and the printed lines. Later notices around it are left out. */
export function parsePart(html: string): { annex: string; text: string } {
  const annex = squash(plain(/<span class="aggiornamenti"[^>]*>([\s\S]*?)<\/span>/.exec(html)?.[1] ?? '')).replace(/^\(|\)$/g, '').replace(/\) \(/g, ' ');
  return { annex, text: plain(/<span class="dettaglio_atto_testo"[^>]*>\s*<pre[^>]*>([\s\S]*?)<\/pre>/i.exec(html)?.[1] ?? '') };
}

const WIDTH = 69;
const indent = (l: string) => /^ */.exec(l)![0].length;
const centred = (l: string) => { const left = indent(l), right = WIDTH - l.trimEnd().length; return left > 2 && Math.abs(left - right) <= 2; };
const ART_LINE = /^\s*(?:Art\.|Articolo)\s+(?:\d+|unico)/i;
const HEAD = new RegExp(`^((?:Art\\.|Articolo)\\s+(?:${NUM}|unico)\\s*\\.?)\\s*(.*)$`, 'i');
const CLOSING = /^(?:(?:Il|La) presente (?:decreto|legge|regolamento|provvedimento)[^.]{0,60}?,? munit[oa] del sigillo|Dat[oa] (?:a|ad|in) |Roma, (?:addi' |li' )?\d)/;

/**
 * Undo the printed page: lines are filled to 69 characters, a new paragraph is
 * indented, and a heading is centred.
 */
export function paragraphs(ls: string[]): string[] {
  // Some annexes print their labels flush left; there a label alone opens a paragraph.
  const flush = !ls.some(l => indent(l) >= 2 && labelOf(l.trim()));
  const out: string[] = [];
  let prev = '';
  for (const l of ls) {
    if (!l.trim()) { prev = ''; continue; }
    const opens = !prev || (indent(l) >= 2 && !(centred(l) && centred(prev)))
      || flush && !!labelOf(l) && /[.;:»]\s*$/.test(prev);
    if (opens || !out.length) out.push(squash(l)); else out[out.length - 1] = squash(`${out[out.length - 1]} ${l}`);
    prev = l;
  }
  return out;
}

const FRAME = /^\s*(?:[+|]?[-=_+|]{5,})\s*$/, ROW = /^\s*\|.*\|\s*$/;
/** Tables are drawn with | and +---+. Each becomes one line: its cells, row by row, as Normattiva prints them. */
export function undrawTables(ls: string[]): { lines: string[]; tables: number } {
  const out: string[] = []; let tables = 0;
  for (let i = 0; i < ls.length; i++) {
    let j = i; while (j < ls.length && (FRAME.test(ls[j]!) || ROW.test(ls[j]!))) j++;
    if (!ls.slice(i, j).some(l => ROW.test(l))) { out.push(ls[i]!); continue; }
    const cells: string[] = []; let row: string[] = [];
    const flush = () => { cells.push(...row.map(squash).filter(Boolean)); row = []; };
    for (const l of ls.slice(i, j)) {
      if (FRAME.test(l)) { flush(); continue; }
      l.trim().slice(1, -1).split('|').forEach((c, k) => { row[k] = `${row[k] ?? ''} ${c}`; });
    }
    flush(); tables++;
    out.push(`  ${cells.join(' ')}`); i = j - 1;
  }
  return { lines: out, tables };
}

/** One page of text as an article, plus the closing formula if the page ends the act. */
export function readPart(annex: string, text: string): { article?: Article; closing: string; tables: number } {
  const drawn = undrawTables(toNormattiva(text).split('\n').map(l => l.replace(/\u00a0/g, ' ').trimEnd())), { tables } = drawn;
  let ls = drawn.lines;
  // In the body, what stands before "Art. 1" is the preamble. An annex is an article only if it opens
  // with that line: further down, "Art. 7" is part of its text and nothing before it may be lost.
  const start = ls.findIndex(l => l.trim());
  const at = annex ? (ART_LINE.test(ls[start] ?? '') ? start : -1) : ls.findIndex(l => ART_LINE.test(l) && indent(l) >= 8);
  if (at < 0) {
    const c = stripEditorial(paragraphs(ls));
    return { closing: '', tables, article: { annex: annex || 'testo', id: annexKey(annex), label: '', nodes: annex ? annexNodes(c.lines) : buildTree(c.lines), raw: c.lines, notes: [], ...(tables ? { tables: true } : {}) } };
  }
  // Words after the number are the start of the heading, or of the text itself.
  const [, label = '', rest = ''] = HEAD.exec(ls[at]!.trim()) ?? [];
  ls = [...(rest ? [`  ${rest}`] : []), ...ls.slice(at + 1)];
  while (ls.length && !ls[0]!.trim()) ls.shift();
  // The heading runs to the first numbered paragraph, or while lines are centred.
  let h = 0;
  const first = ls.findIndex(l => /^ {0,6}1\s*(?:\.|-)/.test(l));
  const gap = ls.findIndex(l => /^ {2,3}\S/.test(l) && !centred(l) && /^\s*[A-Z«"(]/.test(l));
  if (first >= 0 && ls.slice(0, first).length <= 12 && !ls.slice(0, first).some(l => /[;:]$/.test(l) || CLOSING.test(l.trim()))) h = first;
  else if (gap > 0) h = gap;
  const heading = squash(ls.slice(0, h).join(' '));
  let body = paragraphs(ls.slice(h)), closing = '';
  const end = annex ? -1 : body.findIndex(p => CLOSING.test(p));
  if (end >= 0) { closing = body.slice(end).join(' '); body = body.slice(0, end); }
  // As in Normattiva's text, a paragraph without a label belongs to the one before it.
  if (body.some(p => labelOf(p)?.kind === 'comma')) body = body.reduce<string[]>((o, p) => {
    if (o.length && !labelOf(p) && !NOTES.test(p)) o[o.length - 1] += ` ${p}`; else o.push(p);
    return o;
  }, []);
  return { article: article(annex.replace(/-art\..*$/i, ''), [label, ...body], heading), closing, tables };
}
const NOTES = /^(?:N\s?O\s?T\s?E\b|Avvertenza:|Not[ae] )/;

export function buildAct(e: Entry, parts: { annex: string; text: string }[]): { act: Act; doubts: string[] } {
  const articles: Article[] = [], doubts: string[] = [];
  let closing = '';
  for (const p of parts) {
    if (!p.text.trim()) { doubts.push(`testo vuoto: ${p.annex || 'articolo'}`); continue; }
    const r = readPart(p.annex, p.text);
    if (r.article) articles.push(r.article);
    if (!p.annex && !r.article?.id) doubts.push(`testo senza numero di articolo: ${p.text.trim().slice(0, 60)}`);
    if (/provvedimento in formato grafico/i.test(p.text)) doubts.push(`parte pubblicata solo come immagine: ${p.annex || `articolo ${r.article?.id}`}`);
    if (r.tables) doubts.push(`tabella da controllare: ${p.annex || `articolo ${r.article?.id}`}`);
    closing ||= r.closing;
  }
  const ids = articles.filter(a => !a.annex).map(a => a.id);
  for (const id of new Set(ids)) if (ids.filter(x => x === id).length > 1) doubts.push(`articolo ${id} presente due volte`);
  if (!ids.length) doubts.push('nessun articolo letto');
  if (ids.length && !closing) doubts.push('formula finale non trovata: il testo potrebbe essere incompleto');
  if (!/;\d/.test(e.urn)) doubts.push('atto senza numero: URN incompleta');
  return { act: { urn: e.urn, type: e.type, title: squash(`${e.heading} ${toNormattiva(e.title)}`), published: e.date, articles, closing }, doubts };
}

// ----------------------------------------------------------------- the site

export class Gazzetta {
  readonly dir: string;
  readonly cutoff: string;
  readonly gapMs: number;
  readonly offline: boolean;
  private jar: string;
  private last = 0;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(opts: { dir: string; cutoff?: string; gapMs?: number; offline?: boolean }) {
    this.dir = opts.dir; this.cutoff = opts.cutoff ?? BUILD_CUTOFF;
    this.gapMs = opts.gapMs ?? 400; this.offline = opts.offline ?? false;
    mkdirSync(this.dir, { recursive: true });
    this.jar = join(this.dir, `cookies-${process.pid}`);
  }
  private guard(date: string, what: string) {
    if (!/^\d{4}-\d\d-\d\d$/.test(date) || new Date(date).toISOString().slice(0, 10) !== date) throw new Error(`bad date ${date}`);
    if (date > this.cutoff) throw new CutoffError(`${what} ${date} is after the cutoff ${this.cutoff}`);
  }
  /** One request at a time, however many callers there are. */
  private get(path: string, valid: (b: string) => boolean): Promise<string> {
    const run = this.queue.then(() => this.fetch(path, valid));
    this.queue = run.catch(() => undefined);
    return run;
  }
  private async fetch(path: string, valid: (b: string) => boolean): Promise<string> {
    let why = '';
    for (let i = 0; i < 6; i++) {
      const wait = this.last + this.gapMs - Date.now();
      if (wait > 0) await sleep(wait);
      const r = await curl(['-b', this.jar, '-c', this.jar, BASE + path]);
      this.last = Date.now();
      const good = r.ok && valid(r.body);
      appendFileSync(join(this.dir, 'requests.log'), `${new Date().toISOString()}\t${good ? 'ok' : 'retry'}\t${r.body.length}\t${BASE}${path}\n`);
      if (good) return r.body;
      if (r.ok && /Pagina non trovata/.test(r.body)) throw new MissingError(path);
      why = r.err || 'unexpected page';
      await sleep(300 * 2 ** i);
    }
    throw new Error(`failed: ${path}: ${why}`);
  }
  private async cached(name: string, keep: boolean, make: () => Promise<string>): Promise<string> {
    const h = createHash('sha1').update(name).digest('hex').slice(0, 2), f = join(this.dir, h, name);
    if (keep && existsSync(f)) return readFileSync(f, 'utf8');
    if (this.offline) throw new NotCachedError(name);
    const body = await make();
    if (keep) { mkdirSync(join(this.dir, h), { recursive: true }); writeFileSync(f, body); }
    return body;
  }
  /** A page may still change until its day is over, so it is not kept before then. */
  private settled = (date: string) => date < new Date(Date.now() - 864e5).toISOString().slice(0, 10);

  /** Issues published on a date: usually one, none on Sundays and holidays. */
  async issuesOn(date: string): Promise<IssueKey[]> {
    this.guard(date, 'issue');
    const year = date.slice(0, 4), rows = await this.cached(`issues-${year}.json`, this.settled(`${year}-12-31`), async () => {
      const all = parseArchive(await this.get(`/ricercaArchivioCompleto/serie_generale/${year}`, b => b.includes('elenco_gazzette')));
      return JSON.stringify(all.filter(i => i.date <= this.cutoff));
    });
    return (JSON.parse(rows) as IssueKey[]).filter(i => i.date === date);
  }
  async issue(key: IssueKey): Promise<Issue> {
    this.guard(key.date, 'issue');
    const html = await this.cached(`${key.date}_${key.number}.html`, this.settled(key.date),
      () => this.get(key.path, b => b.includes('class="risultato"') && b.includes('</html>')));
    return parseIssue(html, key);
  }
  /** Original text of an act. Only the text is kept, never notices printed around it. */
  async act(e: Entry): Promise<{ act: Act; doubts: string[]; pages: number }> {
    this.guard(e.date, 'act published');
    const id = `${e.date}_${e.code}`;
    const q = `originario?atto.dataPubblicazioneGazzetta=${e.date}&atto.codiceRedazionale=${e.code}`;
    const read = async (key: string, path: string) => JSON.parse(await this.cached(`${id}.${key}.json`, true, async () =>
      JSON.stringify(parsePart(await this.get(path, b => b.includes('dettaglio_atto_testo') && b.includes('</html>')))))) as { annex: string; text: string };
    const index = parseIndex(await this.cached(`${id}.index.html`, this.settled(e.date), () =>
      this.get(`/atto/serie_generale/caricaAlberoArticoli/${q}`, b => b.includes('</html>'))));
    const parts: { annex: string; text: string }[] = [];
    for (const p of index) parts.push(await read(createHash('sha1').update(p.path).digest('hex').slice(0, 12), p.path));
    // An act of one article has an empty index: its text is on the page the site opens first.
    if (!index.length) parts.push(await read('whole', `/atto/serie_generale/caricaArticoloDefault/${q}&atto.tipoProvvedimento=${encodeURIComponent(e.heading.replace(/\s+\d.*$/, ''))}`));
    return { ...buildAct(e, parts), pages: parts.length };
  }
}
