import { createHash } from 'node:crypto';
import type { Clause, ClientDocument, DocumentKind } from './domain.ts';

const KINDS: DocumentKind[] = ['contratto', 'policy', 'controllo', 'modello-231'];
/** Plain text with a short head between "---" lines: id, client, kind, title, date, invented. */
export function readDocument(source: string): ClientDocument {
  const m = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(source);
  if (!m) throw new Error('documento senza intestazione');
  const head = new Map(m[1]!.split(/\r?\n/).map(l => [l.slice(0, l.indexOf(':')).trim(), l.slice(l.indexOf(':') + 1).trim()]));
  const need = (k: string) => { const v = head.get(k); if (!v) throw new Error(`intestazione senza "${k}"`); return v; };
  const kind = need('kind') as DocumentKind;
  if (!KINDS.includes(kind)) throw new Error(`tipo di documento sconosciuto: ${kind}`);
  return { id: need('id'), client: need('client'), kind, title: need('title'), date: head.get('date') || undefined, invented: head.get('invented') === 'true', text: m[2]!.replace(/\r\n/g, '\n') };
}

const NUM = '\\d{1,3}(?:\\.\\d{1,3}){0,3}(?:[- ]?(?:bis|ter|quater))?';
const HEADED = new RegExp(`^(?:(?:art(?:icolo|\\.)|clausola|sezione|capitolo|punto|§)\\s*(${NUM}|[IVXLC]+)\\s*[.):–-]*\\s*|(${NUM})[.)]?\\s+(?=\\S))(.*)$`, 'iu');
const LETTERED = /^(?:PREMESS[EAO]|PREMESSO CHE|ALLEGATO [A-Z0-9]+|DEFINIZIONI|INTRODUZIONE|SCOPO|PARTE (?:GENERALE|SPECIALE)[^\n]*|CONTROLLO [A-Z0-9.-]+[^\n]*)$/iu;
const slug = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);

/**
 * Split at printed numbers and at headings. Lettered items stay with their
 * clause, whose opening words govern them. Text before the first number is "0".
 */
export function splitClauses(doc: ClientDocument): Clause[] {
  const out: Clause[] = [], used = new Map<string, number>();
  let open: { number: string; heading: string; start: number } = { number: '0', heading: '', start: 0 }, part = '', lastTop = 0;
  const close = (end: number) => {
    const raw = doc.text.slice(open.start, end), text = raw.trim();
    if (!text) return;
    const start = open.start + raw.indexOf(text);
    // A bare title has no rule in it, but keeps its place so that nothing is lost.
    let key = open.number || `t-${slug(open.heading) || createHash('sha1').update(text).digest('hex').slice(0, 8)}`;
    const n = (used.get(key) ?? 0) + 1; used.set(key, n);
    if (n > 1) key = `${key}~${n}`;
    out.push({ id: `${doc.id}#${key}`, documentId: doc.id, number: open.number, heading: open.heading, text, start, end: start + text.length });
  };
  let at = 0;
  for (const line of doc.text.split('\n')) {
    const l = line.trim(), m = HEADED.exec(l);
    const n = m && (m[1] ?? m[2])!;
    // "30 giorni ..." at the start of a wrapped line is not a clause number: numbers go up by small steps.
    const top = n ? parseInt(n, 10) : NaN;
    // "Art. 13 GDPR" at the start of a line is a citation, not a heading.
    const title0 = m?.[1] && /^\p{Lu}/u.test(l) && !/^(?:,|d\. ?|c\. ?|l\. ?\d|l\. ?n|del|dell|gdpr|comma|co\.|legge|decreto|cod)/i.test(m[3]!);
    const ok = m && (title0 || !m[1] && ( n!.includes('.') || top >= 1 && top <= lastTop + 2 && /^[\p{Lu}"“«(]/u.test(m[3]!)));
    if (ok || LETTERED.test(l)) {
      close(at);
      if (ok) {
        if (!Number.isNaN(top)) lastTop = top;
        const title = m![3]!.trim();
        open = { number: `${part}${n!.toLowerCase().replace(/\s+/g, '-')}`, heading: title.length <= 90 && !/[.;,]$/.test(title) ? title.replace(/:$/, '') : '', start: at };
      } else {
        // Numbering starts again inside an annex or a part.
        if (/^(?:allegato|parte|controllo)/iu.test(l)) { part = `${slug(l).split('-').slice(0, 2).join('-')}/`; lastTop = 0; }
        open = { number: '', heading: l, start: at };
      }
    }
    at += line.length + 1;
  }
  close(doc.text.length);
  return out;
}
