---
id: PRD-0002
status: draft
created: "2026-12-23"
owner: null
reviewers: []
related: [ADR-0002, ISSUE-0002, PRD-0001]
---

# PRD-0002 — Create a development harness with Stranded

## Problem and users

A developer should be able to bring Stranded into an existing Git project without copying a maintainer's checkout or learning the controller internals. Maintainers need to catch regressions in the same harness they distribute.

## Goals and success measures

| Outcome | Baseline | Target | How to measure |
| --- | --- | --- | --- |
| Create a local harness | Manual file selection | One initialization command, zero changes to existing files | Compare the project before and after initialization |
| Build the product through its own harness | Controller-only checks | Both developer gates and integrated QA build the CLI | Inspect the [smoke test](../../.harness/tests/smoke.ts) and QA package |
| Run independently of the source checkout | External controller required | One verified branch in a second project | Install the package in isolation and compare the reviewed SHA to the branch |

## Scope and non-goals

Deliver a local Node executable and installable npm archive with three profiles, a dependency lockfile and starter npm checks. Automatic upgrades, registry publication, credential provisioning and rewriting a project's existing configuration are out of scope.

## User journey

A maintainer starts the checked-in harness from a clean branch, approves a proposal and reviews the resulting revision. A developer installs the package, previews the files, initializes a project, installs locked dependencies and reviews its checks. After committing the setup, the developer runs a feature and approves or rejects the proposed specification. If an installation exists, the developer can generate another copy elsewhere and compare it safely.

## Requirements

- R1 — Build Stranded in its own worktrees without a previously installed CLI. Package the integrated candidate before QA approval.
- R2 — Provide preview and initialization commands that preserve existing files and exclude local secrets, run history and development-only checks.
- R3 — Provide check and run commands that use the installed project controller. Retain the approval prompt and commit-specific review.

## Acceptance criteria

- [x] R1 — Changes in both worktrees appear in the combined executable and QA sees an npm archive.
- [x] R2 — Preview writes nothing. Initialization creates only `.harness/`. A repeat or symlink destination fails without overwriting files.
- [x] R3 — All three generated profiles validate. A simulated feature run through the installed command creates a branch at the reviewed SHA and preserves the base.

## Dependencies, risks and rollout

Start with a local package on macOS and the [quickstart](../../QUICKSTART.md). Run the tests in ISSUE-0002 before distributing a build. If the payload is incomplete or changes existing files, stop distribution and restore the previous package. Projects retain their committed harness until explicitly updated. Live profile and Linux verification are separate release steps.

## Open questions

Which registry and package name should be used for a public release? Local installation needs neither decision.
