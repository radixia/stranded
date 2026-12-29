---
id: "ISSUE-0003"
type: feature
created: "2026-12-29"
owner: null
priority: high
blocked_by: []
related: [PRD-0004, PRD-0003, ADR-0006, ADR-0007]
---

# ISSUE-0003 — Build a roadmap of approved features with simulated agents

## Problem

Stranded built one feature per run. When eight runs with `--merge` finished together, one landed and seven were refused because the base had moved. Setup also failed behind a company proxy, because the controller passed only `PATH`, `LANG`, `TERM`, `USER` and `HOME` to the commands it started.

## Scope

Build the first version of [PRD-0004](../../prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) and test it with simulated agents, following [ADR-0006](../../adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) and [ADR-0007](../../adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md):

- fix concurrent landing and proxy settings for `stranded run` (R13, R14);
- add the roadmap file, approvals, parallel builds, landing queue and restart (R1–R6, R11, R12);
- add routes, usage records and the spending limit (R7, R8);
- add the AgentCore runner and its container, tested against a local stand-in (R9, R10);
- show run status (R15).

Paid model calls, AWS calls, private repositories, pushes and the quality, cost and speed targets are outside this issue. They need the owner's decisions and accounts.

The PRD is a draft and both ADRs are proposed. The work stays on its own branch, and does not reach `main`, until the owner approves the PRD. If a decision changes, this issue changes with it.

## Acceptance criteria

- [ ] Eight small features land together on a sample repository with one command, without provider keys.
- [ ] Eight concurrent `stranded run --merge` commands with compatible changes all land, each checked again on the new base.
- [ ] Two features that merge cleanly but break together do not both land. The other features still land.
- [ ] After a stop at any tested point, restarting the run lands every feature once. The test covers a stop between the branch update and its event.
- [ ] Editing an approved spec file has no effect on the run, and a feature that changes its spec does not land. A new run asks for approval again.
- [ ] A failing cheap route moves to the next one, and the report counts the cost of both attempts.
- [ ] The same roadmap finishes with a local runner and with the AgentCore stand-in, changing only the settings file.
- [ ] A patch that touches `.git`, a symlink or a path outside the project is refused. A feature that changes a protected file does not land, with any runner.
- [ ] Setup receives the user's proxy settings, and a proxy password appears in no output, journal or report.
- [ ] No test pushes to a remote. `main` is unchanged unless `--merge` was passed.

## Verification

Run `npm run typecheck`, `npm test` and `npm run test:smoke`. For restarts, run `npm --prefix .harness run stress`. It stops the controller at random points and checks that every feature landed once. Label every result from simulated agents as simulated. It shows that the mechanism works and says nothing about quality, cost or speed.

## Resolution

Pending. The code for every point in the scope exists on this branch. These points are open:

- the owner's decision on PRD-0004 and both ADRs;
- one roadmap finished both with a local runner and with AgentCore workers, changing only the settings file;
- a run of the tests on macOS;
- keeping a refused change to a protected file as a diff for the owner (R11);
- a choice of route for architect and reviewer steps (R7).

No paid model has been called and nothing has run on real AWS.
