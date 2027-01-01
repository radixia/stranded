---
id: "ISSUE-0005"
type: task
created: "2027-01-01"
owner: null
priority: high
blocked_by: []
related: [PRD-0002]
---

# ISSUE-0005 — Include the license in projects made with init

## Problem

`stranded init` copies the controller into other projects. Stranded is released under the Apache License 2.0, which asks for a copy of the license with the code. The generated folder has none.

## Scope

Add the license text to the files that `scripts/build.mjs` embeds, inside `.harness/` of the new project, and say in the generated README that it covers that folder only and not the project.

## Acceptance criteria

- [ ] A new `.harness/` holds the unedited license.
- [ ] The generated README says what the license covers.
- [ ] `init` still refuses to overwrite an existing installation.

## Verification

The CLI and smoke tests.

## Resolution

Not started.
