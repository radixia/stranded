import { NUM } from './model.ts';
import { normNum } from './structure.ts';

/** Heading of an article printed inside quoted text. */
export const ART_HEAD = `Art(?:icolo|\\.)\\s*(${NUM})\\s*\\.?`;
/** Where each new article starts: at a line start, or after a full stop. */
export const ART_SPLIT = new RegExp(`(?=(?:^|\\n|(?<=[.;»")] ))\\s*Art\\.\\s*${NUM}\\s*\\.?\\s*(?:\\(|[-–]|\\n|\\d+\\.|[A-Z]))`);
export function articleIds(text: string): string[] {
  const head = new RegExp(`^\\s*"?${ART_HEAD}`, 'i');
  return text.split(ART_SPLIT).map(p => head.exec(p)?.[1]).filter(x => x !== undefined).map(normNum);
}
/**
 * New articles as the reader of whole articles expects them: "493-quater (Titolo)" gets its "Art.",
 * "Art. 98-ter. 1 (Titolo)" loses the space inside its number.
 */
export function withHeads(text: string): string {
  return text
    .replace(new RegExp(`^(\\s*)(${NUM})(?=\\s*\\.?\\s*\\()`), '$1Art. $2')
    .replace(/(^|\n|[.;»")] )(\s*Art\.\s*\d+-\w+)\.\s(\d+)(?=\.?\s*\()/g, '$1$2.$3');
}
