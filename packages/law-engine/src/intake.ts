import { conversionOf, readConversion, type DecreeEdit } from './conversion.ts';
import { entryIntoForce } from './dates.ts';
import { readAll } from './coverage.ts';
import type { Edit } from './directives.ts';
import type { Entry, Gazzetta, Issue } from './gazzetta.ts';
import type { Act } from './model.ts';

export interface ReadAct {
  urn: string; heading: string; title: string; code: string; supplement: string; issuer: string; priority: 'high' | 'low';
  /** First time the act was seen in the summary, and first time its text was read in full (UTC). */
  seenAt: string; readAt?: string;
  start?: { date: string; why: string; effect?: string; effectWhy?: string };
  targets: { urn: string; annex: string; articles: string[]; edits: number }[];
  /** `at`, on the changes a conversion law makes to its decree-law: the places meant, most likely first. */
  edits: (Edit & { starts: string; at?: DecreeEdit['at'] })[];
  /** The decree-law that this law converts. */
  converts?: string;
  doubts: string[];
  /** Set when the text could not be read: the act then needs a person. */
  error?: string;
}
export interface Daily {
  date: string; startedAt: string; listedAt: string;
  /** Empty while acts are still being read. */
  finishedAt: string;
  /** The site gives the day of publication, not the hour. */
  issues: { number: string; extra: boolean; acts: number; skipped: number }[];
  corrections: string[]; acts: ReadAct[];
  totals: { listed: number; acts: number; edits: number; editsWithDoubts: number; targets: number; failed: number };
}

const CHANGES = /(?:sono|e') (?:sostituit|soppress|inserit|aggiunt|abrogat)[aeio]|modificazioni/i;

/** What one act orders, from its text alone. */
export function readAct(e: Entry, act: Act, doubts: string[]): Pick<ReadAct, 'start' | 'targets' | 'edits' | 'doubts' | 'converts'> {
  const s = entryIntoForce(act), base = s.effect ?? s.date, d = [...doubts, ...s.doubts];
  const edits: ReadAct['edits'] = readAll(act).map(x => ({ ...x, starts: x.effective && x.effective > s.date ? x.effective : base }));
  // A conversion law orders its changes to the decree-law in an annex, in a style of its own.
  const law = conversionOf(act), read = law?.amended ? readConversion(act, law.urn) : [];
  edits.push(...read.map(x => ({ ...x.edit, starts: base, at: x.at })));
  if (law?.amended) {
    if (!read.length) d.push('modifiche al decreto-legge convertito non lette');
    // The laws that the decree-law amends change with it: that needs the text of the decree-law.
    d.push(`da ricalcolare sul testo convertito le modifiche che il decreto-legge fa ad altri atti: ${law.urn}`);
  }
  const t = new Map<string, ReadAct['targets'][0]>();
  for (const x of edits) if (x.target) {
    const k = `${x.target.urn}|${x.target.annex}`;
    let g = t.get(k); if (!g) t.set(k, g = { ...x.target, articles: [], edits: 0 });
    g.edits++; if (x.article && !g.articles.includes(x.article)) g.articles.push(x.article);
  }
  // The reader of instructions looks at the articles only.
  for (const a of act.articles) if (a.annex && !read.length && CHANGES.test(a.raw.join(' '))) d.push(`allegato con possibili modifiche non lette: ${a.annex}${/^\d/.test(a.id) ? ` art. ${a.id}` : ''}`);
  if (!edits.length && act.articles.some(a => !a.annex && /[«"].*[»"]/s.test(a.raw.join(' ')) && /(?:sono|e') (?:sostituit|soppress|inserit|aggiunt)[aeio]/i.test(a.raw.join(' ')))) d.push('possibili modifiche non lette');
  const { doubts: _, ...start } = s;
  return { start, ...(law ? { converts: law.urn } : {}), targets: [...t.values()], edits, doubts: [...new Set(d)] };
}

/** Read a day's issues. `before` is an earlier result for the same day, whose first times are kept. */
export async function daily(g: Gazzetta, date: string, opts: { highOnly?: boolean; before?: Daily; log?: (s: string) => void;
  /** Called after every act, so a stopped run still leaves what it had read. */ save?: (d: Daily) => void } = {}): Promise<Daily> {
  const now = () => new Date().toISOString(), startedAt = now(), log = opts.log ?? (() => undefined);
  const issues: Issue[] = [];
  for (const k of await g.issuesOn(date)) issues.push(await g.issue(k));
  const listedAt = now();
  const entries = issues.flatMap(i => i.acts).filter(e => !opts.highOnly || e.priority === 'high')
    .sort((a, b) => a.priority === b.priority ? 0 : a.priority === 'high' ? -1 : 1);
  const acts: ReadAct[] = [];
  const result = (): Daily => {
    const edits = acts.flatMap(a => a.edits);
    return { date, startedAt, listedAt, finishedAt: acts.length === entries.length ? now() : '',
      issues: issues.map(i => ({ number: i.number, extra: i.extra, acts: i.acts.length, skipped: i.skipped })),
      corrections: issues.flatMap(i => i.corrections), acts,
      totals: { listed: entries.length, acts: acts.length, edits: edits.length, editsWithDoubts: edits.filter(e => e.doubts.length).length,
        targets: new Set(acts.flatMap(a => a.targets.map(t => t.urn))).size, failed: acts.filter(a => a.error).length } };
  };
  for (const e of entries) {
    const old = opts.before?.acts.find(a => a.code === e.code);
    const r: ReadAct = { urn: e.urn, heading: e.heading, title: e.title, code: e.code, supplement: e.supplement, issuer: e.issuer,
      priority: e.priority, seenAt: old?.seenAt ?? listedAt, targets: [], edits: [], doubts: [] };
    acts.push(r);
    try {
      const x = await g.act(e);
      Object.assign(r, readAct(e, x.act, x.doubts));
      r.readAt = old?.readAt ?? now();
    } catch (err) { r.error = String(err); r.doubts = ['testo non letto']; }
    log(`${e.priority}\t${e.heading}\t${r.error ?? `${r.edits.length} modifiche, ${r.targets.length} atti, ${r.doubts.length} dubbi`}`);
    opts.save?.(result());
  }
  return result();
}
