import { LATIN, NUM } from './model.ts';
import { normNum } from './structure.ts';

/** Heading of an article printed inside quoted text. */
export const ART_HEAD = `Art(?:icolo|[.-]| (?=\\d))\\s*(${NUM}(?:\\. ?\\d+(?=\\s*\\())?)\\s*\\.?`;
/** "98-ter. 1" is the same label as "98-ter.1". */
export const artId = (s: string) => normNum(s.replace(/\.\s+(?=\d)/, '.'));
/** Where each new article starts: at a line start, or after a full stop. */
export const ART_SPLIT = new RegExp(`(?=(?:^|\\n|(?<=[.;»")] ))\\s*Art\\.\\s*${NUM}\\s*\\.?\\s*(?:\\(|[-–]|\\n|\\d+\\.|[A-Z])|(?<=\\s)Art\\.\\s*${NUM}\\s*\\.?\\s*\\([A-Z])`);
export function articleIds(text: string): string[] {
  const head = new RegExp(`^\\s*"?${ART_HEAD}`, 'i');
  return text.split(ART_SPLIT).map(p => head.exec(p)?.[1]).filter(x => x !== undefined).map(artId);
}
/** The heading of a chapter, up to its first article: it is not part of any article. */
const CHAPTER = new RegExp(`(^|\\n|[.;»")]\\s)\\s*(?:(?:Libro|Parte|Titolo|Capo|Sezione)\\s+[IVXL\\d]+(?:[ -]?(?:${LATIN}))?(?:\\.\\d+)?(?![\\p{L}\\d])(?:(?!\\sArt\\.)[^.;\\n]|[.\\n](?!\\s*\\d)){0,300}?)+(?=\\s*Art\\.\\s*${NUM})`, 'gu');
/**
 * New articles as the reader of whole articles expects them: without the chapter headings around
 * them; "493-quater (Titolo)" gets its "Art."; "Art. 98-ter. 1 (Titolo)" loses the space inside its number.
 * `sure`: the instruction itself says that the text is an article.
 */
export function withHeads(text: string, sure = false): string {
  return text
    .replace(CHAPTER, '$1')
    .replace(new RegExp(`^(\\s*)(${NUM})(?=\\s*\\.?\\s*${sure ? '(?:\\(|\\S)' : '\\('})`), '$1Art. $2')
    .replace(/(^|\n|[.;»")] )(\s*Art\.\s*\d+-\w+)\.\s(\d+)(?=\.?\s*\()/g, '$1$2.$3');
}
