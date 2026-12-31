---
id: "ADR-0005"
status: accepted
created: "2026-12-27"
decision_date: "2026-12-27"
decision_makers: [aletheia]
supersedes: []
superseded_by: null
related: [PRD-0003]
---

# ADR-0005 — Choose the API contract format

The project owner chose OpenAPI and accepted this text on 2026-12-27.

## Context and decision drivers

[PRD-0003](../prds/PRD-0003-shape-ideas-into-approved-features-and-milestones.md) needs an API contract that a person can approve (R13), that reports changes which break clients (R13), and that a running implementation can be checked against (R14). The same gates must run on GitHub and GitLab (R15). Projects may use any language, so tool coverage matters more than modelling power.

## Options considered

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| OpenAPI | [Schemathesis](https://github.com/schemathesis/schemathesis) tests a running API from the contract, [oasdiff](https://github.com/oasdiff/oasdiff) reports breaking changes and [Spectral](https://github.com/stoplightio/spectral) checks custom design rules | Describes HTTP APIs only. Support for the newest version is uneven |
| Smithy | Models resources and custom traits, and is not tied to HTTP | The [Java server generator](https://github.com/smithy-lang/smithy-java) and all of [Smithy TypeScript](https://github.com/smithy-lang/smithy-typescript) are in developer preview. No tool was found that tests any running API directly from a Smithy model |
| OpenAPI by default, Smithy per project | Leaves room for projects that need Smithy | Two sets of gates to build and maintain. [Conversion to OpenAPI](https://smithy.io/2.0/guides/model-translations/converting-to-openapi.html) loses resource metadata, custom traits, prefix headers and non-HTTP protocols, so shared gates would miss them |

Sources were read on 2026-12-27. None of the tools has been run.

## Decision and rationale

Write API contracts in `.project/api/` as OpenAPI. It is the only option for which existing tools were found for every check R13 and R14 require, without a conversion step.

Use OpenAPI 3.1 by default. Use 3.2 only when the API streams typed events, which 3.2 describes with [`itemSchema`](https://github.com/OAI/OpenAPI-Specification/blob/main/versions/3.2.0.md). A project that uses 3.2 records which checks are weaker as a result.

The alternatives were 3.1 only, which leaves the structure of each event out of the contract, and 3.2 everywhere, which has the largest tooling gaps.

Three checks are required for every project with an API. Their tools are defaults that a project can replace, but it cannot drop a check.

| Check | When | Default tool |
| --- | --- | --- |
| The contract is valid and follows the project's design rules | Before approval | [Spectral](https://github.com/stoplightio/spectral/blob/develop/docs/guides/8-continuous-integration.md) |
| Breaking changes since the last approved contract are reported | Before approval | [oasdiff](https://github.com/oasdiff/oasdiff/blob/main/docs/BREAKING-CHANGES.md) |
| The running API matches the contract | Each milestone that touches the API | [Schemathesis](https://github.com/schemathesis/schemathesis/blob/master/docs/guides/cicd.md) |

A breaking change needs the user's explicit approval. It is not blocked outright. A replacement tool is a gate file under R16, and it must fail on a small set of deliberately broken examples before it is accepted.

The alternatives were fixed tools, which force the same dependencies on every project, and free choice of checks, which would let a project skip R14 unnoticed.

Three safeguards keep these checks trustworthy:

- **Repeatable gates.** Milestone and merge checks use a pinned tool version and a [fixed seed](https://github.com/schemathesis/schemathesis/blob/master/docs/reference/cli.md). A separate scheduled run explores new cases and reports its findings without blocking anyone.
- **Protected exceptions.** [Baselines](https://github.com/schemathesis/schemathesis/blob/master/docs/guides/baseline.md), [ignore lists](https://github.com/oasdiff/oasdiff/blob/main/docs/IGNORING-CHANGES.md) and tool settings are gate files under R16.
- **Readable approval.** The user sees a short summary of changed operations, with breaking changes first, alongside the full contract. Approval still binds to the exact contract text under R5.

### Decision guide

1. Does the feature add or change an API? If not, record that in the feature file and stop.
2. Does the API use HTTP? If not, this record does not cover it. Raise the contract format as a new decision.
3. Does it stream typed events? If so, use OpenAPI 3.2 and record the weaker checks. Otherwise use 3.1.
4. Do the default tools suit the project? If not, propose a replacement and show that it fails on the broken examples.
5. Run the first two checks, then approve the contract with its summary. Run the third in each milestone that touches the API.

### Questions

- **9.1** — Resolved. OpenAPI.
- **9.2** — Resolved. OpenAPI 3.1 by default, and 3.2 for APIs that stream typed events.
- **9.3** — Resolved. Three required checks with replaceable default tools.
- **9.4** — Resolved. Repeatable gates, protected exceptions and a readable summary.

## Consequences

APIs that do not use HTTP cannot be described by this contract. Contract tests sample behaviour, so an implementation can still differ from its contract in ways they miss. A fixed seed repeats the same cases, so an agent could satisfy those and miss others. The scheduled run may catch some of these, but only after the merge.

Streaming APIs get weaker checks on 3.2. oasdiff's [checks on streamed items are incomplete](https://github.com/oasdiff/oasdiff/issues/1167), and [Prism](https://github.com/stoplightio/prism/issues/2727) and [OpenAPI Generator](https://github.com/OpenAPITools/openapi-generator/issues/22728) have open requests for 3.2. AI products often stream, so this exception may become common.

PRD-0003 still offers Smithy in its project structure, R13 and the decisions list. Those passages need updating to match this record.

The default tools bring Node, the oasdiff binary and Python into a project, or Docker for the last two. The third check also needs an API that the CI job can start. Someone must write and maintain the broken examples, and a replacement can pass them and still be weaker than the default.

## Verification and review

Before relying on the gates, run all three on GitHub and GitLab against one good contract and the broken examples. Repeat the third check on unchanged code and confirm that the result is the same.

Review the version rule when those three issues close, or if most projects end up on 3.2. Reopen the format decision if a project needs a contract for a non-HTTP API, or if the chosen tools cannot run the same gate on GitHub and GitLab.
