---
id: "ISSUE-0004"
type: feature
created: "2026-12-29"
owner: null
priority: high
blocked_by: []
related: [PRD-0003, ADR-0001]
---

# ISSUE-0004 — Block changes that weaken the gates judging them

## Problem

Gates run scripts that developer agents can edit. On `c80224c`, a scripted agent changed the `test` script to `true` and left a VAT function returning 0. Every gate passed and `--merge` advanced `main` to that commit.

PRD-0003 asks for approved checks that implementers cannot change (R9) and protected gate files (R16).

## Scope

Add a merge judge that compares the candidate with the approved commit, runs the approved gates and decides pass, person or block. Add `stranded judge` to run it alone, and a page that shows its decisions. Disable hooks in controller Git commands. In roadmap runs, refuse changes to the files that the checks run.

Secret tests, a parser for fault injection, behavior comparison, approval of an exact gate-file diff and the required remote check are out of scope.

## Acceptance criteria

- [x] The test-script trick is blocked and leaves no branch.
- [x] A tested change passes and `--merge` still advances the base.
- [x] An uncertain change keeps its review branch, lists the lines to read and never advances the base.
- [x] Tricks the judge does not stop yet are recorded as open scenarios.
- [x] A change to a base that moved is judged again before it lands.
- [x] A roadmap developer cannot rewrite the script behind a check.
- [ ] The owner reviews the change, since the judge's own files are gate files.

## Verification

Run the checks in `CONTRIBUTING.md`. `judge.test.ts`, `roadmap-gates.test.ts` and `gate-tricks.test.ts` in `.harness/tests/` cover each criterion that is checked above.

## Resolution

Merged as #6, #15 and #16 on the owner's request. Open until the owner has reviewed the judge's own files.
