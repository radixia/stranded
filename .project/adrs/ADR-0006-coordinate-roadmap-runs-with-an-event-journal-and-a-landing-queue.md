---
id: "ADR-0006"
status: proposed
created: "2026-12-29"
decision_date: null
decision_makers: []
supersedes: []
superseded_by: null
related: [PRD-0004, ADR-0007]
---

# ADR-0006 — Coordinate roadmap runs with an event journal and a landing queue

## Context and decision drivers

[PRD-0004](../prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) asks one run to build many features, land them together and survive a restart. The current controller builds one feature through a fixed graph, keeps its state in memory and removes its worktrees when it fails. When several runs finish, only the first can land, because the others were checked on an older base.

The drivers, most important first:

1. Nothing lands unless that exact commit passed its checks and review.
2. A stopped run continues without losing committed work or landing a feature twice.
3. The same run works on a laptop without a cloud account, and with steps on AWS.
4. Hundreds of features can land in a day.
5. There is little to install, operate and explain.

This record makes two choices that depend on each other: where the state of a run lives, and how finished features reach the integration branch.

## Options considered

AWS and library facts were read from their documentation on 2026-12-29.

### Where the state lives

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Strands Graph alone | Already installed. Runs independent nodes in parallel. In the installed version, 1.29.0, its session manager can save after every node and resume | Nodes and edges are fixed when the graph is created, while splitting a batch or sending a feature back creates new work. It records which nodes finished, not whether a Git branch moved |
| Step Functions, EventBridge and SQS | Managed, durable and visible in the console | Every run needs an AWS account, including those on own machines. A Standard execution is limited to [25,000 history events and 256 KiB per input or output](https://docs.aws.amazon.com/step-functions/latest/dg/service-quotas.html). [SQS FIFO](https://docs.aws.amazon.com/AWSSimpleQueueService/latest/SQSDeveloperGuide/FIFO-queues-exactly-once-processing.html) and [EventBridge](https://docs.aws.amazon.com/eventbridge/latest/userguide/eb-custom-bus-ordering.html) suppress duplicates only within five minutes, so landing still needs its own protection |
| Database | Transactions and queries | A server to run, or SQLite. Node's built-in SQLite module is still [experimental in version 22](https://nodejs.org/docs/latest-v22.x/api/sqlite.html). Git remains a second source of truth to reconcile |
| Temporal | Designed for long workflows that survive a crash | Self-hosting needs [a server and a database](https://docs.temporal.io/self-hosted-guide/deployment). Too much to ask of someone trying Stranded on a laptop |
| Local event journal | One readable file and no service. State can be rebuilt and tested by replaying it | One controller on one machine. Losing the disk loses the run. We write and test the recovery code |

### How features land

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Land without checking again | Fastest | Breaks the first driver. Two features can merge cleanly and fail together |
| One at a time, checked on the current tip | Simple, and a failure points to one feature | Checks run once per feature, in sequence. At 20 minutes each, at most 72 land in a day |
| A batch, split in half when it fails | Eight good features need one check instead of eight | With one bad feature in eight it takes seven checks. With two it can take eleven, more than one at a time |

GitHub's [merge queue](https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue) also checks combined changes and rebuilds the group without a failing one. It works on pushed pull requests, and Stranded does not push.

## Decision and rationale

Propose a local event journal and a batch landing queue, both run by a single controller. Strands stays as one way to run an agent step, and `stranded run` keeps its graph.

**Journal.** Each run has one append-only file with one JSON event per line. Only the controller writes to it, and it flushes each event to disk before acting on it. The state of the run is computed from the events and never stored separately. Each event has a sequence number within its run. Large output stays outside the journal, and credentials never enter it.

**Feature states.** A feature moves from proposed to approved, building, reviewed, queued and landed. It can also fail, or be blocked by a dependency that failed. An approval event holds the hash of the approved text. A review event holds the reviewed commit.

**Landing.** The controller takes a batch and repeats these steps:

1. Merge the batch on the current tip in a clean worktree. Send back a feature that conflicts.
2. Run setup, checks and review on the combined commit.
3. If they pass, record the intended move, then advance the branch with a compare-and-swap: Git updates it only if its tip is still the one the batch was built on. Record the landing.
4. If they fail, split the batch in half and queue both halves. The second half is checked on whatever tip the first half left. A feature that fails alone returns to its developer step with the error.

**Restart.** The controller replays the journal and compares it with Git. Git decides what has landed. If the branch contains a commit whose landing was intended but not recorded, the controller adds the missing event and does not land it again. An unfinished last line is ignored. A step that was running when the controller stopped runs again.

**Why local first.** It works on own machines and on AWS, because only the steps move to the cloud ([ADR-0007](ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md)). It can be tested by stopping it at any point. It also gives the event format real use before that format becomes expensive to change.

**Moving to AWS later.** The events stay the same and only their storage changes:

- DynamoDB would hold them, keyed by run and sequence number. A [conditional write](https://docs.aws.amazon.com/amazondynamodb/latest/developerguide/Expressions.ConditionExpressions.html) that refuses an existing key replaces the single-writer file.
- EventBridge would announce events to other systems. It would never be the record of what happened.
- Replay, feature states and landing rules would not change.

That move also needs a shared Git repository and a lease, so that a new controller can take over from a dead one. Neither is designed here.

## Consequences

- A user can read, copy and attach the full history of a run to a bug report.
- An interrupted step can cost twice. Nothing is lost from Git, but the report must count both attempts.
- The combined commit is reviewed as well as each feature. This adds review cost, and a large batch is harder to review well.
- An unreliable check blames good features and causes needless splits. The report should show how often a check fails and then passes on the same commit.
- Dependent features wait for their dependencies to land, so queue time adds up along a chain.
- One queue limits throughput to the batch size divided by the time of one combined check. More agents do not help beyond that.
- The event format becomes a contract. Changing it needs a version number and a way to read older journals.
- Losing the machine loses the run and its unpushed branches.

## Verification and review

With simulated agents and no model calls:

- Land eight features that finish together, then check that every branch tip has its own passing check and review.
- Include two features that merge cleanly and break together, and one that conflicts.
- Stop the controller at random points, including between the branch update and its event. Compare the final features with an uninterrupted run.
- Cut the last journal line at every byte and restart.
- Start a second controller on the same run and expect a refusal.

None of these has been run at the time of writing.

Revisit this decision if:

- a run must continue after its machine is lost, or needs more than one controller;
- queue time is the largest part of a run after batch size has been tuned;
- splitting costs more checks than landing one at a time on real roadmaps;
- the recovery code keeps producing defects that Temporal or a managed service would avoid.
