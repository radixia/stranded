/**
 * The words of this part of the engine. A client document is split into
 * clauses; each clause rests on a legal basis; a change of law that touches
 * that basis has an impact on the clause; impacts are grouped into alerts,
 * which count for nothing until a named person approves them.
 */
import type { Step } from '../directives.ts';

export type DocumentKind = 'contratto' | 'policy' | 'controllo' | 'modello-231';
export interface ClientDocument {
  id: string; client: string; kind: DocumentKind; title: string;
  /** Date of the version, if known: a change already in force on that day cannot touch it. */
  date?: string;
  /** True for the demo documents, which describe no real company or person. */
  invented: boolean;
  text: string;
}
export interface Clause {
  /** "doc#7.2": the printed number when there is one, so that editing one clause leaves the other ids alone. */
  id: string; documentId: string; number: string; heading: string; text: string;
  /** Offsets in the document text. */
  start: number; end: number;
}

/** A comma, letter or number on which a clause relies. Empty: the whole article. */
export type LegalPath = Step[];
export interface LegalBasis {
  clauseId: string;
  act: string; annex: string;
  /** Empty when the clause names only the act. */
  article: string; path: LegalPath;
  source: 'citata' | 'dedotta';
  /** The words of the clause that show it. */
  quote: string; reason: string; topic?: string;
  /** For an inferred basis: the article that the clause itself cites for the same topic. */
  covered?: string;
  /** For an inferred basis: the article covers many subjects besides this one. */
  broad?: true;
  doubts: string[];
}

export type TouchKind = 'aggiunto' | 'abrogato' | 'modificato' | 'rinumerato' | 'non letto';
/** One unit of an article that a change really altered. */
export interface Touch { path: LegalPath; label: string; kind: TouchKind; before: string; after: string; substance: Substance;
  /** The act's own words, when the engine could not apply them. */
  order?: string }
/** formale: numbering, spelling, a new name for the same office. rinvio: only a citation inside the rule changed. */
export type Substance = 'formale' | 'rinvio' | 'sostanziale';

export interface ActInfo {
  urn: string; name: string; title: string; published: string; start: string;
  /** Articles of the act that say how it applies in time. */
  transitional: string[];
  /** Articles that order no edit: rules of its own, which are not compared with the documents. */
  ownArticles: number;
  doubts: string[];
}
/** What one act does to one article. */
export interface LawChange {
  id: string; act: ActInfo;
  target: string; annex: string; targetName: string; article: string;
  kind: 'modifica' | 'abrogazione' | 'articolo nuovo' | 'non letta';
  /** Full text of the article; undefined when unknown or when it did not exist. */
  before?: string; after?: string;
  start: string; substance: Substance; touches: Touch[];
  edits: { clause: string; from: string; ok: boolean; doubts: string[] }[];
  /** What the engine is not sure of. */
  doubts: string[];
}

export type Weight = 'alta' | 'media' | 'bassa';
export interface Impact {
  id: string; clauseId: string; documentId: string; changeId: string;
  basis: LegalBasis; touches: Touch[]; weight: Weight;
  /** Why it matters, or why it was set aside. */
  why: string;
}
/** A link that was found and then set aside. Always kept, with its rule and reason. */
export interface Suppressed extends Impact { rule: SuppressionRule }
export type SuppressionRule =
  | 'documento-successivo' | 'solo-atto' | 'unita-non-toccata' | 'solo-forma' | 'altro-argomento' | 'norma-gia-citata' | 'differenza-non-visibile';

export interface AlertItem { change: LawChange; impacts: Impact[] }
export interface Alert {
  id: string;
  /** Fingerprint of what the approver read. A changed alert needs a new approval. */
  content: string;
  documentId: string; client: string; act: ActInfo; start: string; weight: Weight;
  items: AlertItem[]; doubts: string[]; text: string;
}

export type LawEvent =
  | { type: 'ActPublished'; at: string; act: ActInfo; unplaced: string[] }
  | { type: 'LawChanged'; at: string; change: LawChange }
  | { type: 'ClauseImpacted'; at: string; impact: Impact }
  | { type: 'ImpactSuppressed'; at: string; suppressed: Suppressed }
  | { type: 'AlertProposed'; at: string; alert: Alert }
  | { type: 'AlertApproved'; at: string; alertId: string; content: string; by: string; note?: string }
  | { type: 'AlertRejected'; at: string; alertId: string; content: string; by: string; reason: string };
