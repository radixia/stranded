/** Italian law as a tree: article > comma > letter > number > sub-number. */
export type Kind = 'rubric' | 'comma' | 'letter' | 'number' | 'sub';
export interface Node {
  kind: Kind;
  /** Label without punctuation: "2-bis", "a", "1". Empty for unnumbered commas. */
  num: string;
  /** The label exactly as printed ("2-bis.", "a)"). */
  label: string;
  /** Text before any children. */
  text: string;
  kids: Node[];
  /** Closing text after the children, if any. */
  tail: string;
  /** Added by the act being applied, so ordinals skip it. */
  fresh?: boolean;
}
export interface Article {
  /** "" for the body of the act, else the annex or code name. */
  annex: string;
  /** "25-octies.1", always lower case. */
  id: string;
  label: string;
  nodes: Node[];
  /** Clean source lines, before the tree was built. */
  raw: string[];
  /** Numbers of Normattiva's update notes, whose inline markers are not law. */
  notes: string[];
  /** The text itself shows a hole: a heading with nothing under it, or a list that starts at b). It cannot be compared. */
  incomplete?: boolean;
  /** An annex whose source has tables: their layout is not the same in every printing. */
  tables?: boolean;
  /** Units that Normattiva's export left out and whose place is not certain. */
  lost?: string[];
}
export interface Act {
  /** Normattiva's later note on whether a decree-law was converted. Only for scoring: on publication day nobody knows it, so no edit may use it. */
  fate?: string;
  urn: string;
  type: string;
  title: string;
  published: string;
  articles: Article[];
  /** Text after the last article (place, date, signatures). */
  closing: string;
}
export const node = (kind: Kind, num: string, label: string, text = '', kids: Node[] = [], tail = ''): Node =>
  ({ kind, num, label, text, kids, tail });

export const LATIN = '(?:bis|ter|quater|quinquies|sexies|septies|octies|novies|nonies|decies|undecies|duodecies|terdecies|quaterdecies|quinquiesdecies|quindecies|sexiesdecies|sexdecies|septiesdecies|septdecies|octiesdecies|octodecies|noviesdecies|novodecies|vicies|semel|unvicies|duovicies|tervicies|quatervicies|quinquiesvicies|sexiesvicies|septiesvicies|octiesvicies|noviesvicies|tricies|\\w+(?:decies|vicies|tricies|viciessemel))(?![a-z])';
/** Letters after "zz": "aaa", "rrr". */
export const TRIPLE = [...'abcdefghijklmnopqrstuvwxyz'].map(c => c.repeat(3)).join('|');
/** The letters of a list: "a", "bb", "ccc". */
export const LETTERS = `[a-z]{1,2}|${TRIPLE}`;
/** "5", "25-octies.1", "1-bis" */
export const NUM = `\\d+(?:[ -](?:${LATIN})(?:\\d(?!\\d))?)?(?:\\.\\d+)*(?:[ -](?:${LATIN}))?`;

export function flat(a: Article | Node[]): string {
  const out: string[] = [];
  const walk = (n: Node) => { out.push(n.label, n.text); n.kids.forEach(walk); out.push(n.tail); };
  (Array.isArray(a) ? a : a.nodes).forEach(walk);
  return out.join(' ').replace(/\s+/g, ' ').trim();
}
/** "dell' articolo" is "dell'articolo": how a line was typed, not what it says. "societa' e" is left alone. */
export const elide = (s: string) => s.replace(/(\p{L})' (?=\p{Lu})/gu, "$1'").replace(/\b(dell|all|dall|nell|sull|coll|un|quest|quell|l|d) ?' (?=\p{L})/giu, "$1'");
export const clone = <T>(x: T): T => structuredClone(x);
