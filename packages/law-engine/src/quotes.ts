import { LATIN } from './model.ts';
/** Take quoted law out of an instruction, so numbering and punctuation inside it cannot confuse the reader. */
export interface Masked {
  text: string; quotes: string[];
  /** Quotes whose end had to be guessed, because the act opens or closes them wrongly. */
  bad: Set<number>;
}
/** Close a whole new unit as the editors do when the act leaves its full stop outside the quotes. */
export const closed = (s: string) => /[.;:,!?\]]\s*$|[.;]\s*[)"»]\s*$/.test(s) ? s : `${s.trimEnd()}.`;
export const Q = (i: number) => `\u27e6${i}\u27e7`;
export const QRE = '\u27e6(\\d+)\u27e7';

/** After a quote that was never closed: the next line that is again an instruction. */
const NEXT_ORDER = /\n(?=(?:\S{1,12}[).] )?(?:al |all'|alla |alle |ai |agli |dopo |prima |il |la |le |l'|i |gli |e' |sono |nel )[^\n]*(?:sostituit|inserit|aggiunt|soppress|abrogat|modificazioni))/i;
/** The same on one line, for items that go on with the letters of the act itself: "...: dieci anni; aaa) gli articoli 13 e 14 sono abrogati". */
const NEXT_ITEM = /(?<=[;.] )(?=[a-z]{1,3}(?:-\w+)?\) (?:all'|agli |dopo |l'|gli )articol[oi] [^«\n]{0,160}?(?:sostituit|inserit|aggiunt|soppress|abrogat|modificazioni))/i;
/** Several new articles, each with an opening mark, and one closing mark for all. */
const AGAIN = /^(\s*Art\. \d[^]*[.;]\s*)«(?=Art\. \d)/, marks = (s: string, c: string) => s.split(c).length;
/** What stands right after a closing mark in an instruction. */
const AFTER_CLOSE = /^\s*(?:[;.,]?\s*(?:\n|$)|(?:,? ?(?:e'|è|sono) (?:sostituit|inserit|aggiunt|soppress|abrogat)))/;

/**
 * Acts mix « » with " and nest them. Each mark is matched by its own kind; a straight
 * mark opens or closes according to what touches it. A mark closed by the wrong kind, or
 * never closed, ends where the instruction plainly goes on, and is reported in `bad`.
 */
export function mask(src: string): Masked {
  // "le parole: »testo»": the opening mark printed the wrong way round.
  src = src.replace(/(?<=\b(?:parol[ae]|seguent[ei]|periodo):? )»(?=[^\s»;.,][^«»]*»)/g, '«')
    // Guillemets made of two single marks, "‹‹testo››" or "<<testo>>".
    .replace(/‹\u200b?‹|<<(?=\S)/g, '«').replace(/›\u200b?›|(?<=\S)>>/g, '»');
  // "e' inserito il seguente: 1-bis. «Testo»": the label printed before the mark.
  src = src.replace(new RegExp(`(?<=(?:inserit|aggiunt|sostituit)[oaie] (?:da(?:l|i|lle|lla) |i[l]? |l[ae] )?seguent[ei]:\\s*)(\\d+(?:-(?:${LATIN}))?\\.|[a-z]{1,2}(?:-(?:${LATIN}))?\\)) ?([«"])(?=\\p{Lu})`, 'gu'), '$2$1 ');
  // "e' aggiunto il seguente: 2-bis. Testo»": closed, never opened.
  src = src.replace(new RegExp(`(?<=(?:inserit|aggiunt|sostituit)[oaie] (?:da(?:l|i|lle|lla) |i[l]? |l[ae] )?seguent[ei]:\\s*)(?=(?:\\d+(?:-(?:${LATIN}))?\\.|[a-z]{1,2}(?:\\)|-(?:${LATIN})\\)?)) [^«»]*»)`, 'gu'), '«');
  // «"4-bis. "Testo".»: the mark printed on both sides of the label, closed once.
  src = src.replace(new RegExp(`(?<=seguent[ei]:\\s*)(["«]\\d+(?:-(?:${LATIN}))?\\. )["«](?=\\p{Lu}[^"«»]*["»][;.,]?\\s*(?:\\n|$))`, 'gu'), '$1');
  const quotes: string[] = [], bad = new Set<number>();
  let text = '', i = 0, ended = -1, printed = 0;
  const take = (from: number, to: number, ok: boolean) => {
    let q = src.slice(from, to).trim();
    // One quotation printed with both kinds of mark.
    if (AGAIN.test(q) && marks(q, '«') === marks(q, '»') + 1) { q = q.replace(AGAIN, '$1'); ok = false; }
    if (/^«[^«»]*»$/.test(q) || /^"[^"]*"$/.test(q)) q = q.slice(1, -1).trim();
    quotes.push(q); if (!ok) bad.add(quotes.length - 1);
    text += Q(quotes.length - 1); printed = text.length;
  };
  while (i < src.length) {
    const c = src[i]!;
    // "sono inseriti i seguenti: Art. 7-undecies (...)": new articles printed without marks.
    if (c === 'A' && /seguent[ei]:\s+$/i.test(src.slice(Math.max(0, i - 14), i)) && /^Art\. \d/.test(src.slice(i, i + 7))) {
      const m = NEXT_ORDER.exec(src.slice(i)), stop = i + (m ? m.index : src.length - i);
      take(i, stop, false); i = ended = stop; continue;
    }
    // A closing mark with no opening one: the text before was closed a paragraph too soon.
    if (c === '»' && ended >= 0 && /^[;.,]?(?:\s*\n\s*(?:\d|[a-z]{1,2}\))| \d+(?:-[a-z]+)?\. )/.test(src.slice(ended, ended + 24))) {
      const n = quotes.length - 1;
      quotes[n] = `${quotes[n]}${src.slice(ended, i).replace(/[.;]$/.test(quotes[n]!) ? /^[;.,]/ : /^$/, '')}`.trim(); bad.add(n);
      text = text.slice(0, printed); i = ended = i + 1; continue;
    }
    if (c !== '«' && c !== '“' && c !== '"' || c === '"' && /[^\s(:'«]/.test(src[i - 1] ?? ' ') && /[\s;,.]/.test(src[i + 1] ?? ' ')) { text += c; i++; continue; }
    let e = end(src, i);
    if (e.at < 0) { const lax = end(src, i, true); if (lax.at >= 0 && !NEXT_ORDER.test(src.slice(i, lax.at + 40))) e = lax; }
    if (e.at >= 0) { take(i + 1, e.at, e.ok); i = ended = e.at + 1; continue; }
    const rest = src.slice(i + 1), m = NEXT_ORDER.exec(rest);
    const near = NEXT_ITEM.exec(rest.slice(0, m?.index)), stop = i + 1 + (near ? near.index : m ? m.index : rest.length);
    take(i + 1, stop, false); i = ended = stop;
  }
  return { text, quotes, bad };
}

/** `lax`: a mark inside was never closed, so the first one that the verb of the instruction follows ends the quotation. */
function end(src: string, from: number, lax = false): { at: number; ok: boolean } {
  const stack = [src[from]!];
  for (let i = from + 1; i < src.length; i++) {
    const c = src[i]!, top = stack[stack.length - 1]!;
    // "«Art. 5 ... «Art. 6 ...»": the second mark opens nothing.
    if (c === '«' && stack.length === 1 && AGAIN.test(src.slice(from + 1, i + 8))) continue;
    if (c === '«' || c === '“') stack.push(c);
    else if (c === '»' || c === '”') {
      if (lax && stack.length > 1 && /^,? ?(?:e'|è|sono) (?:sostituit|soppress|inserit|aggiunt|abrogat)/.test(src.slice(i + 1, i + 24))) return { at: i, ok: false };
      const mate = stack.lastIndexOf(c === '»' ? '«' : '“');
      if (mate >= 0) { stack.length = mate; if (!mate) return { at: i, ok: true }; }
      else if (stack.length === 1 && AFTER_CLOSE.test(src.slice(i + 1, i + 40))) return { at: i, ok: false };
    } else if (c === '"') {
      const opens = /[\s(]/.test(src[i - 1]!) && /[\p{L}\p{N}«(]/u.test(src[i + 1] ?? ' ');
      if (opens) stack.push(c);
      else if (top === '"') { stack.pop(); if (!stack.length) return { at: i, ok: true }; }
      else if (stack.length === 1 && AFTER_CLOSE.test(src.slice(i + 1, i + 40))) return { at: i, ok: false };
    }
  }
  return { at: -1, ok: false };
}
