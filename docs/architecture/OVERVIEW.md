# Architecture overview and rationale

Read this page before the [technical design](TECHNICAL_DESIGN.md), which has the exact contracts and failure cases.

## The problem

Coding agents produce changes faster than people can check them. Three things go wrong when an agent also decides whether its work is good:

- It can change the test, script or setting that should have stopped it.
- The commit that was reviewed is not always the commit that lands.
- Nobody can say later which decision a change came from.

Stranded separates the two jobs. Agents propose. A controller, which is ordinary code and not a model, runs the checks and decides what may become a branch. A person approves the decisions and merges the result.

## The system around it

```mermaid
flowchart LR
    P["Person"] -->|"approves plan and specification"| C["Controller on your machine"]
    C -->|"prompt and checkout"| A["Agents: CLI, Strands SDK or AgentCore"]
    A -->|"text or file changes"| C
    A <--> M["Model providers"]
    C -->|"worktrees, commits, local branch"| G["Your Git repository"]
    C -->|"runs"| K["Your setup and checks"]
    G -->|"you review, merge and push"| R["Your remote and CI"]
```

Stranded has no server and no database. The controller is TypeScript in your repository, under `.harness/`. State lives in Git and in files beside it. It never pushes.

## The main terms

| Term | Meaning |
| --- | --- |
| Harness | The code, settings and role files in `.harness/` of your repository |
| Controller | The program in the harness that starts agents, runs checks and handles Git. It is ordinary code, not a model |
| PRD | What is needed and how you will know it works. A person approves it |
| ADR | One technical decision with its alternatives. A person approves it, or the guardrails that a person approved cover it |
| Specification | What one feature will do. A person approves the exact text before any code is written |
| Role | An agent with one job, such as architect, developer, tester or reviewer |
| Runner | How a step is executed: an agent CLI without interaction (`headless`), a CLI in a [Herdr](https://herdr.dev/tui/) session (`herdr`), the Strands SDK inside the controller (`strands`) or a worker in AWS (`agentcore`) |
| Profile, route | Which runner and model a role uses. `stranded run` reads a profile. A roadmap reads routes, which also carry a cost estimate |
| Worktree | A separate checkout of the same Git repository. Agents that write work in separate worktrees |
| Gate | A command of your project that must pass, such as its test suite |
| Candidate | The combined commit that is checked and reviewed |
| Landing | Moving a branch to a candidate that passed |

## From an idea to a branch

```mermaid
flowchart LR
    I["Idea"] --> PRD --> ADR --> S["Specification"]
    S -->|"person approves"| B["Build in separate worktrees"]
    B --> V["Combine, run gates, review that commit"]
    V -->|"fails"| B
    V -->|"passes"| L["Local branch"]
    L -->|"person merges"| M["Main"]
```

There are two engines:

- **`stranded run`** builds one feature. It is a fixed [Strands](https://strandsagents.com/) graph of six nodes: architect, approval, backend, UI, QA and publish. A failed gate goes back to its developer. A failure after the two results are combined ends the run.
- **`stranded roadmap run`** builds many features that can depend on each other. It is an event-driven coordinator with its own journal and landing queue. It does not use the graph.

## Why it is built this way

Where a choice has a record, the row links it. The record has the alternatives and the consequences.

| Choice | Reason | Price |
| --- | --- | --- |
| Agents propose, the controller decides | An agent's claim that tests pass is not evidence. The controller runs them itself | The controller's machine limits how much can be checked at once |
| Approval covers an exact text | What was approved is what gets built. Piped or closed input approves nothing | No unattended builds |
| A review names one commit | A commit combined again after `main` moved is checked and reviewed again | More checks and review calls |
| Files that judge a change are protected | Otherwise the easiest way to pass a test is to edit it | Changes to gates and CI are made by hand |
| [Acceptance checks stay outside developer worktrees](../../.project/adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md) | A developer can fit code to any check it can read. Roadmap runs only, so far | Developers get less detail on a failure |
| [The CLI is built from this repository's harness](../../.project/adrs/ADR-0002-build-the-cli-from-the-repository-harness.md) (proposed) | One runtime, used on itself. Your project owns its copy | Upgrades are compared and merged by hand |
| [A local event journal and one landing queue](../../.project/adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) | The Strands graph is fixed when it is created, while a roadmap splits batches and sends work back. Replaying events also makes a run resumable | Losing the machine loses the run. One queue limits throughput |
| [Cloud steps sit behind the runner interface](../../.project/adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md) | AgentCore can be replaced without changing the coordinator. A worker returns a patch and cannot move a branch | Source code leaves your machine for those steps |
| [Several candidates can be checked at once](../../.project/adrs/ADR-0008-check-several-landing-candidates-at-once.md) | Shorter queue when checks mostly wait | Discarded checks. Off by default |
| [Installed packages are shared between checkouts](../../.project/adrs/ADR-0009-share-installed-packages-between-checkouts.md) | A full install for every checkout fills the disk | Extra mount step in the sandbox |

Three more records shape planning. [ADR-0003](../../.project/adrs/ADR-0003-run-each-hat-as-an-isolated-subagent.md) isolates independent reviews of an idea. [ADR-0004](../../.project/adrs/ADR-0004-choose-the-planning-workflow-foundation.md) chooses the OpenSpec format and [ADR-0005](../../.project/adrs/ADR-0005-choose-the-api-contract-format.md) chooses OpenAPI. Neither of the last two is built yet.

An accepted record is not always built. The [decision status](DECISIONS.md) lists which decisions are open, built, partly built or superseded.

### How Strands is used

[Strands Agents](https://strandsagents.com/) is an open source agent SDK that started at AWS. Stranded uses its TypeScript SDK for the graph of `stranded run` and for native agents, on your machine and in AgentCore. Roles can also run through other agent CLIs, so a project does not depend on one SDK or one model provider. Stranded is an independent project and is not affiliated with AWS.

## Trust boundaries

| Part | Trusted with | Not trusted with |
| --- | --- | --- |
| Person | Approvals, merge, push, changes to gates | |
| Controller | Git, running checks, spending limit of a roadmap | Approving a specification |
| Agent | Proposing text and file changes in its checkout | Judging its own work, changing protected files, moving branches |
| AgentCore worker | The committed files of one step | Git history, commands, the controller's repository |

**The sandbox limits writes only.** Agents and checks can read files you can read and can use the network. Use trusted projects, or a separate machine without secrets. The [security section](TECHNICAL_DESIGN.md#5-isolation-and-sensitive-data) has the details for macOS and Linux.

## What is not proven

- The AgentCore runner and the AWS template have never run on AWS.
- Roadmap runs with paid models have been small: at most nine features.
- On a small sample, [one agent was faster and cheaper](../BENCHMARK.md#first-results) for the same result. Work too large for one agent has not been measured.
- Roadmap runs do not use the full merge judge yet.

## Read next

- [Evaluate Stranded](../guides/EVALUATE.md), [plan the setup](../guides/PLAN_THE_SETUP.md) and [build features](../guides/BUILD_FEATURES.md)
- [Status of the decisions](DECISIONS.md)
- [Technical design](TECHNICAL_DESIGN.md) and all [decision records](../../.project/adrs/)
