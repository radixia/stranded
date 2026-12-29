/** What the page looks like to a reader, independent of tags. Built by layout.ts from HTML tables or from positioned text (PDF conversions). */
import type { XEl } from './xml.ts';
export interface NumTok { text: string; value: number; /** negative by brackets, minus or trailing minus */ neg: boolean; decimalsShown: number; percent: boolean; dash: boolean; /** innermost elements that hold the text */ els: XEl[]; factIdx?: number }
export interface Period { instant?: string; start?: string; end?: string }
export interface Column { index: number; header: string; period?: Period; /** e.g. "of which related parties", "Notes", "Change %" */ role: 'value' | 'note' | 'percent' | 'other' }
export interface Row { page: number; y: number; label: string; labelEls: XEl[]; indent: number; bold: boolean; note?: string; cells: (NumTok | undefined)[] }
export type StatementKind = 'position' | 'income' | 'comprehensive' | 'cashflow' | 'equity' | 'other';
export interface Table { id: string; page: number; title: string; kind: StatementKind; consolidated?: boolean; scale: number; currency?: string; columns: Column[]; rows: Row[] }
export interface Block { page: number; y: number; text: string; el: XEl; heading: 0 | 1 | 2 | 3; numbers: NumTok[] }
export interface Page { n: number; el?: XEl; text: string }
export interface Layout { mode: 'html' | 'positioned'; lang: 'it' | 'en' | string; pages: Page[]; tables: Table[]; blocks: Block[]; pageOf(el: XEl): number }
