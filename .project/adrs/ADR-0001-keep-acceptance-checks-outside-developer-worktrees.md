---
id: ADR-0001
status: proposed
created: "2026-12-23"
decision_date: null
decision_makers: []
supersedes: []
superseded_by: null
related: [PRD-0001, ISSUE-0001]
---

# ADR-0001 — Keep acceptance checks outside developer worktrees

## Context and decision drivers

[PRD-0001](../prds/PRD-0001-verify-a-feature-across-an-api-and-ui.md) requires the product test to catch a UI that calls the wrong endpoint. Both development roles can edit their own checkouts. If a change also alters the expected result, the test may pass while the product contract is broken. We need a repeatable check against the actual candidate.

## Options considered

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Keep all checks alongside product code | Easy to run from the product alone | A developer can change the expected result in the same revision |
| Keep the acceptance driver and expected results in Stranded | Every candidate faces the same externally defined contract | Requires a separate driver and an explicit way to select the candidate |

## Decision and rationale

Propose the second option for the sample product. The controller would run the acceptance driver from its own checkout against a server built from the candidate SHA. Product unit tests stay with the product. This keeps the acceptance criteria consistent across development retries.

## Consequences

The driver must select an available port, verify the revision being served and stop the server on exit. Changes to the contract would require review alongside the product requirements. The choice would apply only to this fixture.

## Verification and review

Inject a wrong API route while letting the isolated UI tests pass. Verify the external driver fails and blocks branch creation. Revisit the decision if the driver cannot reliably target a specific build across supported platforms.
