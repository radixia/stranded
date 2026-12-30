import type { Recorded } from './state.js'
import { fold, summary } from './state.js'

// Compares a run with a baseline of the same work, for example one that used the strongest model for every
// step. It gives no verdict from a figure that is unknown or only estimated.
export const TARGET = 0.4
export function compare(events: Recorded[], baseline: Recorded[]) {
  const side = (list: Recorded[]) => {
    const state = fold(list)
    const s = summary(state)
    const work = [...state.features.values()].map((f) => JSON.stringify([f.id, f.title, f.requirement, [...f.dependsOn].sort()])).sort()
    return {
      work: work.join(), base: s.base, run: s.run, name: s.name, outcome: s.outcome, landed: s.landed, total: s.total,
      passRate: s.total ? s.landed / s.total : 0, spentUsd: s.spentUsd, costPerLandedUsd: s.costPerLandedUsd,
      unpricedSteps: s.unpricedSteps, estimatedSteps: s.estimatedSteps, elapsedMs: s.elapsedMs, humanMs: s.humanMs, routes: Object.keys(s.routes).sort(),
    }
  }
  const [{ work, base, ...run }, { work: sameWork, base: sameBase, ...against }] = [side(events), side(baseline)]
  const problems = [
    work !== sameWork && 'The two runs did not build the same features',
    base !== sameBase && 'The two runs started from different commits',
    ...[run, against].flatMap((s) => [
      !['complete', 'incomplete'].includes(s.outcome) && s.run + ' has not finished: ' + s.outcome,
      s.unpricedSteps > 0 && s.run + ' has ' + s.unpricedSteps + ' steps of unknown cost',
      s.estimatedSteps > 0 && s.run + ' has ' + s.estimatedSteps + ' steps whose cost is only your estimate',
      !s.landed && s.run + ' landed nothing',
    ]),
  ].filter((problem) => problem !== false)
  const [cost, reference] = [run.costPerLandedUsd, against.costPerLandedUsd]
  if (reference === 0) problems.push(against.run + ' cost nothing')
  const saving = problems.length || cost === null || !reference ? null : 1 - cost / reference
  return {
    run, baseline: against, problems, saving,
    passRateHolds: run.passRate >= against.passRate,
    reached: saving === null ? null : saving >= TARGET - 1e-9 && run.passRate >= against.passRate,
  }
}
export type Comparison = ReturnType<typeof compare>

export function renderComparison(c: Comparison) {
  const line = (label: string, s: Comparison['run']) =>
    label + ' ' + s.run + ' (' + s.name + '): ' + s.landed + ' of ' + s.total + ' landed, $' + s.spentUsd.toFixed(2) + ' in total, ' +
    (s.costPerLandedUsd === null ? 'unknown cost' : '$' + s.costPerLandedUsd.toFixed(2)) + ' per landed feature\n  Routes: ' + s.routes.join(', ')
  return [
    line('Run', c.run), line('Baseline', c.baseline),
    ...(c.saving === null
      ? ['No verdict:', ...c.problems.map((problem) => '  ' + problem)]
      : [
          'Cost per landed feature: ' + Math.abs(c.saving * 100).toFixed(1) + '% ' + (c.saving < 0 ? 'higher' : 'lower') + '. Landed share: ' + (c.passRateHolds ? 'not lower' : 'lower'),
          'Target of ' + TARGET * 100 + '% lower without landing less: ' + (c.reached ? 'reached' : 'not reached'),
        ]),
    'This counts features that passed your checks and review. It says nothing about hidden tests.',
  ].join('\n')
}
