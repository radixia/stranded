---
id: ADR-0001
status: accepted
created: "2026-12-23"
decision_date: "2026-12-29"
decision_makers: [aletheia]
supersedes: []
superseded_by: null
related: [PRD-0001, PRD-0003, ISSUE-0001, ISSUE-0003]
---

# ADR-0001 — Keep acceptance checks outside developer worktrees

## Context and decision drivers

[PRD-0001](../prds/PRD-0001-verify-a-feature-across-an-api-and-ui.md) requires the product test to catch a UI that calls the wrong endpoint. Both development roles can edit their own checkouts. If a change also alters the expected result, the test may pass while the product contract is broken. We need a repeatable check against the actual candidate.

The same gap exists in every project. The merge judge blocks edits to gate files, but it still passes a function that returns only the answers in the visible tests. Developers can fit code to any check they can read.

## Options considered

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Keep all checks alongside product code | Easy to run from the product alone | A developer can change the expected result in the same revision |
| Keep the acceptance driver and expected results in Stranded | Every candidate faces the same externally defined contract | Requires a separate driver and an explicit way to select the candidate |

## Decision and rationale

Keep acceptance checks and their expected results outside every developer worktree. This applies to the sample product and to every change the merge judge evaluates.

- **Source.** Acceptance checks are derived from the specification a person approved. The judge never approves or changes a specification. If a check and the specification disagree, or the specification is unclear, the question goes to a person.
- **Access.** Developer agents can neither write nor read these checks, and failure messages do not reveal their expected values. The checks and their results stay out of the candidate's repository while the change is being built.
- **Execution.** The controller runs them from its own storage against a build of the exact candidate commit.
- **Product tests.** Unit tests stay with the product, and developers can still read and extend them.

This gives every candidate the same external contract and keeps developers from fitting code to the answers.

## Consequences

The sandbox must hide the storage from developer processes, which can read the whole disk today. Until that works, the checks are external but not secret. The controller needs a driver that selects the candidate, picks an available port when a server is involved and stops the server on exit. Contract changes require review alongside the product requirements. Developers get less detail when a hidden check fails, so some corrections will need a person.

The owner accepted this decision on 2026-12-29, with its scope extended from the sample product to the merge judge. The sealed exam that measures the judge is separate and is not covered here.

## Verification and review

- Inject a wrong API route while letting the isolated UI tests pass. Verify the external driver fails and blocks branch creation.
- Submit a function that returns only the answers in the visible tests. Verify an acceptance check stops it.
- Try to read the stored checks from a developer process. Verify the sandbox refuses.

Revisit the decision if the driver cannot reliably target a specific build across supported platforms, or if hidden checks send too many good changes to people.
