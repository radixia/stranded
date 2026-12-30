/**
 * The event list and the decisions on alerts. Nothing is sendable without the
 * approval, by a named person, of exactly the text they read. No runtime
 * imports, so that the web page can run the same rules.
 */
import type { Alert, LawEvent } from './domain.ts';

export class ApprovalError extends Error {}
/** First name and surname. A system, a role or a blank cannot approve. */
export function assertPerson(by: string): string {
  const name = by.trim().replace(/\s+/g, ' ');
  if (!/^\p{Lu}[\p{L}'’.-]*(?: [\p{L}'’.-]+)+$/u.test(name) || /\b(?:sistema|system|engine|motore|bot|admin|automatic\w*|claude|utente|user|ufficio|team|legale rappresentante|organismo)\b/iu.test(name))
    throw new ApprovalError(`serve il nome e cognome di una persona, non «${by}»`);
  return name;
}

export type Status = 'proposto' | 'approvato' | 'respinto';
interface Entry { alert: Alert; status: Status; by?: string; at?: string; reason?: string }
/** The state of every alert, rebuilt from the events alone. A decision counts only if valid when read, not only when written. */
export function statusOf(events: readonly LawEvent[]): Map<string, Entry> {
  const out = new Map<string, Entry>();
  for (const e of events) {
    if (e.type === 'AlertProposed') {
      const old = out.get(e.alert.id);
      if (old?.alert.content !== e.alert.content) out.set(e.alert.id, { alert: e.alert, status: 'proposto' });
    } else if (e.type === 'AlertApproved' || e.type === 'AlertRejected') {
      const s = out.get(e.alertId);
      if (!s || s.status !== 'proposto' || s.alert.content !== e.content) continue;
      try { assertPerson(e.by); } catch { continue; }
      if (e.type === 'AlertRejected') out.set(e.alertId, { ...s, status: 'respinto', by: e.by, at: e.at, reason: e.reason });
      else out.set(e.alertId, { ...s, status: 'approvato', by: e.by, at: e.at });
    }
  }
  return out;
}

const freeze = <T>(x: T): T => { if (x && typeof x === 'object' && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } return x; };
/** Append only: returns a new list and never changes the old one. Decisions go through `approve` and `reject`. */
export function append(events: readonly LawEvent[], ...more: Exclude<LawEvent, { type: 'AlertApproved' | 'AlertRejected' }>[]): readonly LawEvent[] {
  return add(events, more);
}
const add = (events: readonly LawEvent[], more: LawEvent[]) => Object.freeze([...events, ...more.map(e => freeze(structuredClone(e)))]);

interface Decision { alertId: string; /** `content` of the alert the person read. */ content: string; by: string; at: string }
function open(events: readonly LawEvent[], d: Decision): string {
  const s = statusOf(events).get(d.alertId);
  if (!s) throw new ApprovalError(`avviso sconosciuto: ${d.alertId}`);
  if (s.alert.content !== d.content) throw new ApprovalError('l\'avviso è cambiato dopo la lettura: va riletto');
  if (s.status !== 'proposto') throw new ApprovalError(`avviso già ${s.status} da ${s.by}`);
  return assertPerson(d.by);
}
export function approve(events: readonly LawEvent[], d: Decision & { note?: string }): readonly LawEvent[] {
  const by = open(events, d);
  return add(events, [{ type: 'AlertApproved', at: d.at, alertId: d.alertId, content: d.content, by, ...(d.note ? { note: d.note } : {}) }]);
}
export function reject(events: readonly LawEvent[], d: Decision & { reason: string }): readonly LawEvent[] {
  const by = open(events, d);
  if (!d.reason.trim()) throw new ApprovalError('per respingere un avviso serve un motivo');
  return add(events, [{ type: 'AlertRejected', at: d.at, alertId: d.alertId, content: d.content, by, reason: d.reason.trim() }]);
}

declare const approved: unique symbol;
/** Only `sendable` makes this type, so code that sends alerts cannot be handed anything else. No such code exists yet. */
export type SendableAlert = Alert & { readonly [approved]: true; readonly approvedBy: string; readonly approvedAt: string };
export function sendable(events: readonly LawEvent[]): SendableAlert[] {
  return [...statusOf(events).values()].filter(s => s.status === 'approvato').map(s => ({ ...s.alert, approvedBy: s.by!, approvedAt: s.at! }) as SendableAlert);
}
