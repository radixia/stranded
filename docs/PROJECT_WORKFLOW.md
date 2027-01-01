# Project records and issue workflow

Store project records in [`.project/`](../.project/). Keep explanations, architecture and the implementation plan in `docs/`. The harness writes each run's approved specification to the target project's `docs/architecture/current-spec.md`. These project records are maintained separately.

## Choose a record

| Question | Record | Location | Starting state |
| --- | --- | --- | --- |
| Who needs this and how will we know it works? | Product requirements document (PRD) | [prds](../.project/prds/) | `draft` |
| Which consequential technical choice did we make and why? | Architecture decision record (ADR) | [adrs](../.project/adrs/) | `proposed` |
| What can someone deliver and verify in one change? | Issue | [issues/todo](../.project/issues/todo/) | `todo` |

A small bug can start with one issue. Add a PRD for a feature with multiple requirements or stakeholders. Add an ADR when alternatives have lasting consequences. A single PRD can lead to several ADRs and issues.

`stranded plan` writes these records with you, from an idea to a roadmap file. `stranded run` and `stranded roadmap run` refuse to build without an approved PRD and its accepted ADRs, unless you pass `--skip-planning`. See [the quickstart](../QUICKSTART.md#approve-the-plan-first).

## Create and move records

Run these examples from the repository root. The helper uses Node.js built-ins and works before installing the harness.

```sh
npm run record -- new prd "Recover interrupted runs"
npm run record -- new adr "Persist run state in a local directory"
npm run record -- new issue "Report abandoned worktrees after interruption"
```

The helper prints the new path. Open the file, replace the prompts and fill in the relevant metadata. Use the actual issue ID from the printed path in the move commands. These examples assume the new issue is `ISSUE-0003`.

```sh
npm run record -- move ISSUE-0003 in-progress
npm run record -- move ISSUE-0003 done
```

The helper creates or moves local Markdown files. You still review, stage and commit the files. It does not create GitHub issues, change Roma tasks or evaluate the acceptance criteria. For a manual workflow, copy a [template](../.project/templates/), replace its placeholders and move the file between folders when its state changes.

## Shared conventions

- Use one English Markdown file per record. Keep the ID and filename stable after creation, for example `ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md`.
- Number each type independently. For issues, count all three status folders. The helper uses the highest existing number plus one. Before merging parallel branches, resolve any collisions and update references to the newer record.
- Keep YAML metadata at the top. Use ISO dates such as `2026-12-23`, `null` for unknown values and lists for references. The helper supplies the UTC creation date.
- Use `related` for relevant IDs and `blocked_by` for actual issue dependencies. Link stable PRD and ADR paths in prose. Refer to issues by ID because their folder changes. To find one, run `ls .project/issues/*/ISSUE-0001-*.md`.
- Give an owner only when someone takes responsibility. Record real review decisions and evidence. Keep credentials, private transcripts and raw environment dumps out of records.

## Issues

Use the [issue template](../.project/templates/issue.md). Describe the problem, its impact, the intended change and what stays out of scope. Use `type` values such as `bug`, `feature`, `task` or `maintenance`. For a bug, include the environment, reproduction steps and expected versus actual behavior. Set `priority` to `high`, `medium` or `low` when triaged. Write observable acceptance criteria and a verification procedure.

**The folder is the issue status.** Move the same file and keep its ID. There is no separate status field to synchronize.

| Folder | When to use it | What to record |
| --- | --- | --- |
| [todo](../.project/issues/todo/) | New, triaged or returned to the backlog | Problem, scope, acceptance criteria, dependencies and verification plan |
| [in-progress](../.project/issues/in-progress/) | Work has started, including review or testing | Owner, current blockers and links to work in progress |
| [done](../.project/issues/done/) | Work has been verified or deliberately closed | Resolution, actual test results and supporting evidence. For cancellation or duplication, record the reason and replacement ID if applicable |

If work is blocked, retain its current folder and update `blocked_by`. To reopen an issue, move it back to `todo` or `in-progress`, explain why and retain the earlier resolution. Keep one copy across all folders, including after reopening. [GitHub's issue guidance](https://docs.github.com/en/issues/tracking-your-work-with-issues/using-issues/creating-an-issue) also covers descriptions and cross-references.

## Architecture decision records

Use the [ADR template](../.project/templates/adr.md) for one decision. Document the context, constraints, viable alternatives, benefits and costs. State the choice and its rationale. Include consequences, a way to verify the decision and a condition for revisiting it. The structure follows [Markdown Architectural Decision Records](https://adr.github.io/madr/).

1. Start with `proposed`. Include the current approach as an option when it is viable.
2. After review, record `accepted` or `rejected`, the decision makers and the decision date. Preserve the rationale either way.
3. When replacing an accepted choice, create a new ADR. Once accepted, mark the old ADR `superseded`, set its `superseded_by` and add the old ID to the new ADR's `supersedes` list. Keep the original reasoning intact.
4. Update the [decision status](architecture/DECISIONS.md) when a decision is taken, built or replaced.

See [ADR-0001](../.project/adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md) for an accepted decision about where acceptance checks live.

## Product requirements documents

Use the [PRD template](../.project/templates/prd.md) to define the user's problem, desired outcomes, measurable targets, scope and exclusions. Describe the primary journey, failures and recovery. Give each requirement a local ID such as `R1`. Connect it to an acceptance criterion, then reference it from implementation issues as `PRD-0001 R1`. Include dependencies, risks, rollout, rollback conditions and unresolved questions. See [Atlassian's PRD guidance](https://www.atlassian.com/agile/product-management/requirements) for additional background.

1. Start with `draft`. Record the owner and reviewers as they become known.
2. Move to `in-review` once the scope and acceptance criteria are testable. Set `approved` after agreement and record the date and rationale for material scope changes.
3. Track delivery in linked issues. Mark the PRD `delivered` when acceptance criteria have evidence. Use `retired` for obsolete requirements and link any successor.

The CLI is the first deliverable. See [PRD-0002](../.project/prds/PRD-0002-create-a-development-harness-with-stranded.md), [ADR-0002](../.project/adrs/ADR-0002-build-the-cli-from-the-repository-harness.md) and `ISSUE-0002` for the self-hosting workflow. IDs reflect creation order. The [implementation plan](IMPLEMENTATION_PLAN.md) sets priorities.

See [PRD-0001](../.project/prds/PRD-0001-verify-a-feature-across-an-api-and-ui.md) for the draft behind [the sample product milestone](IMPLEMENTATION_PLAN.md#1-exercise-the-complete-workflow-on-a-small-product). Its first task is `ISSUE-0001`.
