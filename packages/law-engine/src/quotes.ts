/** Take quoted law out of an instruction, so numbering and punctuation inside it cannot confuse the reader. */
export interface Masked { text: string; quotes: string[]; broken: boolean }
/** Close a whole new unit as the editors do when the act leaves its full stop outside the quotes. */
export const closed = (s: string) => /[.;:,!?\]]\s*$|[.;]\s*[)"»]\s*$/.test(s) ? s : `${s.trimEnd()}.`;
export const Q = (i: number) => `\u27e6${i}\u27e7`;
export const QRE = '\u27e6(\\d+)\u27e7';

export function mask(src: string): Masked {
  const quotes: string[] = [];
  let out = '', buf = '', depth = 0, broken = false;
  // Acts mix «...» with "..."; whichever opens first at the top level must close.
  const PAIR: Record<string, string> = { '«': '»', '“': '”', '"': '"' };
  let open = '', close = '';
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (!depth) {
      if (PAIR[c] && (c !== '"' || src.includes('"', i + 1))) { open = c; close = PAIR[c]!; depth = 1; } else out += c;
    } else if (c === close && !--depth) { quotes.push(buf); out += Q(quotes.length - 1); buf = ''; }
    else { if (c === open && open !== close) depth++; buf += c; }
  }
  if (depth) { broken = true; quotes.push(buf); out += Q(quotes.length - 1); }
  return { text: out, quotes: quotes.map(q => q.trim()), broken };
}
