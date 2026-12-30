/** Take quoted law out of an instruction, so numbering and punctuation inside it cannot confuse the reader. */
export interface Masked { text: string; quotes: string[]; broken: boolean }
/** Working mark, removed once an act's edits are made (see apply.ts). */
export const JOIN = '\u2060';
/** Mark a text that the editors copy without adding a full stop. */
export const OPEN_END = (s: string) => /[.;:,!?\]\s]$/.test(s) ? s : s + JOIN;
/** Close a whole new unit as the editors do when the act leaves its full stop outside the quotes. */
export const closed = (s: string) => /[.;:,!?\]\u2060]\s*$|[.;]\s*[)"»]\s*$/.test(s) ? s : `${s.trimEnd()}.`;
export const Q = (i: number) => `\u27e6${i}\u27e7`;
export const QRE = '\u27e6(\\d+)\u27e7';

export function mask(src: string): Masked {
  const quotes: string[] = [];
  let out = '', buf = '', depth = 0, broken = false;
  const guill = src.includes('«');
  const open = guill ? '«' : src.includes('“') ? '“' : '"';
  const close = guill ? '»' : src.includes('“') ? '”' : '"';
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (open === close && c === open) {
      if (depth) { depth = 0; quotes.push(buf); out += Q(quotes.length - 1); buf = ''; } else depth = 1;
    } else if (c === open) { if (depth++) buf += c; }
    else if (c === close && depth) {
      if (--depth) buf += c; else { quotes.push(buf); out += Q(quotes.length - 1); buf = ''; }
    } else if (depth) buf += c; else out += c;
  }
  if (depth) { broken = true; quotes.push(buf); out += Q(quotes.length - 1); }
  return { text: out, quotes: quotes.map(q => q.trim()), broken };
}
