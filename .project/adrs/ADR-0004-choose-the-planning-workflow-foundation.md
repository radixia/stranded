---
id: "ADR-0004"
status: accepted
created: "2026-12-27"
decision_date: "2026-12-27"
decision_makers: [aletheia]
supersedes: []
superseded_by: null
related: [PRD-0003, ADR-0005]
---

# ADR-0004 — Choose the planning workflow foundation

The project owner accepted this decision on 2026-12-27 and added the requirement that Stranded has its own CLI.

## Context and decision drivers

Stranded is a harness for the whole software lifecycle. [PRD-0003](../prds/PRD-0003-shape-ideas-into-approved-features-and-milestones.md) needs a format and workflow for feature specifications. This decision covers that stage only. PRDs, ADRs, builds and merges are outside it.

The drivers, most important first:

1. Approval is bound to exact text, and approved records are frozen during a build.
2. Stranded is seen as implementing a widely used format, not competing with it.
3. Existing projects can adopt it, and small changes stay light.
4. Stranded can replace the tool if it takes an unwanted direction.
5. The licence is compatible with Apache 2.0.

## Options considered

Figures were read from GitHub and npm on 2026-12-27. Stars and downloads suggest adoption but do not prove use, and downloads include automated installs.

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Own format | Full control and one folder | Another competing format, with no existing users or tools |
| [OpenSpec](https://github.com/Fission-AI/OpenSpec) (MIT) | 77,900 stars and 7.9 million npm downloads in 30 days. Plain files, JSON output, built for existing code | No enforced approval: ["nothing is locked"](https://github.com/Fission-AI/OpenSpec/blob/main/docs/reviewing-changes.md). Fixed folder name. Major versions in January and November 2026 |
| [SpecsCore](https://github.com/specscore/specscore) (CC-BY-4.0 format, Apache 2.0 CLI) | Covers features, plans and decisions, with a linter. [Records a Git hash at approval](https://github.com/specscore/specscore/blob/main/spec/features/plan/README.md) | 12 stars, and one person wrote most commits. Approved plans stay editable |
| OpenSpec and SpecsCore together | Workflow from one, stricter records from the other | Both define requirements and tasks, so there are two sources of truth, a mapping to maintain and two projects to follow |
| [BMAD](https://github.com/bmad-code-org/BMAD-METHOD) (MIT, trademarked name) | 57,400 stars. Covers planning to build, with a short path for small changes | Its agents and method overlap most of Stranded. Assessed from its README only |

## Decision and rationale

Use the OpenSpec format for feature specifications. Include a pinned version of its tool in Stranded, keep its files in `.project/`, and run it only through Stranded. Stranded adds the control that OpenSpec leaves to the user. SpecsCore is not used.

- **Format.** Use OpenSpec's standard files and default schema. Stranded adds one file to each change, `milestones.yaml`, which groups and orders the tasks in `tasks.md` without repeating them. OpenSpec ignores this file, so Stranded validates it.
- **Division of work.** OpenSpec creates changes, supplies writing instructions, validates requirements and merges finished ones into the main specs. Stranded owns feature IDs, milestones, approvals, freezing and builds.
- **Wrapper.** All calls go through one interface limited to those four functions. No other Stranded code depends on OpenSpec's commands or output. OpenSpec is an exact-version dependency, not a copy of its source, and its own agent skills are not installed.
- **CLI.** Stranded has its own command-line interface, and it is the only entry point for people, agents and remote checks. It extends the existing `stranded` command. Users never need to install or call OpenSpec, and errors name Stranded's commands. The command names are designed separately.
- **Folder.** Stranded runs OpenSpec from `.project/`, so its files live in `.project/openspec/`. OpenSpec fixes the last folder name. There is no `openspec/` folder at the repository root.
- **Existing OpenSpec projects.** Setup offers to move a root `openspec/` folder into `.project/`. It shows the change first and never makes it silently.
- **Enforcement.** A required remote check refuses to merge feature work without a valid approval, however it was written. Projects cannot turn it off. Small changes use the light path in R10, with a short approval.
- **Description.** Say that Stranded uses the OpenSpec format, and do not imply endorsement.

```text
.project/
├── prds/  adrs/  issues/       Requirements, decisions and small tasks
├── openspec/                   Feature specifications: specs/ and changes/
├── design/                     Design system and mockups
└── api/                        API contract
```

The owner first considered `openspec/` at the root beside a renamed `stranded/` folder. That keeps OpenSpec's own commands working, but those commands can build and archive without approval. One folder run by Stranded was preferred for that reason.

## Consequences

- All planning records stay in one versioned folder.
- An existing OpenSpec project must move its folder, and its team must switch to Stranded's commands.
- The CLI becomes a public interface. Its commands and machine-readable output must stay stable when OpenSpec changes or is replaced.
- OpenSpec's own commands do not find the files from the repository root, and creating a change there starts a second `openspec/` folder, as the trial observed. The structure check in R11 must reject it.
- A feature becomes a folder of files, so approval must cover the whole folder and the mockups and contracts it links to.
- Archiving moves and renames that folder. Approvals must refer to a stable feature ID and account for the move.
- OpenSpec can still archive a change with no approval if someone runs it from `.project/`. The required remote check must catch this.
- Replacing the tool means reimplementing four functions. Replacing the format would also need a migration for users, so it is the harder commitment.
- OpenSpec lists support for Claude Code, Codex and Antigravity. Herdr and Strands were not found in its list and need Stranded's wrapper.
- Any OpenSpec code that Stranded redistributes must keep its MIT notice.

If this is accepted, PRD-0003 needs these changes, each approved by the owner: the project structure, where `openspec/` replaces `features/`, "one file per feature", the milestone location, R6, R11 and R15.

## Verification and review

A trial with OpenSpec 2.4.2 on 2026-12-27, outside this repository, observed that:

- OpenSpec worked from `.project/` with its files in `.project/openspec/`, and did not find them from the repository root;
- a standard change with an added `milestones.yaml` validated and archived normally, and the file was kept;
- OpenSpec accepted a milestone with no check and an unknown dependency, while a prototype wrapper rejected both;
- the prototype blocked a build after an approved file was edited or a new one added;
- the prototype gave the same verdicts without OpenSpec on one valid and one broken feature.

Not tested: replacing the merge step, linking milestones to tasks, detecting a direct archive, and use within each host.

Before building on this, test those four points on one real feature. Test each new OpenSpec version against the wrapper before raising the pin.

Reopen this decision if:

- OpenSpec changes its licence, or makes its format depend on a hosted service;
- it adds approval or build control that conflicts with Stranded's;
- two upgrades in a row break the wrapper;
- the owner finds that merged specs are not being used.

## Unresolved objections

- Once wrapped, OpenSpec contributes little beyond its format and merge step, yet its releases must still be followed.
- Hiding OpenSpec's own commands weakens the benefit of its wide adoption. Users recognise the format but must learn Stranded's commands.
