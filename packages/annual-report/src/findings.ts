import type { XEl } from './xml.ts';
export type Severity = 'error' | 'warning' | 'info';
/** Which body of rules says so. */
export type Source = 'xbrl' | 'esef' | 'accounting' | 'text' | 'ifrs18';
export interface Evidence { factIdx?: number; file?: string; line?: number; /** source offsets of the element that shows it */ pos?: number; end?: number; page?: number; elementId?: string; shown?: string; label?: string; value?: string }
export interface Finding { code: string; severity: Severity; source: Source; message: string; /** Rule text, e.g. "ESEF Reporting Manual G2.2.1". */ ref?: string; evidence: Evidence[]; /** 0-1: probability this is a true error. Format rules are 1. */ confidence: number; el?: XEl }
