---
id: "ISSUE-0008"
type: bug
created: "2027-01-01"
owner: null
priority: medium
blocked_by: []
related: [PRD-0002]
---

# ISSUE-0008 — Check the Herdr runner with Herdr Core

## Problem

The `herdr` runner calls the `herdr` command. Herdr Core is controlled with `hc` and talks to another server, so the profiles `hybrid_default` and `fast` may not start their architect there. This was read in the code and not tried.

## Scope

Find out whether the runner works with Herdr Core. Support it, or say clearly which Herdr is needed and stop early with that message.

## Acceptance criteria

- [ ] A real architect step starts, returns its answer and ends in a supported Herdr.
- [ ] With an unsupported one, `stranded check` says so before any work starts.

## Verification

A manual run with a throwaway project, and the runner tests.

## Resolution

Not started.
