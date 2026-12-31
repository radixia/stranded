---
id: "ADR-0003"
status: accepted
created: "2026-12-25"
decision_date: "2026-12-27"
decision_makers: [aletheia]
supersedes: []
superseded_by: null
related: [PRD-0003]
---

# ADR-0003 — Run each hat as an isolated subagent

The project owner chose isolated subagents with no shared context on 2026-12-25. The first round used the host's subagents, and one hat reported seeing the owner's earlier messages. On 2026-12-26 the owner asked for a blind round and for the leak not to recur, which leads to the last option below. The owner accepted this record on 2026-12-27.

## Context and decision drivers

[PRD-0003](../prds/PRD-0003-shape-ideas-into-approved-features-and-milestones.md) asks nine hats to examine the same idea. If they share a conversation, later hats can anchor on earlier findings or on the user's stated preference. Independence and breadth matter most, followed by cost and speed.

## Options considered

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| One agent plays all hats in sequence | Cheapest, with no merging | Each hat sees the previous answers |
| Hats debate in a shared conversation | Can answer each other | Conformity and higher cost, with weak evidence of benefit |
| One subagent per hat, launched by the session's host | No exchange between hats, runs in parallel | The host can add conversation context that nobody wrote in the brief |
| One fresh process per hat, with its input checked | Nothing reaches a hat except the brief, and a leak stops the round | Repeated reading, duplicate findings, a separate merge step and a runner to maintain |

## Decision and rationale

Run each hat as its own fresh process through [scripts/hats.mjs](../../scripts/hats.mjs). Never use the host's subagent tool for hats. All receive the same neutral brief and differ only in their hat's question. The brief leaves out the user's preferences and the drafter's suggestions. No hat sees another's output. The facilitator merges the results afterwards.

The runner enforces this on every round:

- Each hat works in its own export of the last commit, without Git history or withheld records. Customizations, memory, plugins and sessions are off, and there is no shell or write tool.
- Before any model call, a local stand-in for the API captures each hat's real request. Anything beyond the brief, the reviewer instruction and the CLI's own neutral environment lines stops the round.
- The stand-in also asks each hat's process to read and search a withheld file. If either works, the round stops.
- Each hat is recorded as completed or failed, with a hash of its prompt. Reports stay in the ignored `.harness/.runs/` directory.

## Consequences

The check runs with a placeholder key, so text added only for a signed-in account would not be seen. A CLI update that adds new text stops the round until someone reviews it. Anything committed to the repository is visible to hats unless it is withheld by path. Hats have web access, so briefs must not contain secrets.

Separate contexts prevent hats from influencing each other directly. They do not remove blind spots shared by hats running on the same model, so agreement between hats is not independent confirmation. The facilitator can distort findings while merging, so the original reports must remain available to the user during the session.

## Verification and review

Run `npm run hats -- BRIEF.md --check` to test isolation without model calls. [Regression tests](../../scripts/hats.test.mjs) cover leaked context and a readable withheld file. After five sessions, compare the number of findings that changed a decision with the cost. Revisit this choice if one agent with a checklist does as well.
