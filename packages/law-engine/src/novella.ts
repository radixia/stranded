import { NUM } from './model.ts';
import { normNum } from './structure.ts';

/** Heading of an article printed inside quoted text. */
export const ART_HEAD = `Art(?:icolo|\\.)\\s*(${NUM}(?:\\. ?\\d+(?=\\s*\\())?)\\s*\\.?`;
/** "98-ter. 1" is the same label as "98-ter.1". */
export const artId = (s: string) => normNum(s.replace(/\.\s+(?=\d)/, '.'));
/** Where each new article starts: at a line start, or after a full stop. */
export const ART_SPLIT = new RegExp(`(?=(?:^|\\n|(?<=[.;»")] ))\\s*Art\\.\\s*${NUM}\\s*\\.?\\s*(?:\\(|[-–]|\\n|\\d+\\.|[A-Z]))`);
export function articleIds(text: string): string[] {
  const head = new RegExp(`^\\s*"?${ART_HEAD}`, 'i');
  return text.split(ART_SPLIT).map(p => head.exec(p)?.[1]).filter(x => x !== undefined).map(artId);
}
