---
id: "ISSUE-0006"
type: feature
created: "2027-01-01"
owner: null
priority: high
blocked_by: []
related: [PRD-0004]
---

# ISSUE-0006 — Use one agent for small roadmaps

## Problem

On a sample of six small features, one agent finished in 4.2 minutes for $0.92. A roadmap run took 9.5 minutes and $7.72 for the same hidden score. See [the results](../../../docs/BENCHMARK.md#first-results).

## Scope

Propose how Stranded decides that a roadmap fits one agent, and what still applies then: approved specifications, protected files, the checks and one review of the whole. The owner decides on the rule before it is built. An owner can always choose the mode.

## Acceptance criteria

- [ ] The start of a run says which mode was chosen and why.
- [ ] Every approval, protection and check of a roadmap run also holds with one agent.
- [ ] Work that one agent cannot finish goes on as a normal roadmap run without losing what passed.
- [ ] The benchmark compares the new mode with both existing ones.

## Verification

Simulated agents first, then the benchmark with a spending limit that the owner approved.

## Resolution

Not started.
