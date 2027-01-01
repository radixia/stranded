# Architecture overview and rationale

This page explains what Stranded is made of and why. It is for people who decide whether to adopt it, who fit it into an existing landscape, or who are about to change it. The [technical design](TECHNICAL_DESIGN.md) has the exact behaviour, limits and failure cases. Where the two differ, the technical design is right.

| You are | Read | Then |
| --- | --- | --- |
| CTO | [The problem](#the-problem), [principles](#principles), [when to use it](#when-to-use-it), [maturity and risks](#maturity-and-risks) | [Benchmark](../BENCHMARK.md#first-results), [security policy](../../SECURITY.md) |
| Solution architect | The whole page | [Technical design](TECHNICAL_DESIGN.md), the [decisions](#decisions), the [AWS account](../AWS_ACCOUNT.md) |
| Developer | [System](#system) and [domain model](#domain-model) | [Getting started](../GETTING_STARTED.md), [run locally](../tutorials/run-locally.md), [Contributing](../../CONTRIBUTING.md) |

## The problem

Coding agents produce changes faster than people can judge them. Three things go wrong when an agent works alone in a repository:

- **It can change what judges it.** An agent that edits a test, a script or a CI file can make a broken change look correct.
- **Its own report is not evidence.** "All tests pass" is text from a model.
- **Parallel work can break when combined.** Two changes can each pass, merge without a conflict and fail together.

Stranded is the harness around the agents. A person approves the decisions and the specification, agents propose changes, and the controller, which is ordinary code, decides what may land. You can replace an agent without changing those rules.

## Principles

| Principle | How it shows | What it costs |
| --- | --- | --- |
| A person decides what is built | By default, builds start from an approved PRD and its ADRs. Every specification is approved as an exact text | Someone must write, read and approve |
| The worker proposes, the controller decides | Agents edit a checkout or send back a patch. Only the controller commits, runs the checks that count and moves branches | The controller's machine runs every check and limits throughput |
| Only the exact commit that passed may land | Checks and review run on the combined commit in a fresh checkout | Work is checked twice: alone and combined |
| Agents cannot change what judges them | Gate scripts, test settings, CI and agent instructions are protected | Changes to those files need a person |
| Fail closed | An unreadable verdict is a refusal, and an unknown cost is not free | Some good work is sent back or paused |
| Local first | One process, files and Git. No server, database or cloud account | One controller on one machine. Losing it loses the run |

## System

Stranded has no service of its own. `stranded init` copies the harness into your repository, where it is ordinary code that you review, commit and own.

```mermaid
flowchart LR
    P["Person"] -->|"approves records and specifications"| C
    subgraph M["Your machine"]
        C["Controller · .harness/"]
        J[("Journal · one file per roadmap run")]
        G[("Your Git repository")]
        W["Agent steps in a write sandbox"]
        K["Setup and checks in a write sandbox"]
        C -->|"appends events"| J
        C -->|"worktrees, commits, local branches"| G
        C -->|"prompt and checkout"| W
        C -->|"candidate commit"| K
    end
    W -->|"model calls"| L["Model providers"]
    C -.->|"optional: files and prompt"| A["Worker in Bedrock AgentCore"]
    A -.->|"patch or answer"| C
    A -.-> B["Amazon Bedrock"]
```

- **Controller.** TypeScript on Node.js. It alone writes the journal and moves branches.
- **Runners.** One interface for every way to run an agent step: [Strands Agents](https://strandsagents.com/), a command line agent such as Claude Code or Codex, a Herdr session, or a worker in AWS. You change model or runner in the settings.
- **Sandbox.** `sandbox-exec` on macOS and Bubblewrap on Linux. It limits writes. It does not stop network access or most reads.
- **Nothing is pushed.** The result is a local branch. Pull requests, CI and deployment remain yours.

There are two ways to build. They share the runners, the sandbox and the Git code.

| | `stranded run` | `stranded roadmap run` |
| --- | --- | --- |
| Builds | One feature | Many features, some depending on others |
| Coordination | A fixed Strands `Graph` of six nodes | An event journal and a landing queue |
| State | In memory. An interrupted run starts again | Rebuilt from events. `resume` continues |
| Judge | The full [merge judge](TECHNICAL_DESIGN.md#merge-judge), which can ask for a person | Protected files, checks and reviewers |

The roadmap engine does not use the graph because its work is not known in advance: splitting a batch or returning a feature creates new steps. [ADR-0006](../../.project/adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) compares the alternatives, including Step Functions and Temporal.

## Domain model

The main terms of a roadmap run.

| Entity | What it is | Rule |
| --- | --- | --- |
| **Record** | A PRD or an ADR in `.project/` | Counts only if it is approved in the commit the run starts from |
| **Roadmap** | A list of features with dependencies | Has no cycles. Every feature has its own ID |
| **Feature** | The unit that is approved, built and landed | Built only after everything it depends on has landed |
| **Specification** | The text a person approves for one feature | An approval holds for one SHA-256. Another text needs another approval |
| **Role** | What an agent is asked to do, such as architect, developer, tester or reviewer | Defined in a Markdown file whose hash is recorded |
| **Route** | A runner and a model, with an estimated cost | The controller picks the developer's route by expected cost for a passing result |
| **Step** | One call to an agent, in one role on one route | Starts only if its reserved cost fits the budget |
| **Candidate** | A commit that combines queued features on the current tip | Lands only after its own checks and review |
| **Landing** | The move of the integration branch to a candidate | In order, and only if the tip has not changed |

### Life of a feature

```mermaid
stateDiagram-v2
    [*] --> waiting
    waiting --> proposed: spec.proposed
    proposed --> approved: spec.decided, yes
    proposed --> rejected: spec.decided, no
    approved --> approved: work.failed, try again
    approved --> queued: feature.queued
    queued --> landed: landing.landed
    queued --> approved: landing.returned
    approved --> failed: feature.failed
    queued --> failed: feature.failed
    failed --> approved: feature.retried
    landed --> [*]
```

The diagram shows the usual path. A feature can also fail before approval, and a retry then goes back to the state it had reached. `blocked` is not a state: the report derives it for a feature that needs one that failed or was rejected.

### Events

State is never stored. It is computed by replaying `.harness/.runs/<run>/journal.jsonl`, and each event is on disk before the controller acts on it.

| Group | Events | What they tell you |
| --- | --- | --- |
| Run | `run.started`, `run.resumed`, `run.finished` | Which commit and records a run used, and how it ended |
| Approval | `spec.proposed`, `spec.asked`, `spec.decided` | Which exact text was approved, and how long the run waited for a person |
| Agent work | `step.started`, `step.finished`, `work.recorded`, `work.failed` | What each call cost, and which commit it produced |
| Tests | `tests.written`, `tests.sealed`, `evaluation.decided` | Which tests other agents wrote, and whether an evaluated product is good enough |
| Landing | `feature.queued`, `landing.checked`, `landing.prepared`, `landing.landed`, `landing.returned`, `landing.split` | Why a commit landed or did not |

This is a selection. [state.ts](../../.harness/src/roadmap/state.ts) defines them all.

`landing.prepared` is written before the branch moves and `landing.landed` after. If the controller stops between the two, it looks at Git when it resumes. If the branch already holds the candidate, it records the landing and does not repeat it. Git decides what has landed, and the journal explains why.

The journal is an internal format with a version number, not an integration point. Nothing publishes these events to other systems today. ADR-0006 describes how DynamoDB and EventBridge could do that later.

## Trust boundaries

| Input | Trusted? | Control |
| --- | --- | --- |
| Approved records and specifications | Yes | Approval in a terminal. Agents cannot change them during a build |
| Your settings and checks | Yes, you review them | Protected from agents |
| Agent output, local or remote | No | Write sandbox, protected files, checks and review. A patch from AWS is also validated before it is applied |
| The repository and its dependencies | Yes, and this is a limit | Their code runs in the write sandbox, but with network access and most of your read permissions |

**Use it only on repositories you trust**, and keep credentials you do not want to expose off that machine. See [isolation](TECHNICAL_DESIGN.md#5-isolation-and-sensitive-data) for what each platform does and does not block.

## When to use it

**A good fit:** several features that can be built at once, work too large for one context, or changes where you need to show which text was approved and which commit was checked. The project needs checks that run from the command line and fail when something is wrong. Stranded is only as strict as they are.

**A poor fit:**

- **Small work.** On six small features, one agent and a roadmap run passed the same 74 hidden tests. The agent took 4.2 minutes and $0.92, the roadmap 9.5 minutes and $7.72. This is [one run each](../BENCHMARK.md#first-results), so an indication and not proof. Work too large for one agent has not been measured.
- **Code you do not trust,** or projects without useful tests.
- **Fully unattended runs.** Approvals need a person at a terminal.
- **Checks that need Docker** on Linux, because the sandbox hides its usual socket.

## Decisions

| Decision | Why | Status |
| --- | --- | --- |
| [ADR-0001](../../.project/adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md) · Keep acceptance checks away from developers | An agent can fit code to any check it can read | Accepted |
| [ADR-0002](../../.project/adrs/ADR-0002-build-the-cli-from-the-repository-harness.md) · Build the CLI from this repository's harness | One runtime, tested on itself, and `init` works offline | Proposed, already in use |
| [ADR-0003](../../.project/adrs/ADR-0003-run-each-hat-as-an-isolated-subagent.md) · Run each planning hat in its own process | Reviewers that see each other's answers can influence each other | Accepted |
| [ADR-0004](../../.project/adrs/ADR-0004-choose-the-planning-workflow-foundation.md) · Use the OpenSpec format for feature specifications | A widely used format, with approval added by Stranded | Accepted |
| [ADR-0005](../../.project/adrs/ADR-0005-choose-the-api-contract-format.md) · Write API contracts in OpenAPI | Existing tools were found for every required check | Accepted |
| [ADR-0006](../../.project/adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) · Use an event journal and a landing queue | Recovery without a service to run, and one check for several features | Accepted |
| [ADR-0007](../../.project/adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md) · Run cloud steps on Bedrock AgentCore | One microVM per step, behind an interface that allows a replacement | Accepted |
| [ADR-0008](../../.project/adrs/ADR-0008-check-several-landing-candidates-at-once.md) · Check several candidates at once | More landings per hour when checks are slow | Accepted, off by default |
| [ADR-0009](../../.project/adrs/ADR-0009-share-installed-packages-between-checkouts.md) · Share installed packages | Disk use grows with changes, not with the number of agents | Accepted |

An accepted decision is not always built. The [implementation plan](../IMPLEMENTATION_PLAN.md) tracks what is done.

## Maturity and risks

Stranded is at version 0.1.0 and is not on npm. What is known today:

- The mechanism is tested with simulated agents on Linux and macOS.
- Runs with paid models have been small. There are no speed or cost figures from a real project.
- The AgentCore runner has never run on AWS.
- `stranded run` has no spending limit. Roadmap runs require one, but calls already running can cross it. Only a limit at the provider is hard.
- A newer CLI does not update a harness that is already installed. You compare and merge it.

For a first trial, use a repository you trust with a few small features, set a spending limit and leave out `--merge`. You can first see the whole flow [without paying](../GETTING_STARTED.md#see-it-work-without-paying).
