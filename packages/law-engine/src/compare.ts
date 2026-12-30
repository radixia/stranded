import { elide, flat, type Article } from './model.ts';

/**
 * What "exactly" means: every word, figure and punctuation mark, in order.
 * Set aside only what is not law: spacing, and the wording of Normattiva's own
 * placeholder for a repealed unit ("COMMA ABROGATO DAL D.LGS. ..."), be it part
 * of an article or of an annex ("TABELLA ABROGATA DALLA L. ..."). A whole article,
 * annex or act repealed is one thing, whichever of these words the editors print.
 */
const PLACE = /\b(COMMA|LETTERA|NUMERO|PERIODO|ARTICOLO|RUBRICA|CAPOVERSO|PUNTO|VOCE|TABELLA|ALLEGATO|PARTE|SEZIONE|PROVVEDIMENTO)\s*\(?(?:ABROGAT|SOPPRESS)[OA]\)?(?:\s+(?:DAL|DALLA|DALL'|DAI|DALLE)(?:[^a-z;:]|gennaio|febbraio|marzo|aprile|maggio|giugno|luglio|agosto|settembre|ottobre|novembre|dicembre){0,90}?\b[Nn]\. ?\d+(?:\s*,? ?(?:COME MODIFICAT|CONVERTIT)[OA][^a-z]*?N\. ?\d+)*)?\s*\)?\.?;?/g;
export function canon(a: Article | undefined): string {
  if (!a) return '';
  return elide(flat(a))
    .replace(PLACE, '[$1 ABROGATO]').replace(/\[+(\w+ ABROGATO)\]+/g, '[$1]')
    .replace(/\[(?:PROVVEDIMENTO|TABELLA|ALLEGATO)(?= ABROGATO)/g, '[ARTICOLO').replace(/\](?: ?[.;])/g, ']').replace(/ ABROGATO\](?=[\w[])/g, '$& ')
    .replace(/\s*"\s*/g, '"')
    // Spacing: "artistico,i cui" and "dell' Unita'" are how a line was typed, not what the law says.
    .replace(/([,;:])(?=\p{L})/gu, '$1 ')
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
