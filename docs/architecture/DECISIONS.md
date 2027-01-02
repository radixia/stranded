# Status of the architecture decisions

Checked against the code on 1 January 2027. The status in a record says whether a decision was taken. This page adds whether it is built.

| | Count | Records |
| --- | --- | --- |
| Open, waiting for a decision | 1 | ADR-0002 |
| Accepted and built | 4 | ADR-0003, ADR-0006, ADR-0008, ADR-0009 |
| Accepted and partly built or proven | 2 | ADR-0001, ADR-0007 |
| Accepted and not built | 2 | ADR-0004, ADR-0005 |
| Superseded or rejected | 0 | |

## Open

| Record | What is there | What is missing |
| --- | --- | --- |
| [ADR-0002](../../.project/adrs/ADR-0002-build-the-cli-from-the-repository-harness.md): build the CLI from the repository harness | Built and in use. `stranded init` comes from it | The owner has not accepted or rejected it. The record asks for a new look if the list of shipped files repeatedly misses one. That has happened once, with the AWS account template |

## Accepted and built

| Record | Where | Still to know |
| --- | --- | --- |
| [ADR-0003](../../.project/adrs/ADR-0003-run-each-hat-as-an-isolated-subagent.md): run each hat, an independent reviewer of an idea, as an isolated process | [`scripts/hats.mjs`](../../scripts/hats.mjs), for work on Stranded itself | It is not part of the installed CLI |
| [ADR-0006](../../.project/adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md): event journal and landing queue | [`.harness/src/roadmap/`](../../.harness/src/roadmap/) | Moving the journal to AWS is described as a later step and is not designed |
| [ADR-0008](../../.project/adrs/ADR-0008-check-several-landing-candidates-at-once.md): several landing candidates at once | The `lanes` setting, 1 by default | A gain with real checks has not been shown |
| [ADR-0009](../../.project/adrs/ADR-0009-share-installed-packages-between-checkouts.md): share installed packages | [`packages.ts`](../../.harness/src/roadmap/packages.ts) and [`layers.sh`](../../.harness/tools/layers.sh), for `node_modules` on Linux and macOS | AgentCore workers still install their own |

## Accepted and partly built or proven

| Record | Built | Missing |
| --- | --- | --- |
| [ADR-0001](../../.project/adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md): acceptance checks outside developer worktrees | Roadmap runs, when `testCheck` names a command. Another agent writes the tests and [`sealed.ts`](../../.harness/src/roadmap/sealed.ts) hides them from developers | `stranded run` and the merge judge have no hidden tests |
| [ADR-0007](../../.project/adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md): cloud steps on AgentCore | The runner, the worker, its image and an account template | Nothing has run on AWS. Outbound network access is not restricted, which the record asks for before private code is used |

## Accepted and not built

| Record | Today | Effect |
| --- | --- | --- |
| [ADR-0004](../../.project/adrs/ADR-0004-choose-the-planning-workflow-foundation.md): feature specifications in OpenSpec format | One Markdown file for each feature. [PRD-0004](../../.project/prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) accepts this as an interim rule for roadmaps | No OpenSpec dependency, `milestones.yaml` or `.project/openspec/` |
| [ADR-0005](../../.project/adrs/ADR-0005-choose-the-api-contract-format.md): API contracts in OpenAPI | Nothing checks a contract | Add your own contract checks to the gates if you have an API |

In both cases only the protection of the folders exists: the merge judge refuses changes to `.project/openspec/` and `.project/api/`.

## Superseded

None. A replaced decision keeps its record, gets the status `superseded` and names the new one in `superseded_by`. See the [project workflow](../PROJECT_WORKFLOW.md#architecture-decision-records).

One rule around the decisions did change. PRD-0003 asked a person to approve every ADR. [PRD-0005](../../.project/prds/PRD-0005-plan-with-guardrails-and-test-with-separate-agents.md) lets approved guardrails cover some of them.
