/** The assertions ESMA ships with the ESEF taxonomy (Reporting Manual G2.7.1), run by src/formula.ts. */
import type { Ctx, RuleSet } from '../engine.ts';
import { fileOf } from '../engine.ts';
import { evaluateFormulas } from '../formula.ts';
import { kLocal } from '../ns.ts';
export const formula: RuleSet = { name: 'formula', run(c: Ctx) {
  if (!c.tagged || !c.base?.formulas || !c.version || !c.inst.facts.length) return; // without facts there is no XBRL document to test
  const uses = (n: RegExp) => c.dts.imports.some(i => i.to.includes(`/${c.version}/`) && n.test(i.to)); const cor = uses(/\/esef_(cor|all|ias_1|ifrs_18)\.xsd$/), all = uses(/\/esef_all\.xsd$/);
  const r = evaluateFormulas(c.base, c.inst, c.dts, { use: a => a.src.startsWith('esef_all') ? all : cor });
  for (const x of r.failed) { const f = x.facts[0], ctx = f?.ctx, dims = ctx ? Object.values(ctx.dims).map(kLocal).join(', ') : ''; const what = x.facts.map(y => `${kLocal(y.key)} = ${y.value.slice(0, 60)}`).slice(0, 6).join('; ');
    c.add({ code: x.assertion.sev === 'ERROR' ? 'targetXBRLDocumentWithFormulaErrors' : 'targetXBRLDocumentWithFormulaWarnings', severity: x.assertion.sev === 'ERROR' ? 'error' : x.assertion.sev === 'WARNING' ? 'warning' : 'info', ref: 'ESEF Reporting Manual G2.7.1', el: f?.el ?? x.elements[0],
      message: `${x.assertion.id}: ${x.message}${what ? ` (${what}; ${ctx ? ctx.instant ?? `${ctx.start} to ${ctx.end}` : ''}${dims ? ', ' + dims : ''})` : ''}`,
      evidence: x.facts.length ? x.facts.slice(0, 20).map(y => ({ factIdx: y.idx, file: fileOf(y.el.doc.uri), line: y.el.line(), elementId: y.id, shown: y.shown.trim().slice(0, 80), label: y.name, value: y.value.slice(0, 80) })) : x.elements.slice(0, 5).map(e => ({ file: fileOf(e.doc.uri), line: e.line(), elementId: e.attr('id'), shown: e.source() })) }); }
} };
