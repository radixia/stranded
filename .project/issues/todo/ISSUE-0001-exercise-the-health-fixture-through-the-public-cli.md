---
id: ISSUE-0001
type: task
created: "2026-12-23"
owner: null
priority: null
blocked_by: []
related: [PRD-0001, ADR-0001]
---

# ISSUE-0001 — Exercise the health fixture through the public CLI

## Problem

The existing smoke test calls the pipeline directly and supplies an approval callback. It cannot catch a broken terminal prompt or a failure to load an external project configuration through the public CLI.

## Scope

Build the temporary npm project and simulated agents described in [step 1](../../../docs/IMPLEMENTATION_PLAN.md#1-exercise-the-complete-workflow-on-a-small-product). Supply approval or rejection through stdin after the prompt appears. Cover R1 and the branch checks in R3 of [PRD-0001](../../prds/PRD-0001-verify-a-feature-across-an-api-and-ui.md). Consult [ADR-0001](../../adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md) for the proposed driver layout.

Browser checks and paid provider calls are outside this issue.

## Acceptance criteria

- [ ] A test starts the public CLI with a disposable repository and an external configuration, without provider keys.
- [ ] Rejection stops development and creates no review branch.
- [ ] Both developers start from the same approved specification. The successful branch tip matches the SHA supplied to QA.
- [ ] A failed deterministic check blocks publication. All scenarios leave the base unchanged and remove their temporary worktrees.

## Verification

Run the new scenario through `npm test` and keep `npm run test:smoke` passing. Compare the initial and final base SHAs, the result of `git worktree list` and the review branches in the disposable repository.

## Resolution

Pending.
