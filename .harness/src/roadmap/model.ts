import { createHash } from 'node:crypto'
import { parse } from 'yaml'
import { z } from 'zod'

export const id = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/, 'use lowercase letters, digits and hyphens')
const path = z.string().regex(/^(?![/-])(?!.*(?:^|\/)\.\.?(?:\/|$))[^\0\n\\]+$/, 'use a path inside the repository')
const feature = z
  .strictObject({
    id,
    title: z.string().trim().min(1).max(200),
    spec: path.optional(),
    requirement: z.string().trim().min(1).max(20_000).optional(),
    dependsOn: z.array(id).default([]),
  })
  .refine((f) => !!f.spec !== !!f.requirement, 'give either a committed spec file or a requirement')
export type Feature = z.infer<typeof feature>
const roadmap = z.strictObject({ name: z.string().trim().min(1).max(200), features: z.array(feature).min(1).max(2000) })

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
