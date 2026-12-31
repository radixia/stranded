import { createHash } from 'node:crypto'
import { parse } from 'yaml'
import { z } from 'zod'
import { adrId, prdId } from '../planning.js'

export const id = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'use lowercase letters, digits and hyphens')
const path = z.string().regex(/^(?![/-])(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\n\\]+$/, 'use a path inside the repository')
// Text a person is asked to approve must not contain anything a terminal hides or obeys.
export const hidden = (text: string) => /[^\P{C}\n\t\u200d]/u.test(text)
export const plain = (text: string) =>
  text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)?)/g, '').replace(/[^\P{C}\n\t]/gu, '')
const visible = (max: number) =>
  z.string().trim().min(1).max(max).refine((text) => !hidden(text), 'remove control and invisible characters')
const feature = z
  .strictObject({
    id,
    title: visible(200).refine((t) => !/[\n\t]/.test(t), 'use one line'),
    spec: path.optional(),
    requirement: visible(20_000).optional(),
    dependsOn: z.array(id).default([]),
    // The requirements and decisions it comes from, such as R3 and ADR-0002.
    from: z.array(z.string().regex(/^(?:R\d+|ADR-\d{4,})$/)).optional(),
  })
  .refine((f) => !!f.spec !== !!f.requirement, 'give either a committed spec file or a requirement')
export type Feature = z.infer<typeof feature>
const roadmap = z.strictObject({
  name: visible(200),
  // The approved records this work comes from. ADRs that a PRD links to are found by themselves.
  prds: z.array(z.string().regex(prdId, 'use an ID such as PRD-0001')).optional(),
  adrs: z.array(z.string().regex(adrId, 'use an ID such as ADR-0001')).optional(),
  features: z.array(feature).min(1).max(2000),
})

export const sha256 = (text: string) => createHash('sha256').update(text).digest('hex')
export const specFile = (feature: string) => 'docs/architecture/specs/' + feature + '.md'

export function readRoadmap(source: string) {
  const plan = roadmap.parse(parse(source))
  const known = new Map(plan.features.map((f) => [f.id, f]))
  if (known.size !== plan.features.length) throw Error('Every feature needs its own id')
  // Repeatedly take what has no open dependency. Whatever is left is in a cycle.
  const open = new Map<string, Set<string>>()
  for (const f of plan.features) {
    for (const d of f.dependsOn) if (!known.has(d)) throw Error(f.id + ' depends on unknown feature ' + d)
    open.set(f.id, new Set(f.dependsOn))
  }
  for (let moved = true; moved && open.size; ) {
    moved = false
    for (const [f, needs] of open) {
      for (const d of needs) if (!open.has(d)) needs.delete(d)
      if (!needs.size) moved = open.delete(f)
    }
  }
  if (open.size) throw Error('Circular dependency between ' + [...open.keys()].join(', '))
  return plan
}
