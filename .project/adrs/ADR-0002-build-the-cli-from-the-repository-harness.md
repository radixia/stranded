---
id: ADR-0002
status: proposed
created: "2026-12-23"
decision_date: null
decision_makers: []
supersedes: []
superseded_by: null
related: [PRD-0002, ISSUE-0002]
---

# ADR-0002 — Build the CLI from the repository harness

## Context and decision drivers

Stranded must build from a clean checkout before any release exists. The controller used to develop it must also work in other repositories. Local credentials and Stranded-specific build commands must stay out of generated projects.

## Options considered

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Maintain a separate scaffold | Easy to tailor project defaults | The runtime can drift from the tested controller |
| Download the repository at initialization | Small CLI | Requires network access and a trusted revision at installation time |
| Embed selected controller files and project defaults | Offline initialization and one runtime source | New runtime files must be added to the build list |

## Decision and rationale

Use the third option for the initial implementation. Keep the controller in `.harness/` and the public interface in [src/cli.mjs](../../src/cli.mjs). The [builder](../../scripts/build.mjs) embeds the runtime and profiles with starter project commands. Each role builds from its own revision. The running controller remains on the original revision for the duration of a run.

## Consequences

The source checkout can build the first CLI. A target owns its installed controller and can edit its gates. An upgrade requires a deliberate comparison and merge. The explicit file list requires maintenance, and the target needs a separate locked dependency installation.

## Verification and review

Run `npm test` and `npm run test:smoke` after runtime, template or packaging changes. The second test installs a packed CLI and runs a generated project. Revisit this decision if upgrades frequently cause conflicts or the list repeatedly misses required files.
