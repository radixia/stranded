/** Basic XBRL and Inline XBRL validity that does not depend on ESEF. */
import type { Ctx, RuleSet } from '../engine.ts';
import { NS } from '../ns.ts';
export const xbrlCore: RuleSet = { name: 'xbrl-core', run(c: Ctx) {
  for (const p of c.pkg.problems) if (p.code !== 'notAZip') /* esef-package.ts says what to submit instead */ c.add({ code: p.code, source: 'xbrl', message: p.message, file: p.file ?? c.pkg.name });
  for (const d of c.docs) for (const e of d.errors.slice(0, 5)) c.add({ code: 'invalidXml', source: 'xbrl', message: `${e.message} (line ${d.lineAt(e.pos)})`, file: d.uri });
  if (!c.tagged) return;
  for (const p of c.inst.problems) c.add({ code: 'invalidInlineXBRL', source: 'xbrl', message: p.message, el: p.el });
  for (const [u, why] of c.dts.missing) if (!/w3\.org/.test(u)) c.add({ code: 'taxonomyFileMissing', source: 'xbrl', severity: /^https?:\/\/(www\.)?(esma\.europa\.eu|xbrl\.ifrs\.org|xbrl\.org)\//.test(u) ? 'info' : 'warning', message: `${u} is referenced but ${why}` });
  for (const f of c.inst.facts) {
    const at = { source: 'xbrl' as const, el: f.el };
    if (f.kind === 'fraction' || f.kind === 'tuple') continue;
    if (!f.concept && c.base) c.add({ code: 'conceptNotFound', ...at, message: `${f.name} is not defined in the taxonomy` });
    if (!f.ctx) c.add({ code: 'contextMissing', ...at, message: `contextRef "${f.contextRef ?? ''}" does not exist` });
    // One root cause per tag: a number tag without unitRef breaks Inline XBRL itself, whatever else follows from it.
    if (f.kind === 'nonFraction' && f.unitRef === undefined && !f.nil) { c.add({ code: 'invalidInlineXBRL', ...at, message: f.concept && !f.concept.numeric ? `${f.name} is text, but it is tagged as a number (ix:nonFraction) without a unit. Use ix:nonNumeric.` : `${f.name} is tagged as a number without a unit (unitRef).` }); continue; }
    if (f.transformError) c.add({ code: 'transformFailed', ...at, message: `${f.name}: ${f.transformError}` });
    if (!f.concept) continue;
    if (f.kind === 'nonFraction' && !f.concept.numeric) c.add({ code: 'notNumeric', ...at, message: `${f.name} is not a numeric concept` });
    if (f.kind === 'nonNumeric' && f.concept.numeric) c.add({ code: 'numericTaggedAsText', ...at, message: `${f.name} is numeric but tagged as text` });
    if (f.kind === 'nonFraction') { if (!f.unit) c.add({ code: 'unitMissing', ...at, message: `${f.name}: unitRef "${f.unitRef ?? ''}" does not exist` });
      else if (f.concept.kind === 'monetary' && !(f.unit.den.length === 0 && f.unit.num.length === 1 && f.unit.num[0]!.startsWith(NS.iso4217 + '#'))) c.add({ code: 'monetaryUnit', ...at, message: `${f.name} is monetary but its unit is not a currency` });
      if (!f.nil && f.decimals === undefined && f.precision === undefined) c.add({ code: 'decimalsMissing', ...at, message: `${f.name} has no decimals attribute` }); }
    if (f.ctx && f.concept.periodType && (f.concept.periodType === 'instant') !== !!f.ctx.instant) c.add({ code: 'periodTypeMismatch', ...at, message: `${f.name} needs ${f.concept.periodType === 'instant' ? 'a date' : 'a period'}, its context has the other` });
  } } };
