---
id: "PRD-0003"
status: approved
created: "2026-12-25"
owner: aletheia
reviewers: []
related: [PRD-0002, ADR-0001, ADR-0003, ADR-0004, ADR-0005]
---

# PRD-0003 — Shape ideas into approved features and milestones

The project owner approved this PRD on 2026-12-27.

## Problem and users

A developer using Stranded types one sentence and gets one specification to accept or reject. The work is then split into backend and UI, whatever the product is. The developer has no part in the architectural decisions, the choice of features or the order of work, and nothing questions the idea itself.

The user is a developer or small team who owns a product idea and wants to make its important decisions with strong, informed opposition before agents write code. Stranded is open source, so it must also work for people who don't know its internals.

## Goals and success measures

| Outcome | Baseline | Target | How to measure |
| --- | --- | --- | --- |
| The user makes the consequential decisions | One yes or no per run | Every ADR, feature and milestone plan has a recorded human approval before its build | Inspect the approval records |
| Ideas are challenged before they are built | No challenge | Every session records its material objections and how the user resolved them | Inspect the session outcome |
| Challenge is worth the time | Unknown | Most sessions change a requirement, decision, risk or check | Compare each record before and after its session over the first five uses |
| Builds follow the agreement | Fixed backend and UI split | Every published change maps to an approved milestone | Compare the branch with the feature record |

## Scope and non-goals

This covers the path from a first PRD draft to an accepted feature, including the interactive session, the research behind it, and milestone-based builds that replace the backend and UI split.

It leaves out a hosted interface, several people in one live session, automatic approval, direct pushes to `main`, and market research that needs paid data sources.

## User journey

1. **PRD.** The user brings an idea or first draft. The session challenges it and the user approves the PRD.
2. **Shape.** The architect lists the decisions the PRD forces. The user and agent settle them one at a time as ADRs, then agree on a feature map.
3. **Plan.** For one feature, they agree on the design first and the milestones second. The design includes mockups for any user interface and a specification for any API.
4. **Build.** An implementer completes each milestone. Checks and a reviewer verify it. Work returns to the user if it contradicts an approved record.
5. **Accept.** The user reviews the finished feature against its criteria.

The user can leave any session and resume it. Rejecting a proposal keeps the discussion and returns to the open question.

## The interactive session

The same five moves apply to a PRD, an ADR or a feature plan.

1. **Frame.** The facilitator restates the idea as a neutral question, separates facts from assumptions and confirms the goal. The user's preferred answer is held back from the reviewers.
2. **Research.** The agent looks for existing solutions, established practice, counterexamples and failures. It prefers primary sources and records links and dates.
3. **Review.** One reviewer covers all nine hats' questions. The nine separate hats run only when the user selects them, or accepts a suggestion to use them for a complex or contested idea. Each hat examines the same brief separately, without seeing the others. It returns at most three material findings, or says it has none.
4. **Deep dive and challenge.** The facilitator merges duplicates, shows where hats disagree and takes the most consequential question first, one at a time. A challenger argues the strongest evidence-based case against the emerging choice, then runs a premortem: it is a year later and this failed, so why?
5. **Decide.** The user chooses. The session records the choice, the rejected options, unresolved objections and what evidence would reopen the question.

### The nine hats

| Hat | Main question |
| --- | --- |
| Product | Does this solve a real problem, and what is the smallest useful version? |
| User experience | Can people understand it, use it and recover from mistakes? |
| Business | Why is it worth doing, and what does it cost to build and run? |
| Marketing | Who is it for, why would they choose it, and how will they hear of it? |
| Technology | Is it feasible, simple and easy to change? |
| Security and privacy | How could it be abused, and what data is exposed? |
| Operations | How does it fail, and how do we detect and repair that? |
| Legal and compliance | Which obligations, licences or liabilities apply? |
| Delivery | What should come first, and what could block or delay it? |

The facilitator and challenger are roles outside the nine. The single reviewer uses the same nine questions as a checklist.

## Project structure

Every project using the harness keeps its planning artefacts in `.project/`, which is always versioned in Git.

```text
.project/
├── prds/  adrs/  issues/       Requirements, decisions and small tasks
├── openspec/                   Feature specifications in OpenSpec format
│   ├── specs/                  What the product does now
│   └── changes/                One folder per feature, with design, tasks and milestones.yaml
├── design/
│   ├── system/                 The project's design system: tokens, components and usage rules
│   └── FEAT-0001/              Mockups for each section, with their important states
└── api/                        The API contract, in OpenAPI
```

- **Mockups** use the project's design system. If it already lives elsewhere, `system/` points to it instead of copying it. If there is none, agreeing on a small one comes before the first mockup. Each mockup is a self-contained HTML page, which people can open and agents can read exactly.
- **API contracts** are written in OpenAPI, 3.1 by default and 3.2 for APIs that stream typed events. A project that uses 3.2 records which checks are weaker as a result. APIs that do not use HTTP need a new decision. See [ADR-0005](../adrs/ADR-0005-choose-the-api-contract-format.md).
- **Projects without a user interface or API** record that in the feature's design and skip the folder.

## Evidence behind the design

| Finding | Consequence here |
| --- | --- |
| Multi-agent debate [often fails to beat simple single-agent baselines](https://arxiv.org/abs/2502.08788). A [study of small models](https://arxiv.org/abs/2609.35875) found that personas reduced accuracy and that most of the benefit came from the first exchange. | Hats are checklists that widen coverage. They are not experts and do not vote. There is one independent round and no open-ended debate between agents. |
| Models agree more when a user [states a view confidently or in the first person](https://arxiv.org/abs/2602.23971). Turning statements into questions reduced this. | Reviewers get a neutral question without the user's preference. |
| Role-played devil's advocacy is [reported to be weaker than sincere dissent](https://behavioralscientist.org/stop-playing-devils-advocate-and-other-advice-for-better-decision-making/). This rests on secondary reports, as the original paper could not be read. | The challenger must bring evidence or a concrete failure case. It concedes when it has none. |
| Premortems are widely used, but [controlled evidence is limited](https://www.wikipedia.org/wiki/Premortem). | Use one short premortem per session and measure whether it helps. |
| [ATAM](https://en.wikipedia.org/wiki/Architecture_tradeoff_analysis_method) evaluates architectures through business drivers and prioritized quality scenarios. | ADR sessions test each option against a few concrete scenarios. |
| A [review of spec-driven tools](https://www.martinfowler.com/articles/exploring-gen-ai/sdd-3-tools.html) found them too heavy for small problems and tedious to review. Agents also ignored instructions. | Scale the session to the risk, keep records short and enforce agreements with checks. |

The first three rows cite abstracts or secondary reports. The model studies measured benchmark tasks, so their relevance to product design is an inference to test.

## Requirements

- R1 — Run each session as an interactive conversation that can be left and resumed. Discuss one decision at a time, with options, trade-offs and a recommendation.
- R2 — Review with a single reviewer by default, and offer the nine hats as an optional step. Run each hat as a separate process with no shared context, verify its full input before any model call, and before the user's preference is disclosed. Label each finding as sourced, observed in the code or assumed.
- R3 — Research current practice with cited sources. Treat web content as untrusted data. The research agent has no credentials and cannot write to the repository.
- R4 — Preserve material objections and the user's response, even when the user overrules them. Agents never approve, vote or treat silence as consent.
- R5 — Bind approval to the exact committed text of a PRD, ADR, feature or hotfix issue. Approved records are frozen while a build runs. If one must change, pause the build, approve the change, keep the milestones it does not affect and check the rest again. A feature cannot be built until its PRD and ADRs are approved. A hotfix cannot be built until its issue is approved, as set out in R10. Approval of a feature covers its whole folder and the mockups and contracts it links to. It stays tied to a stable feature ID when the folder is archived.
- R6 — Hold each feature's design, acceptance criteria and milestones in one folder in OpenSpec format, with the milestones in `milestones.yaml`. Each milestone is a demonstrable end-to-end slice with its scope, category, dependencies and checks.
- R7 — Build from approved milestones with implementer and reviewer roles. Run milestones in parallel only when the plan marks them independent.
- R8 — Pause the build and return to the user in four cases:
  - The work deviates from an approved record. Pause immediately.
  - A failure persists after a limited number of retries. Temporary faults use exponential back-off. A failing check is retried at once with its error, under the same limit.
  - A feature is complete.
  - All milestones in a category the user marked as a checkpoint are complete.
- R9 — Prevent implementers from changing approved records or the checks that judge their work.
- R10 — Offer a light path for small changes, with one reviewer, no separate hats and no PRD. Show the expected scale of a session before it starts and let the user stop early. Hotfixes use this path. A hotfix needs at least an approved issue, which states the problem, the scope and the checks, and takes the place of the PRD and feature folder. All other gates still apply. If the work goes beyond the approved issue, it pauses under R8.
- R11 — Create and enforce the `.project/` structure in every project that uses the harness. Preserve existing files and report conflicts. Offer to move an existing root `openspec/` folder into `.project/`, showing the change first. Reject one that appears there later.
- R12 — For a feature with a user interface, produce mockups of each affected section from the design system, including empty, loading and error states where they apply. The user approves them with the feature.
- R13 — For a feature that adds or changes an API, save its contract in `.project/api/` as OpenAPI before the build. Two checks run before approval. The first confirms that the contract is valid and follows the project's design rules. The second reports breaking changes since the last approved contract, which need the user's explicit approval. The user approves the contract with the feature.
- R14 — Treat approved mockups and API contracts as approved records under R5, R8 and R9. A third check confirms that the running API matches its contract, in each milestone that touches the API. A project can replace the default tool for any of the three API checks, but cannot drop a check.
- R15 — Enforce guardrails in layers: agent rules, Git hooks, controller checks and required remote checks. The project's own versioned files define the gates, and the local and remote layers run the same ones. Support GitHub Actions and GitLab CI/CD. Agent rules explain a limit but never count as its enforcement. The remote check that a feature or hotfix has a valid approval is mandatory, and a project cannot turn it off.
- R16 — Protect the files that define a gate, including CI workflows, hooks, agent rules, harness configuration, check scripts and the protected list itself. Agents cannot write to them. A change is committed only after the user explicitly approves its exact diff. Gates always run from an approved commit, never from the agent's working copy.
- R17 — Let a project define specialist agents, such as a designer or API designer. Each has its own runner, model, rules, writable paths and checks. A second opinion on their work is on by default and can be turned off. Its model is set explicitly and must differ from the author's.
- R18 — Run sessions and builds with Claude Code, Codex, Herdr, Antigravity or Strands, whichever the user already uses. Records and approvals are identical across them. State which guarantees a host cannot provide.
- R19 — Let agents push only to their own branches and open pull or merge requests under their own identity. Only a dedicated merge agent can squash-merge to `main`, at another agent's request. It may do so only for changes the user enabled for that feature, with every required check passing, and never for gate files or approved records. The rules come from `main` and are enforced outside the agent, so it can refuse a permitted merge but never allow a forbidden one. It has no admin or bypass rights, writes no code, and no other agent can read its credentials. Squashing creates a new commit, so the branch must be up to date and the merged content must equal the verified content. The one exception for approved records is archiving a finished feature. Stranded does the archiving, and the remote check repeats it from the approved text. The merge agent may proceed only if the results are identical. Otherwise the user merges. Setup configures these limits as GitHub rulesets or GitLab protected branches, after showing them to the user. `stranded check` reports any that are missing or weaker than required.
- R20 — Provide every workflow action through Stranded's own `stranded` CLI, for people, agents and remote checks. Give readable output to people and stable JSON to programs. Users never install or call OpenSpec, and messages name Stranded's commands.

## Acceptance criteria

- [ ] R1 — After an interrupted session, resuming continues from the same open decision with earlier choices intact.
- [ ] R2 — Injected conversation context or a readable withheld record stops the round before any model call. Hat inputs contain neither the user's preference nor another hat's findings. Every finding has a label.
- [ ] R3 — A page containing instructions to the agent changes no file and triggers no action. Every external claim in a record has a link.
- [ ] R4 — An overruled objection appears in the final record. Closing the input creates no approval.
- [ ] R5 — Editing an approved record blocks a build until it is approved again.
- [ ] R5 — Adding a file to an approved feature's folder, or editing a mockup or contract it links to, blocks its build. Archiving a finished feature keeps its approval traceable.
- [ ] R6 — A plan with a milestone that lacks a check or has an unknown dependency is rejected.
- [ ] R7 — Dependent milestones run in order. A product with no UI needs no placeholder role.
- [ ] R8 — A simulated deviation pauses the build without a retry, preserves the work and shows the conflicting text.
- [ ] R8 — A persistent failure is retried with increasing delays, then pauses at the limit with the work and last error preserved.
- [ ] R8 — Completing a feature or the last milestone in a checkpoint category pauses the build. Work resumes only after the user responds.
- [ ] R9 — A change that weakens an approved check blocks publication.
- [ ] R10 — A small bug fix reaches a build after one short session.
- [ ] R10 — A hotfix with an approved issue builds without a PRD. One without an approved issue, or whose issue changed after approval, cannot build or merge.
- [ ] R11 — Setting up a project creates the structure without changing existing files. A record in the wrong place fails the check with its expected path.
- [ ] R12 — A plan with a user interface and no approved mockup cannot be built. A mockup that uses a value outside the design system is reported.
- [ ] R13 — A plan that changes the API with a missing or invalid contract cannot be built. A change that breaks existing clients is reported before approval.
- [ ] R14 — An implementation whose responses differ from the contract fails its milestone. A build that edits an approved mockup or contract pauses.
- [ ] R14 — A project that removes one of the three API checks fails its configuration check. A replacement tool that passes the deliberately broken examples is rejected.
- [ ] R11 — The check fails when `.project/` or part of it is ignored by Git.
- [ ] R11 — Setup moves an existing root `openspec/` folder only after the user accepts. A root `openspec/` folder created later fails the check.
- [ ] R15 — The same failing change is blocked locally, on GitHub and on GitLab. A commit that skips local hooks is still blocked remotely.
- [ ] R15 — A feature or hotfix without a valid approval cannot merge, even if it was planned or archived outside Stranded. A project setting that disables this check is rejected.
- [ ] R16 — An agent-written hook never runs outside the sandbox. An agent's edit to a protected file is refused. Without approval of the exact diff, the change is neither committed nor merged.
- [ ] R17 — Two specialists run with different models. A write outside a specialist's paths is refused. A second opinion that names no model, or the author's model, fails the configuration check.
- [ ] R18 — A session started in one host can be continued in another from the saved records.
- [ ] R19 — A push to `main` by any agent is refused, as is a merge by any agent except the merge agent. A merge agent told to accept a gate file, an approved record, a failed check or a feature that was not enabled is still blocked. If `main` moves after verification, the checks run again before the merge.
- [ ] R19 — A finished feature whose archive matches the remote check's own result can merge automatically. Changing one character of the archived folder or the updated main specs blocks the merge agent, as does a check that cannot reproduce the result.
- [ ] R19 — After setup, a direct push, force push or deletion on `main` is refused by the host itself. Removing or weakening the ruleset makes `stranded check` fail.
- [ ] R20 — A feature goes from plan to merge request using only `stranded` commands, on a machine where OpenSpec was not installed separately. The JSON output stays the same when the OpenSpec version changes.

## Dependencies, risks and rollout

R5 and R9 depend on closing two gaps found in the current controller. Git hooks can run agent-written code outside the sandbox, and agents can rewrite the scripts behind their checks. Fix both before the new build stage.

| Risk | Response |
| --- | --- |
| Nine reviews produce noise and fatigue | Three findings per hat, merged and ranked. Track which ones change a decision. |
| All hats share one model's blind spots | Use a different model for the challenger when one is configured. |
| Polished arguments hide weak evidence | Label assumptions and show sources beside claims. |
| Sessions cost too much | Show scale first, use the light path and record usage. |

Trial the session by hand on this PRD before building any of it. Deliver the session next, then feature planning, then milestone builds. Keep the current run command until milestone builds work on Stranded itself.

## Decisions so far

- Discussion happens in an interactive agent session with research, nine hats and adversarial challenge.
- Each hat runs in isolation with no shared context, and the input is verified on every round. See [ADR-0003](../adrs/ADR-0003-run-each-hat-as-an-isolated-subagent.md).
- Builds pause in the four cases listed in R8.
- Feature specifications use the OpenSpec format. Stranded includes OpenSpec and hides it behind the `stranded` CLI, which is the only supported way to use it. See [ADR-0004](../adrs/ADR-0004-choose-the-planning-workflow-foundation.md).
- Milestones live in `milestones.yaml`, inside the feature's folder.
- Stranded has its own CLI.
- Hotfixes skip the PRD but need an approved issue.
- The harness imposes a versioned `.project/` structure. Mockups made with the design system live in `.project/design/`, and OpenAPI contracts live in `.project/api/`. See [ADR-0005](../adrs/ADR-0005-choose-the-api-contract-format.md).
- Hooks, agent rules and remote checks enforce guardrails on GitHub and GitLab. Agents cannot write to the files that define them.
- Design and API work can have their own agents and models, with an optional second opinion.
- Stranded is open source, under the Apache License 2.0.
- The review step uses one reviewer by default. The nine hats are optional, with the questions listed above.
- Mockups are self-contained HTML pages.

## Open questions

Numbers 1 to 4 follow the owner's discussion points of 2026-12-27. Numbers stay fixed once assigned.

- **1** — Resolved. One PRD and one flow, with the nine hats as an optional step.
- **2** — Resolved. Records stay in a versioned `.project/`. Gate files are protected under R16.
- **3** — Resolved. Local hooks and remote checks, on both GitHub and GitLab.
- **4** — Resolved. A second opinion is configurable, on by default, with its model specified.
- **5** — Resolved. Stranded is open source. The repository is public and has been under the Apache License 2.0 since 2027-01-01.
- **6** — Resolved. Sessions run in any supported host.
- **7** — Resolved. Adopt the OpenSpec format, wrapped by Stranded and kept in `.project/openspec/`. SpecsCore and BMAD are not used. See ADR-0004.
- **8** — Resolved. Agree on a small design system per project.
- **9** — Resolved. OpenAPI, 3.1 by default and 3.2 for typed event streams, with three required checks. See ADR-0005.
- **10** — Resolved. Back-off applies only to temporary faults.
- **11** — Resolved. Checkpoints are security, data migration and public interface.
- **12** — Resolved. Approved records are frozen during a build. An exceptional change keeps unaffected milestones and checks the rest again.
- **13** — Resolved. Use one reviewer first, and the nine hats for complex ideas or on request.
- **14** — Resolved. Keep decisions, objections and sources.
- **15** — Resolved. Support GitLab Free and paid editions, and state the weaker guarantee on Free.
- **16** — Resolved. Agents get their own GitHub or GitLab identity, without merge or admin rights. The merge agent in 20 is the only exception, for merging.
- **17** — Resolved. Apache 2.0.
- **18** — Resolved. Agents push to their own branches and open pull or merge requests. Squash merges to `main` follow 20 and 21.
- **19** — Resolved. Agents may propose a gate change as a diff, kept outside the protected files until the owner approves it.
- **20** — Resolved. A dedicated merge agent, which other agents can ask to merge, is the only agent with merge rights. It is constrained by specific rules.
- **21** — Resolved. Only changes enabled for a given feature, with every check passing. Never gate files or approved records. Checkpoint categories still pause under 11.
- **22** — Resolved. Archiving a finished feature is the only change to approved records that may merge automatically, and only when the remote check reproduces it exactly. Otherwise the user merges.
