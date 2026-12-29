---
id: "PRD-0004"
status: draft
created: "2026-12-29"
owner: null
reviewers: []
related: [PRD-0002, PRD-0003, ADR-0006, ADR-0007, ISSUE-0003]
---

# PRD-0004 — Build a roadmap of approved features at once

This is a draft for the project owner. Only the owner can approve it. Every target below is a proposal until then.

## Problem and users

A developer or small team has a list of approved features and wants them built together. `stranded run` builds one feature. Before this work, several runs could start at once but did not cooperate: with `--merge`, the first run to finish moved the base and the others refused to land. An interrupted run removes its worktrees and starts again from nothing. Every role has one fixed model, and nothing records what a run costs.

A first version of this draft now exists on its own branch, for the owner to judge. It has been tested with simulated agents only. It has not called a paid model or run on real AWS. No measurement of real time or cost per feature exists yet. The figures below marked as simulated come from runs without model calls and say nothing about quality.

## Goals and success measures

| Outcome | Baseline before this work | Proposed target | How to measure |
| --- | --- | --- | --- |
| Features that finish together all land | 1 of 8 concurrent runs with `--merge` (simulated) | 8 of 8 | Integration test with simulated agents on a sample repository |
| Six months of merged work is rebuilt in a day | Not measured. Four features take 65.9 s in sequence and 16.9 s at once (simulated) | Last feature lands within 24 hours, with at least 200 agents at the peak. Time waiting for people is reported separately | Replay a private repository from a past date, starting the clock once its specs are approved |
| The result is correct | Not measured | At least 90% of hidden tests pass | A separate scoring job that returns totals only |
| Cheaper models do not lower quality | No cost recorded | Cost per accepted change at least 40% below using the strongest model for every step, with no lower pass rate | Run the same roadmap both ways |
| A stopped run continues | No resume | 1,000 stops at random moments: no committed work lost, no feature landed twice | Kill and restart the controller, then compare the journal with Git |
| The same roadmap runs anywhere | All runners are local | It finishes on AWS and on own machines, changing only the settings file | Run it on both |
| The team delivers more | Not measured | 3 times the accepted changes per person per week | One live roadmap, four weeks before against four weeks after |

Compare the replay with today's version and with one strong agent on the same budget. The second comparison matters: [one study of repository construction](https://arxiv.org/abs/2611.33893v1) found that parallel subagents raised hidden-test pass rates by only about 1 to 5 points at up to 3.8 times the cost, with larger gains on hard tasks. It measured agents sharing one task, not separate features.

## Scope and non-goals

This covers the path from a list of features to one checked local branch: approval of each spec, parallel builds, landing, restart, choice of model and choice of machine.

It leaves out pushes, pull requests, the merge agent, milestones inside a feature, planning sessions, automatic approval, a hosted interface and several controllers sharing one run. `stranded run` keeps working as it does now, apart from the landing fix in R13.

## User journey

1. **List.** The user writes `roadmap.yaml`. Each feature has an `id`, a `title`, either a `spec` file or a one-sentence `requirement`, and an optional `dependsOn` list.
2. **Approve.** For a feature with only a requirement, an agent proposes the spec. The user reads and approves each spec.
3. **Run.** `stranded roadmap run roadmap.yaml` builds features whose dependencies have landed, up to the configured number at once.
4. **Land.** Finished features join a queue. Stranded merges a batch in a fresh checkout, checks and reviews the combined commit and advances the integration branch, `stranded/roadmap-<id>`.
5. **Recover.** A feature that fails goes back to its developer step with the error. After its retries run out it stops, along with the features that depend on it. The rest continue. If the controller stops, `stranded roadmap resume` continues the run.
6. **Finish.** The user reviews the branch and the report. With `--merge`, local `main` moves forward to it if every feature landed.

Specs are shown for approval in the terminal while the run is active. `stranded roadmap status` shows progress, for people or as JSON. `stranded roadmap demo` runs a sample project with simulated agents.

## Requirements

- R1 — Validate the whole roadmap before any model call. Reject duplicate IDs, unknown dependencies, cycles, and a feature that does not have exactly one of a spec or a requirement.
- R2 — Have a person approve every spec. Read a spec file from the commit the run starts from. Bind each approval to the SHA-256 of the exact text. Closed input, a timeout or an agent never counts as approval.
- R3 — Build independent features in parallel, each in its own worktree. Start a feature only after its dependencies have landed. A failed feature stops only itself and the features that depend on it.
- R4 — Land only what was checked. Merge a batch on the current tip of the integration branch in a fresh checkout, run setup, checks and review on that exact commit, even for a single feature, and advance the branch only if its tip has not moved.
- R5 — When a batch fails its checks, try each feature alone, return the ones that fail and land the others. When its features fail only together, land the longest start of the queue that passes. Split the batch in half when the review rejects it. Return a feature that fails or conflicts to its developer step, with the error, on the new tip. Stop it after a limited number of attempts and keep its work. When several features conflict in the same file, only one resolves it at a time. Let a project name files that features only add lines to, so that they merge without a conflict.
- R6 — Continue a stopped run with one command. Lose no committed work and land no feature twice. A step that was in progress may run again, and its cost is counted both times, using the estimate for the part that was cut off. Refuse a second controller for the same run.
- R7 — Give each step an ordered list of routes, each naming a runner, CLI and model. Start with the lowest expected cost for the pass rate seen so far, and move to a stronger route when checks fail. A failure while landing counts against the route too. The first version chooses among routes for developer steps only: the architect and the reviewer have exactly one. Checks are the same for every route. Retry temporary faults with increasing delays and do not count them against the model.
- R8 — Record tokens, cost, duration and result for every attempt, including failed ones. Show an unknown cost as unknown, never as zero. Stop starting paid steps before the run crosses its spending limit. A limit needs an estimated cost for every route.
- R9 — Decide where every step runs in one settings file. Moving steps between own machines and AWS changes nothing in the roadmap, specs or checks.
- R10 — Treat a cloud worker as untrusted. It receives the files for its step, without Git history or credentials for Git hosting, and returns a patch. Stranded applies the patch, creates the commit and runs every check itself.
- R11 — Keep agents from changing approved specs, the files that define a check, or the instructions other agents load. By default these are `.harness/`, `.github/`, existing package scripts, `.gitmodules`, every `.gitattributes` and `.npmrc`, and agent instruction files. A project adds its own check scripts to the list. Refuse a feature that changes one and return it to its developer. Keep the proposed change as a diff for the owner.
- R12 — Change only local branches and never push. With `--merge`, move local `main` once, at the end, if every feature landed. If `main` moved during the run, check the combined result on the new base first.
- R13 — Let concurrent `stranded run --merge` commands land in turn. Check each candidate again on the new base before it lands.
- R14 — Pass the user's proxy settings to setup, checks and agents. Keep proxy passwords and other credentials out of logs, the journal and reports.
- R15 — Show each feature's state and the reason for it, during and after the run, for people and as JSON. Report time waiting for people as its own figure.

## Acceptance criteria

- [ ] R1 — A roadmap with a cycle, a duplicate ID or an unknown dependency fails with the feature named and no agent started.
- [ ] R2 — Changing one character of an approved spec after approval has no effect on the run, and a new run asks again. Closing the input approves nothing.
- [ ] R3 — Two independent features overlap in time. A dependent feature starts from a commit that contains its dependency. A failure leaves unrelated features to finish.
- [ ] R4 — Eight features that finish together all land. Every tip of the integration branch has a passing check and review for that exact commit.
- [ ] R5 — Two features that merge cleanly but break together do not both land. The one sent back receives the error and starts from the new tip.
- [ ] R6 — After stops before, during and after a landing, a restart finishes with the same features landed as an uninterrupted run, each once. A second controller is refused.
- [ ] R7 — A step whose cheap route fails its checks passes on the next one. A simulated rate limit is retried later on the same route. No route skips a check.
- [ ] R8 — The report total equals the sum of all attempts, and states how many have an unknown cost. A run at its limit starts no paid step and can continue after the user raises the limit.
- [ ] R9 — One roadmap finishes with local runners and with the AWS runner, with only the settings file changed.
- [ ] R10 — A patch that writes outside the project, into `.git` or through a symlink is refused. A worker's claim that tests passed has no effect on the checks.
- [ ] R11 — A feature that changes a protected file does not land. Its diff is kept for the owner.
- [ ] R12 — After every outcome the remote is unchanged. Without `--merge`, so is `main`. If `main` moved, nothing lands on it before a new check passes.
- [ ] R13 — Eight concurrent `stranded run --merge` commands with compatible changes all land.
- [ ] R14 — Setup succeeds behind a proxy that needs a password. The password appears in no output or saved file.
- [ ] R15 — The state shown matches the journal after a restart. A blocked feature names the one that blocked it.

## Relation to PRD-0003

[PRD-0003](PRD-0003-shape-ideas-into-approved-features-and-milestones.md) is approved and does not cover many features in one run, cloud workers or automatic choice of model. This draft delivers parts of it early and conflicts with it in two places. It does not edit that record.

| PRD-0003 | What this covers | What it changes or leaves for later |
| --- | --- | --- |
| R5, approval bound to text | Each spec is approved by a person and tied to its hash. A later edit has no effect on the run | **Conflict.** R5 also needs an approved PRD and ADRs first, and covers a whole feature folder with its mockups and contracts. Here the approval covers one spec file. See question 3 |
| R7, implementer and reviewer | Both roles for every feature. Independent features run in parallel | Milestones inside a feature come later |
| R8, pauses and retries | Increasing delays for temporary faults. An immediate, limited retry after a failed check | **Conflict.** R8 pauses the build when a feature is complete. A roadmap run would continue. Detecting deviations and pausing at checkpoint categories come later. See question 2 |
| R9 and R16, protected records and checks | Agents cannot land changes to specs or check files | The full protected list, approval of the exact diff and remote enforcement come later |
| R18, supported hosts | Adds AWS as a place to run Strands steps | |
| R19, pushes and merge agent | Nothing. The controller moves local branches only | All of R19 comes later. The queue does not replace the merge agent's remote rules |
| R20, one CLI | The new commands belong to `stranded` | |
| Rollout order | | PRD-0003 delivers sessions, then feature planning, then milestone builds. This would come first. See question 1 |

The [release policy](../../docs/IMPLEMENTATION_PLAN.md#release-policy) also leaves automatic resumption out of the first release. Approving R6 changes that.

## Dependencies, risks and rollout

[ADR-0006](../adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) proposes how a run is coordinated and [ADR-0007](../adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md) where cloud steps run. Paid measurement needs private repositories chosen by the owner, a separate AWS account with a budget alarm, model keys entered as secrets and a spending limit.

| Risk | Response |
| --- | --- |
| Landing is slower than building. At 20 minutes per combined check and review, one queue finishes at most 72 batches a day, so 300 features need more than four per batch | Land in batches and report queue time, which the first version does not do yet. Measure before raising the number of agents |
| Changes merge cleanly but break together | Check and review the combined commit, never only the parts |
| Long chains of dependencies leave most agents idle | Show the longest chain before the run starts. Not in the first version |
| People cannot approve hundreds of specs well | Report approval time. Do not offer one approval for all specs |
| Cheap models cost more after retries | Count failed attempts in the route's cost and compare with the strongest model throughout |
| A local worker can read files the user can read, including hidden tests | Keep sealed specs and tests on machines and accounts the workers cannot reach |
| Source code leaves the user's machines | Keep AWS off by default. See question 5 |

Roll out in four steps: simulated agents on a sample repository, paid models on practice repositories, the replay, then one live roadmap. Move on only when the previous step meets its targets. If a feature lands without a passing combined check, lands twice or was built from unapproved text, stop using roadmap runs until the cause is fixed. Without `--merge`, deleting the integration branch undoes the run.

## Open questions

All six are for the project owner.

1. **Does this land before PRD-0003's milestone builds?** Recommendation: yes, as a separate command. It fixes landing and recovery, which milestone builds also need, and a milestone can later use the same queue. The cost is a delay to sessions and feature planning. Blocks the merge of this work.
2. **May a roadmap continue after each finished feature, instead of pausing as PRD-0003 R8 requires?** Recommendation: yes, because the user reviews the integration branch before it reaches `main`. Until checkpoint categories exist, keep features that touch security, data migration or a public interface out of roadmap runs. Blocks R3.
3. **What must be approved before a feature builds, until feature folders exist?** Recommendation: accept one approved spec file per feature as an interim rule, and require PRD-0003 R5 in full once feature folders are built. Blocks R2.
4. **May `--merge` move local `main` automatically at the end?** Recommendation: yes, only when the user passes the flag for that run, every feature has landed and the final commit has passed on the current base. Keep it off by default and out of the settings file. Blocks R12.
5. **May cloud workers receive source code, and in which region?** Recommendation: decide per project, off by default. Start with public or sample code. For private code, use one EU region, such as Frankfurt, model access limited to the EU, no retention of prompts, and restricted outbound network access. Blocks R9 and R10 for private repositories.
6. **What is the spending limit per run?** Recommendation: require one for every paid run, with no default. Set a small limit for the first practice run, then set the replay limit from its measured cost per feature. Blocks all paid runs.
