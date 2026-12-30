import { applyAll } from './apply.ts';
import { canon } from './compare.ts';
import type { Edit } from './directives.ts';
import type { Article } from './model.ts';
import type { Quoted } from './shown.ts';
import { judge, type Unit } from './score.ts';

/** What one act does to one article on one day. */
export interface Share { unit: Unit; order: string; from: Article | undefined; before: Article | undefined; official: Article | undefined; edits: Edit[] }
export type Days = Map<string, Share[]>;
/** `order`: day and number of publication, so that the acts of one article and day come in the order they were published. */
export const share = (days: Days, s: Share) => { const k = [s.unit.target, s.unit.annex, s.unit.article, s.unit.date].join('|'); days.set(k, [...days.get(k) ?? [], s]); };

/**
 * Two acts can change one article on the same day, and the official text of that day holds both. An act that looks
 * wrong alone is judged again on the text they give together, one after the other. Right together is right for each,
 * with the doubts of all; otherwise the first judgement stands.
 */
export function settleDays(days: Days) {
  for (const all of days.values()) {
    if (new Set(all.map(s => s.unit.act)).size < 2 || !all.some(s => /^wrong/.test(s.unit.status))) continue;
    const doubts: string[] = [], done: Quoted[] = [];
    let text = all[0]!.from;
    for (const s of [...all].sort((a, b) => a.order < b.order ? -1 : 1)) { const r = applyAll(text, s.edits); text = r.article; done.push(...r.edits); doubts.push(...r.edits.flatMap(e => e.doubts)); }
    if (!text || canon(text) !== canon(all[0]!.official)) continue;
    for (const s of all) if (/^wrong/.test(s.unit.status)) { delete s.unit.diff; delete s.unit.editorOnly; judge(s.unit, s.before, text, s.official, [...s.unit.reasons, ...doubts], done, all[0]!.from); }
  }
}
