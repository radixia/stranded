/** Take quoted law out of an instruction, so numbering and punctuation inside it cannot confuse the reader. */
export interface Masked {
  text: string; quotes: string[];
  /** Quotes whose end had to be guessed, because the act opens or closes them wrongly. */
  bad: Set<number>;
}
/** Mark in edited text: no sentence starts here for the edits that follow. Removed at the end. */
export const JOIN = '\u2060';
/** Mark text that the editors copy as printed, without adding a full stop. */
export const OPEN_END = (s: string) => /[.;:,!?\]\s]$/.test(s) ? s : s + JOIN;
/** Close a whole new unit as the editors do when the act leaves its full stop outside the quotes. */
export const closed = (s: string) => /[.;:,!?\]\u2060]\s*$|[.;]\s*[)"»]\s*$/.test(s) ? s : `${s.trimEnd()}.`;
export const Q = (i: number) => `\u27e6${i}\u27e7`;
export const QRE = '\u27e6(\\d+)\u27e7';

/** After a quote that was never closed: the next line that is again an instruction. */
const NEXT_ORDER = /\n(?=(?:\S{1,12}[).] )?(?:al |all'|alla |alle |ai |agli |dopo |prima |il |la |le |l'|i |gli |e' |sono |nel )[^\n]*(?:sostituit|inserit|aggiunt|soppress|abrogat|modificazioni))/i;
/** What stands right after a closing mark in an instruction. */
const AFTER_CLOSE = /^\s*(?:[;.,]?\s*(?:\n|$)|(?:,? ?(?:e'|è|sono) (?:sostituit|inserit|aggiunt|soppress|abrogat)))/;

/**
 * Acts mix « » with " and nest them. Each mark is matched by its own kind; a straight
 * mark opens or closes according to what touches it. A mark closed by the wrong kind, or
 * never closed, ends where the instruction plainly goes on, and is reported in `bad`.
 */
export function mask(src: string): Masked {
  const quotes: string[] = [], bad = new Set<number>();
  let text = '', i = 0, ended = -1, printed = 0;
  const take = (from: number, to: number, ok: boolean) => {
    let q = src.slice(from, to).trim();
    // One quotation printed with both kinds of mark.
    if (/^«[^«»]*»$/.test(q) || /^"[^"]*"$/.test(q)) q = q.slice(1, -1).trim();
    quotes.push(q); if (!ok) bad.add(quotes.length - 1);
    text += Q(quotes.length - 1); printed = text.length;
  };
  while (i < src.length) {
    const c = src[i]!;
    // A closing mark with no opening one: the text before was closed a paragraph too soon.
    if (c === '»' && ended >= 0 && /^[;.,]?\s*\n\s*(?:\d|[a-z]{1,2}\))/.test(src.slice(ended, ended + 12))) {
      const n = quotes.length - 1;
      quotes[n] = `${quotes[n]}${src.slice(ended, i)}`.trim(); bad.add(n);
      text = text.slice(0, printed); i = ended = i + 1; continue;
    }
    if (c !== '«' && c !== '“' && c !== '"' || c === '"' && /[^\s(:'«]/.test(src[i - 1] ?? ' ') && /[\s;,.]/.test(src[i + 1] ?? ' ')) { text += c; i++; continue; }
    const e = end(src, i);
    if (e.at >= 0) { take(i + 1, e.at, e.ok); i = ended = e.at + 1; continue; }
    const rest = src.slice(i + 1), m = NEXT_ORDER.exec(rest);
    const stop = i + 1 + (m ? m.index : rest.length);
    take(i + 1, stop, false); i = ended = stop;
  }
  return { text, quotes, bad };
}

function end(src: string, from: number): { at: number; ok: boolean } {
  const stack = [src[from]!];
  for (let i = from + 1; i < src.length; i++) {
    const c = src[i]!, top = stack[stack.length - 1]!;
    if (c === '«' || c === '“') stack.push(c);
    else if (c === '»' || c === '”') {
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
