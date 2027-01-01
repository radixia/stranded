---
id: "ISSUE-0007"
type: task
created: "2027-01-01"
owner: null
priority: medium
blocked_by: []
related: [PRD-0004, ISSUE-0006]
---

# ISSUE-0007 — Compare both modes on a project too large for one agent

## Problem

The only comparison used a project that fits one context. It says nothing about the work that roadmap runs are for.

## Scope

Prepare a project, or a replay of a real one, that is too large for one agent, with hidden tests. Run both modes several times.

## Acceptance criteria

- [ ] The project does not fit one agent call, and the record says how that was established.
- [ ] At least three runs for each mode, with the same model and limits.
- [ ] Hidden tests also cover robustness, such as very large requests.
- [ ] The results and their limits are in `docs/BENCHMARK.md`.

## Verification

The benchmark. Needs paid runs, so state the cost and get approval first.

## Resolution

Not started.
