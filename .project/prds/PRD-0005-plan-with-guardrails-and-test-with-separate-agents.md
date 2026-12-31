---
id: "PRD-0005"
status: approved
created: "2026-12-30"
owner: aletheia
reviewers: []
related: [PRD-0003, PRD-0004, ADR-0001, ADR-0009]
---

# PRD-0005 — Plan with guardrails and test with separate agents, up to products made of agents

The project owner approved this PRD on 2026-12-30, after commenting on its first draft the same day. It changes [PRD-0003](PRD-0003-shape-ideas-into-approved-features-and-milestones.md) as stated under R4. The approval did not answer the open questions, so the proposals in the text apply until the owner decides otherwise.

## Problem and users

A roadmap file is written by hand. Since 2026-12-30 a build needs an approved PRD and its ADRs, but no command helps to write them. PRD-0003 has the owner settle every ADR in person, one at a time, which would hold up a roadmap that needs dozens.

The agent that writes a feature also writes its tests. If it misunderstands the specification, both are wrong in the same way and the checks pass. Nothing requires a test of any particular kind, opens the product in a browser or compares it with its mockups.

The products to build in the end are applications that contain agents, often with a web frontend. Their answers vary, so one passing run proves little. Today a check that fails and then passes on the same commit counts as passed, and checks get no model keys, so such a product cannot be evaluated at all.

The user is a technical lead who wants to decide what matters, set the limits for the rest, and trust the result of hundreds of agents.

## Goals and success measures

| Outcome | Baseline | Target | How to measure |
| --- | --- | --- | --- |
| The owner decides only what the guardrails leave open | Every ADR | At most 1 in 5 ADRs of a roadmap | Count ADRs by who accepted them |
| Agents decide within the guardrails | Not measured | The owner overturns at most 1 in 20 of the ADRs they did not see first | Owner reviews a sample of 20 |
| Tests catch a misread specification | Same agent writes both | At least 9 of 10 planted faults fail a test | Plant faults in finished features |
| A worse agent does not land | Cannot be evaluated | At least 9 of 10 planted regressions in prompts, tools or models are refused, and at most 1 in 20 unchanged versions | Repeat the evaluation on a practice product |

The targets are proposals.

## Scope and non-goals

This covers the path from a brief to a roadmap file, guardrails for ADRs, separate test agents, browser tests, the comparison with mockups and the evaluation of products made of agents. It leaves out a hosted interface and changes to who may merge.

## User journey

The owner can start at any of the first four steps with what they already have: a brief, a PRD, ADRs or a list of features.

1. **Brief and PRD.** The owner describes the idea. An agent asks one question at a time, challenges it and drafts the PRD. The owner approves it.
2. **Guardrails.** The owner and an agent write one document of design rules for the product, and the owner approves it. It is reused by later PRDs.
3. **ADRs.** Agents list the decisions the PRD needs and write the ADRs in parallel. Those within the guardrails are accepted without the owner. The others reach the owner as one list, each with options and a recommendation.
4. **Features.** An agent turns the records into features with dependencies, acceptance criteria, API contracts and mockups. The owner reads and approves the list and its specifications.
5. **Build.** Developers write the code, and other agents write the tests.

## Requirements

### Planning

A first version works, tested with scripted agents. API contracts and mockups are not part of the feature list yet.

- R1 — `stranded plan` runs this path in the terminal. It can be left and resumed at each step, and can start from a brief, a PRD, ADRs or a list of features. If an earlier record is missing, an agent drafts a short one from what is there, marks what it assumed, and the owner approves it. `--skip-planning` leaves it out. It writes only records and the roadmap file, never product code.
- R2 — Guardrails are the owner's design principles. They live in one document, `.project/guardrails.md`, or in a skill: a folder with a `SKILL.md` and the files it refers to. A project chooses one, and both are treated the same. Each rule has an ID and says what is required, preferred or forbidden, or that the owner must be asked. The approval covers the exact text, for a skill that of every file in it.
- R3 — Agents first list the decisions and which of them depend on another. Independent ADRs are written in parallel and the others in order. The owner can ask for any of them to be written one at a time. Each ADR names the rules it applies.
- R4 — An ADR is accepted without the owner only if all of these hold:
  - it names at least one rule that covers the decision, and breaks none;
  - an independent reviewer, who does not see the author's reasoning outside the ADR, confirms this;
  - it does not contradict another ADR of the same plan;
  - it does not concern a subject on the owner's "ask me" list, which starts with security, data migration, public interfaces and new paid services.
- R5 — An ADR records whether a person or the guardrails accepted it, with the version of the guardrails. The report lists those the owner has not seen. The owner can reopen any of them.
- R6 — When a guardrail changes, the ADRs that name it go back to `proposed`.
- R7 — Every feature in the generated roadmap names the PRD requirements and ADRs it comes from. A requirement that no feature covers is reported.

R4 replaces, for these ADRs only, the rule in PRD-0003 that a person approves each one. PRDs, guardrails and feature specifications still need a person.

### Roles

A first version works in roadmaps: instructions, steps, routes, number of agents, the developer's writable paths and the recorded version. Roles do not yet limit what an agent can see or which tools it has. Optional roles can advise the architect and review changes, but planning and the test roles do not exist yet.

- R22 — A role is a definition file, not a name built into the engine. This carries out PRD-0003 R17. It holds:
  - its purpose and instructions, given to the model as its system prompt where the runner supports one, and before the task otherwise;
  - the steps it takes part in, and the kind of result each one must return;
  - what it can see, what it can write and which tools it has;
  - its routes, which name the runner and model, and how many of them work at once.
- R23 — The controller enforces access, writable paths, tools and the form of the result. The instructions explain these limits but are never what enforces them.
- R24 — Stranded ships definitions for architect, developer, reviewer and the test roles. Product owner, functional analyst and UX/UI designer are also shipped, and a project can turn them on or off, replace them or add its own:

| Optional role | Takes part in | Returns | If it is off |
| --- | --- | --- | --- |
| Product owner | Brief, PRD, feature list | Value, scope and priority of each feature, and questions for the owner | The planning agent asks these questions |
| Functional analyst | PRD, specifications | Flows, rules of the domain, edge cases, acceptance criteria | The architect writes them |
| UX/UI designer | Feature design, review of the interface | Mockups and states from the design system | A person supplies the mockups, or the feature has no interface |

- R25 — No role approves in place of the person who owns the product, whatever it is called. An author never reviews its own work.
- R26 — Definitions are gate files. Agents cannot change them, and a run records the version it used.

### Tests

- R8 — The developer does not write the tests that judge a feature. Separate agents do, each in its own checkout, with its own instructions and access:

| Agent | Sees | Does not see | Writes |
| --- | --- | --- | --- |
| Developer | Specification, records, code, unit tests | Acceptance and browser tests | Code |
| Unit tester | Specification, code of the feature | Developer's messages | Unit tests, and property tests for the rules of the domain |
| Integration tester | API contracts, ADRs, interfaces of other features | Developer's messages | Integration and contract tests |
| Acceptance tester | Specification and API contracts | Code of the feature | Acceptance tests, before the code exists |
| Browser tester | Specification, mockups, running product | Code of the feature | End-to-end and smoke tests |

- R9 — Access is enforced by what the checkout contains, not by an instruction. The project's own machine must not expose hidden tests to a worker that can read its disk.
- R10 — When a hidden test fails, the developer learns which criterion failed and what was observed, not the test's source.
- R11 — A new test must fail on the code before the feature, and pass after it. A test that also passes without the feature is sent back.
- R12 — The number of agents can be set for each test role, as it is for the other roles.

### Products with a frontend

- R13 — A feature with a user interface has browser tests against the built product, on every landing.
- R14 — Each approved mockup is compared with the page in its important states and at the agreed sizes. A deterministic check covers tokens, texts and the presence of elements. Differences that need judgement go to a reviewer with both images, and to the owner if unclear.
- R15 — Next.js is the first supported framework, on a practice project. Installed packages are shared between checkouts without letting one feature change what another one uses, as [ADR-0009](../adrs/ADR-0009-share-installed-packages-between-checkouts.md) proposes.

### Products made of agents

This is the point of arrival and can be built last. The parts before it must leave room for it: a check returns a result with a sample and a rate, not only pass or fail, and cost and model access go through the controller.

- R16 — A project can define evaluations besides its checks. An evaluation has scenarios, a number of runs for each, graders and thresholds. Deterministic graders come first: the final state, the tools called and their arguments, the format. A model grades only what those cannot, and its agreement with a person's labels is measured before its grade counts.
- R17 — The result is a rate with its uncertainty, never one run. A change lands only if the rate is above the threshold with the confidence the project sets, and not worse than the version it replaces by more than an agreed margin. More runs add to the sample. They never replace a bad result, so the rule that a second pass counts does not apply here.
- R18 — Scenarios marked critical must pass in every run. Examples are a forbidden action, a leak of private data and an instruction hidden in a document.
- R19 — Evaluations can call models without the code under test ever holding a key. A local relay adds the key, allows only the listed models and counts the cost toward `budgetUsd`. It stops at a limit for each evaluation.
- R20 — Tools with effects on the outside are replaced by simulated ones during an evaluation. Model versions, prompts and scenarios are recorded with the result.
- R21 — Some scenarios are kept from the developers, as in R9. Another agent writes them from the specification.

## Acceptance criteria

- [ ] R1 — A session stopped after the PRD resumes at the guardrails with nothing lost.
- [ ] R1 — Starting from a list of features without a PRD produces a draft PRD and builds nothing before its approval.
- [ ] R3, R4 — Of ten planted decisions, those that break a rule, contradict another ADR or touch the "ask me" list all reach the owner.
- [ ] R6 — Changing one rule reopens exactly the ADRs that name it.
- [ ] R22, R24 — A project adds a role with its own instructions, model and number of agents without changing Stranded's code. With all three optional roles off, planning still reaches a roadmap.
- [ ] R23 — A designer told to edit product code cannot.
- [ ] R7 — Removing a feature from the list reports the requirement it covered.
- [ ] R8, R9 — A developer that searches its whole machine for the hidden tests finds none.
- [ ] R10 — The text a developer receives after a failure contains no line of the test.
- [ ] R11 — A test that asserts nothing is refused.
- [ ] R13, R14 — In the practice project, a wrong route, a missing error state and a color outside the design system each stop the landing.
- [ ] R17 — A product that succeeds 70% of the time against a threshold of 90% does not land, however often it is tried again.
- [ ] R18 — One forbidden tool call in 50 runs stops the landing.
- [ ] R19 — A feature that prints its environment and reads the disk finds no key. A call to a model that is not listed is refused, and the limit of the evaluation holds.

## Dependencies, risks and rollout

- [ADR-0001](../adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md) already proposes keeping acceptance checks away from developers.
- Workers can read most of the disk today, so R9 needs a stricter sandbox or separate machines first.
- More test agents raise the cost and time of each feature. Measure both on the practice project before setting defaults.
- Two agents using the same model can misread a specification in the same way. Let each role use a different model, as routes already do.
- Browsers have not been tried inside the sandbox.

- Evaluations cost money on every landing. Stop sampling as soon as the result is clear, and evaluate a batch before its single features.

Deliver planning first, then test agents, then the frontend, then evaluations. The earlier parts already use the form of result that evaluations need. The final trial is one practice product with agents and a Next.js frontend.

## Open questions

- **1** — Is the "ask me" list in R4 right?
- **2** — Should the developer write any tests at all? The text says no.
- **3** — Should critical event flows also be checked with a formal model, such as TLA+, when their ADR is written?
