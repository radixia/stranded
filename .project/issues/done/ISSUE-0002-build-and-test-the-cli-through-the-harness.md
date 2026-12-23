---
id: ISSUE-0002
type: feature
created: "2026-12-23"
owner: null
priority: high
blocked_by: []
related: [PRD-0002, ADR-0002]
---

# ISSUE-0002 — Build and test the CLI through the harness

## Problem

The controller can coordinate changes, but a developer needs a portable command to create the same harness in another project.

## Scope

Implement [PRD-0002](../../prds/PRD-0002-create-a-development-harness-with-stranded.md) R1–R3 using the approach in [ADR-0002](../../adrs/ADR-0002-build-the-cli-from-the-repository-harness.md). Cover local packaging and simulated workflows. Live providers and public releases are separate work.

## Acceptance criteria

- [x] Both developer worktrees and QA build and test the CLI. QA also packs the candidate.
- [x] Preview leaves the project untouched. Initialization preserves existing files and refuses existing harnesses.
- [x] A second project runs a feature through the installed CLI and retains its original base after review.

## Verification

Run `npm run harness:setup`, `npm run typecheck`, `npm test` and `npm run test:smoke`. The [CLI tests](../../../scripts/cli.test.mjs) cover initialization. The [smoke test](../../../.harness/tests/smoke.ts) checks the package, both developer changes, three profiles and the final Git revision.

## Resolution

Verified locally on macOS with Node.js 26.13.1. Typechecking and all 21 tests passed. The smoke test built a package from the verified revision and used its installed binary in a second disposable repository. Simulated agents and approval exercised the workflow. The resulting review branch matched the approved commit and the base remained unchanged.
