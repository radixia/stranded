/** Take quoted law out of an instruction, so numbering and punctuation inside it cannot confuse the reader. */
/** `marks` holds the pair of quotation marks around each quote. */
export interface Masked { text: string; quotes: string[]; broken: boolean; marks: [string, string][] }
/** Working mark, removed once an act's edits are made (see apply.ts). */
export const JOIN = '\u2060';
/** Mark a text that the editors copy without adding a full stop. */
export const OPEN_END = (s: string) => /[.;:,!?\]\s]$/.test(s) ? s : s + JOIN;
/** Close a whole new unit as the editors do when the act leaves its full stop outside the quotes. */
export const closed = (s: string) => /[.;:,!?\]\u2060]\s*$|[.;]\s*[)"»]\s*$/.test(s) ? s : `${s.trimEnd()}.`;
export const Q = (i: number) => `\u27e6${i}\u27e7`;
export const QRE = '\u27e6(\\d+)\u27e7';

export function mask(src: string): Masked {
  const quotes: string[] = [], marks: [string, string][] = [];
  let out = '', buf = '', depth = 0, broken = false;
  const guill = src.includes('«');
  const open = guill ? '«' : src.includes('“') ? '“' : '"';
  const close = guill ? '»' : src.includes('“') ? '”' : '"';
  // Converted decree-laws mix «...» and "...": outside «» the straight marks quote too, if they pair up.
  const mixed = guill && straightOutside(src);
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (mixed && !depth && c === '"') {
      const j = src.indexOf('"', i + 1);
      quotes.push(src.slice(i + 1, j)); marks.push(['"', '"']); out += Q(quotes.length - 1); i = j; continue;
    }
    if (open === close && c === open) {
      if (depth) { depth = 0; quotes.push(buf); marks.push([open, close]); out += Q(quotes.length - 1); buf = ''; } else depth = 1;
    } else if (c === open) { if (depth++) buf += c; }
    else if (c === close && depth) {
      if (--depth) buf += c; else { quotes.push(buf); marks.push([open, close]); out += Q(quotes.length - 1); buf = ''; }
    } else if (depth) buf += c; else out += c;
  }
  if (depth) { broken = true; quotes.push(buf); marks.push([open, close]); out += Q(quotes.length - 1); }
  return { text: out, quotes: quotes.map(q => q.trim()), broken, marks };
}
function straightOutside(src: string): boolean {
  let depth = 0, n = 0;
  for (const c of src) if (c === '«') { if (n % 2) return false; depth++; } else if (c === '»') { if (n % 2) return false; depth = Math.max(0, depth - 1); } else if (c === '"' && !depth) n++;
  return n > 0 && n % 2 === 0;
}
