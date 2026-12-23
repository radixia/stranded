---
id: PRD-0001
status: draft
created: "2026-12-23"
owner: null
reviewers: []
related: [ADR-0001, ISSUE-0001]
---

# PRD-0001 — Verify a feature across an API and UI

## Problem and users

A developer evaluating Stranded can run its smoke test, which exercises the CLI and generated harness. The test cannot show that a working UI calls the right API or that a broken integration blocks publication.

## Goals and success measures

| Outcome | Baseline | Target | How to measure |
| --- | --- | --- | --- |
| Review the exact integrated change | CLI smoke test | One successful API and UI scenario | Compare the reviewed SHA with the local branch tip |
| Block faulty changes | No browser scenario in the smoke test | All three injected faults stop publication | Inspect the failing gate and verify that no review branch exists |

## Scope and non-goals

Cover one disposable npm project, simulated agents, the public CLI and a browser test. Live accounts, deployment, remote pushes and changes to a user's application are outside this milestone.

## User journey

A developer starts the scenario and reviews a proposed health indicator. Approval lets backend and UI work proceed. The browser displays Ready for a healthy service and Unavailable after an outage. A successful review produces a local branch. Rejection or failed checks leave the base untouched.

## Requirements

- R1 — Present the specification before starting development and give both developers the same approved revision.
- R2 — Verify the [health contract](../../docs/architecture/TECHNICAL_DESIGN.md#6-sample-product-contract) against the integrated build.
- R3 — Publish only the candidate QA verified. Remove temporary resources on handled exits.

## Acceptance criteria

- [ ] R1 — Rejection stops before the first developer call. Approval gives both roles the same specification SHA.
- [ ] R2 — A bad API response, a broken UI build and a wrong UI route each fail at their intended gate.
- [ ] R3 — On success the branch tip equals the reviewed SHA. On failure no branch is created. Both paths preserve the base.

## Dependencies, risks and rollout

Start with ISSUE-0001. Add product checks in [step 2](../../docs/IMPLEMENTATION_PLAN.md#2-connect-product-specific-checks). Keep this scenario separate from the existing smoke command so it can be disabled independently if browser setup fails.

## Open questions

Which browser and CI environments should the first automated integration run cover? This affects R2.
