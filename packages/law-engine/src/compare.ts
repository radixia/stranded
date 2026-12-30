import { flat, type Article } from './model.ts';

/**
 * What "exactly" means: every word, figure and punctuation mark, in order.
 * Set aside only what is not law: spacing, and the wording of Normattiva's own
 * placeholder for a repealed unit ("COMMA ABROGATO DAL D.LGS. ...").
 */
const PLACE = /\b(COMMA|LETTERA|NUMERO|PERIODO|ARTICOLO|RUBRICA|CAPOVERSO|PUNTO|PROVVEDIMENTO)\s*\(?(?:ABROGAT|SOPPRESS)[OA]\)?(?:\s+(?:DAL|DALLA|DALL'|DAI|DALLE)[^;:]{0,90}?\b[Nn]\. ?\d+(?:\s*,? ?(?:COME MODIFICAT|CONVERTIT)[OA][^a-z]*?N\. ?\d+)*)?\s*\)?\.?;?/g;
export function canon(a: Article | undefined): string {
  if (!a) return '';
  return flat(a)
    .replace(PLACE, '[$1 ABROGATO]').replace(/\[+(\w+ ABROGATO)\]+/g, '[$1]')
    .replace(/\[PROVVEDIMENTO/g, '[ARTICOLO').replace(/\](?: ?[.;])/g, ']')
    .replace(/\s*"\s*/g, '"')
    // Spacing: "artistico,i cui" and "dell' Unita'" are how a line was typed, not what the law says.
    .replace(/([,;:])(?=\p{L})/gu, '$1 ').replace(/(\p{L})' (?=\p{Lu})/gu, "$1'").replace(/\b(dell|all|dall|nell|sull|coll|un|quest|quell|l|d) ?' (?=\p{L})/giu, "$1'")
    .replace(/(?<=\p{Ll}{2}\.)(?=\p{Lu}\p{Ll}+ )/gu, ' ').replace(/<<\s*/g, '<<').replace(/\s*>>/g, '>>')
    .replace(/\s+/g, ' ').replace(/ ([,;.:)])/g, '$1').replace(/([(«]) /g, '$1').replace(/ »/g, '»').trim();
}

export interface Diff { at: number; mine: string; official: string }
export function firstDiff(a: string, b: string): Diff | undefined {
  if (a === b) return undefined;
  let i = 0; while (a[i] === b[i]) i++;
  const f = Math.max(0, i - 50);
  return { at: i, mine: a.slice(f, i + 90), official: b.slice(f, i + 90) };
}
