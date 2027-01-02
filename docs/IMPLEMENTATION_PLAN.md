# Stranded implementation plan

**Product goal.** Ship a CLI that creates the same development harness Stranded uses to build itself. Anyone can start from source without a previously installed CLI, take the resulting package to another repository and run a human-approved change there.

The [technical design](architecture/TECHNICAL_DESIGN.md) describes the contracts and failure cases. The [quickstart](../QUICKSTART.md) covers the commands available today.

## Starting point

The [initial commit](https://github.com/radixia/stranded/tree/e31bd0f09a4c9df3fa3beac7b558256a8e61a119) includes the Strands graph, human approval, parallel developers, a write sandbox, bounded developer retries and commit-specific QA. The current layout separates source code, configuration, tools, examples and tests.

The first test project is Stranded itself. The API and UI fixture is a follow-up that tests how a generated harness behaves in a different product.

## Work sequence

| Step | Deliverable | Depends on |
| --- | --- | --- |
| 0 | Self-hosted CLI and generated harness | Checked-in controller |
| 1 | Reproducible sample product driven through the CLI | 0 |
| 2 | Distinct API, UI and integration checks | 1 |
| 3 | Diagnostics before agent startup | 0 |
| 4 | Unambiguous approval and QA decisions | 1 |
| 5 | Process cancellation and cleanup | 3 |
| 6 | Reviewable record of every run | 2, 4, 5 |
| 7 | Validation with real profiles and accounts | 6 |
| 8 | Automated regressions and release guide | Start after 2, finish after 7 |
| 9 | Roadmap of approved features in one run | 0. Outside the first release |

Each step is a reviewable change. Steps 1 and 3 can proceed in parallel. Automated regression checks can start as soon as the sample product is stable.

### 0. Build Stranded with its own harness

[PRD-0002](../.project/prds/PRD-0002-create-a-development-harness-with-stranded.md) defines the product. [ADR-0002](../.project/adrs/ADR-0002-build-the-cli-from-the-repository-harness.md) explains the packaging choice. Track delivery in `ISSUE-0002`.

- [x] Bootstrap from the locked controller in `.harness/`. Build `dist/stranded.mjs` with `init`, `check` and `run`.
- [x] Build and test the CLI in each developer worktree. Repeat on the combined revision and create a local npm package in QA.
- [x] Install the package in isolation, initialize another repository and check all three generated profiles.
- [x] Exercise the generated controller through the installed CLI with simulated agents and verify the resulting local branch.

**Acceptance criteria.** A clean source checkout needs no prior Stranded installation. The package creates only the target's `.harness/`, preserves existing files and supports a feature run with approval and commit-specific QA. The [smoke test](../.harness/tests/smoke.ts) exercises both repositories. Step 7 covers live accounts.

### 1. Exercise the complete workflow on a small product

The [draft PRD](../.project/prds/PRD-0001-verify-a-feature-across-an-api-and-ui.md) defines the user outcomes. [ADR-0001](../.project/adrs/ADR-0001-keep-acceptance-checks-outside-developer-worktrees.md) keeps acceptance checks outside developer worktrees. Track the first change as `ISSUE-0001` using the [project workflow](PROJECT_WORKFLOW.md).

- [ ] Create a minimal npm project under `.harness/tests/fixtures/health/` with an API, a page and a lockfile. Copy it into a temporary Git repository for each scenario. Keep the test driver and expected results outside the developer checkouts.
- [ ] Use the requirement “Show Ready when GET /health returns the expected status and Unavailable when the service is down.” Follow the [sample product contract](architecture/TECHNICAL_DESIGN.md#6-sample-product-contract).
- [ ] Initialize the fixture with `stranded init` and invoke `stranded run` with `--repo` and `--config`. Substitute simulated executables in the test environment. Send approval or rejection through a pseudo-terminal when the prompt appears, because piped input is refused.
- [ ] Compare the specification SHA both developers saw, the candidate SHA QA reviewed and the resulting branch tip. Keep the harness smoke test separate.

**Acceptance criteria.** A credential-free run creates the correct review branch and leaves the base unchanged. Rejection stops development. An incorrect change blocks publication. Only pre-existing worktrees remain after cleanup.

### 2. Connect product-specific checks

- [ ] Start with the [npm example](../.harness/examples/npm-workspaces.yaml). Implement the product scripts for API contract tests, UI builds and rendering checks. Add a browser test against the integrated candidate on a temporary port.
- [ ] Inject three faults independently. Return an incorrect JSON body with HTTP 200, break the UI build, then have the UI call the wrong route. The last case must pass isolated checks and fail integration.
- [ ] Check that a developer retry tests the new commit and that the server and browser close even on failure.

**Acceptance criteria.** Each fault fails its intended gate. A failed deterministic integration check prevents a reviewer call. QA never starts after developer retries are exhausted.

### 3. Check profile prerequisites

- [ ] Keep `--check` available without credentials. Design a proposed `--doctor` option in the [CLI entry point](../.harness/pipeline.ts) to check the repository, branch, Git identity, signing configuration, sandbox and commands required by the selected roles.
- [ ] Make the launcher and controller resolve the same Herdr session even with an external configuration file. Distinguish missing credentials, unverified access and verified authentication.
- [ ] Test conflicting overrides and actionable error messages. Keep keys and sensitive authentication paths out of logs.

**Acceptance criteria.** Detectable local errors stop the run before worktree creation or model calls. A fully native profile works without Herdr. Document `--doctor` as an available command only after implementation.

### 4. Protect decisions and publication

- [ ] Normalize the proposal once before displaying it and save exactly what the user approved. Test control characters, trailing newlines, protected paths and attempts to edit the specification.
- [ ] Distinguish explicit QA rejection from transport and formatting errors. A rejection ends the run. Retry only recoverable errors against the same SHA. Until then, set QA `maxRetries: 0` for external projects.
- [x] Serialize promotion attempts targeting the same repository. Recheck the branch, starting SHA and working tree immediately before the fast-forward. If the base moved, merge the verified commit onto it and verify the result before landing. Report the verified branch if advancing the base fails.

**Acceptance criteria.** A simulated rejection followed by approval cannot produce a branch. Two concurrent runs starting from the same base land in turn, and the second lands only a commit that was checked and reviewed on the new base. Conflicts leave the user's checkout intact.

### 5. Handle interruptions and temporary resources

- [ ] Propagate SIGINT, SIGTERM and timeouts to child processes, native requests and Herdr jobs created by the run. Wait for them to exit before removing checkouts.
- [ ] Remove copied credentials and temporary responses even on failure. Avoid writing secrets into launch scripts. Preserve user files and unrelated panes.
- [ ] Test write restrictions, Git metadata protection and symlinks on macOS and Linux. Preserve exact file contents independently of command output trimming.

**Acceptance criteria.** A timed-out process with descendants, a closed session and an interrupted parallel run leave no active owned processes or copied credentials. Report remaining resources without exposing secrets.

### 6. Record results and diagnostics

- [ ] Write one report per run in the already ignored `.harness/.runs/` directory. Link each stage to its commits and gate outcomes using the [proposed report format](architecture/TECHNICAL_DESIGN.md#7-proposed-run-report).
- [ ] Distinguish rejection, technical failure, cancellation, successful branch creation and blocked promotion. Print the report path and review command.

**Acceptance criteria.** Every scenario has a readable outcome. A dummy credential embedded in an error never appears in terminal output or files. Reports cannot authorize a Git update.

### 7. Validate live runners

- [ ] Simulate provider responses in the native agent loop first. Cover tool calls, timeouts and turn limits.
- [ ] Test one real CLI at a time with the other roles simulated. Verify Claude account selection, Codex final output and Antigravity responses.
- [ ] Test the architect in Herdr, including early pane closure. Verify the transition from plan mode to the response file and approval in the controller terminal.
- [ ] Run `hybrid_default`, `pure_strands` and `fast` on fresh copies of the product with `--merge` off. Agree on a budget before paid calls. Repeat one run with Git signing enabled and test the optional custom executable separately.

**Acceptance criteria.** Each validated profile has a dated report, a record of the effective role assignments and a reviewable branch. List untested combinations explicitly.

### 8. Automate regressions and prepare the release

- [x] Add a [CI workflow](../.github/workflows/ci.yml) without model credentials. Run locked installation, sandbox startup, typechecking, the test suite and the two-repository smoke test on Linux with Node.js 22.21.0 and macOS with Node.js 26.x.
- [x] Package the CLI and checksum on `main` after both verification jobs pass. Keep publication separate.
- [ ] Add the browser fixture from steps 1 and 2 to CI once it is available.
- [ ] Verify macOS and Linux with the sandbox enabled. Explicitly report platforms that cannot run the tests.
- [ ] Update the README, quickstart and environment example with reproducible commands, tested versions, recovery after interruption and branch review. Validate pnpm separately.

**Acceptance criteria.** A fresh checkout reproduces the simulated workflow without API keys. Paid tests stay separate from CI. The release identifies the combinations actually tested.

### 9. Build a roadmap of features

[PRD-0004](../.project/prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) is approved, and [ADR-0006](../.project/adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) and [ADR-0007](../.project/adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md) are accepted. Track delivery in `ISSUE-0003`. The [technical design](architecture/TECHNICAL_DESIGN.md#9-roadmap-runs) describes what exists.

- [x] Add `stranded roadmap` with `run`, `resume`, `status` and `demo`. Cover approvals, parallel builds, batch landing, routes and the spending limit with simulated agents.
- [x] Add the AgentCore runner, its worker image and deployment guide. Test the runner with workers on the same machine and a simulated service.
- [x] Get the owner's decision on PRD-0004, its open questions and both ADRs.
- [x] Run the tests on macOS.
- [x] Get the owner's decision on [ADR-0008](../.project/adrs/ADR-0008-check-several-landing-candidates-at-once.md), checking several landing candidates at once. Accepted on 2026-12-31, off by default.
- [x] Limit agents by role and open features, and refuse to build without an approved PRD and its ADRs.
- [x] Define roles as files, with optional roles that advise and review. The owner approved this part of PRD-0005 on 2026-12-30.
- [ ] Limit which tools each role has, and what roles other than the test authors and developers can read.
- [x] Share installed packages between checkouts, as [ADR-0009](../.project/adrs/ADR-0009-share-installed-packages-between-checkouts.md) decides, and let features wait when the disk has no room.
- [ ] Replay the real project whose checkouts filled the disk before.
- [x] Get the owner's decision on [PRD-0005](../.project/prds/PRD-0005-plan-with-guardrails-and-test-with-separate-agents.md).
- [x] Build `stranded plan`: from a brief, a PRD, ADRs or a list of features to an approved roadmap file, with guardrails. Tested with scripted agents only.
- [ ] Plan one practice product with real models and check a sample of the ADRs that the guardrails accepted.
- [x] Write tests with separate agents. Developers cannot read the acceptance tests, and a test that passes without the feature goes back. Tested with scripted agents only.
- [x] Test features with an interface in a browser and compare them with their mockups, first with Next.js. Tested with scripted agents only.
- [x] Evaluate products made of agents with thresholds, critical scenarios and a relay that keeps the model keys. Tested with a stand-in for the models only.
- [ ] Evaluate one practice product with real models: 10 planted regressions and 20 unchanged versions, as PRD-0005 asks.
- [ ] Finish one roadmap with local workers and again with AgentCore workers, changing only the settings file.
- [ ] Deploy the worker to a separate AWS account with a budget alarm. Run one step, then ten.
- [ ] Agree on a budget, then run a small roadmap with paid models on a practice repository. Record time, cost and results.

**Acceptance criteria.** The criteria are in PRD-0004. Simulated agents show that the mechanism works. They say nothing about quality, speed or cost.

## Release policy

Start with trusted repositories and local review branches. Test fast-forward promotion in a temporary copy only after the product's failure cases pass. Automatic pushes, a hosted dashboard and automatic resumption of interrupted runs remain outside the first release. `stranded run` does not resume. `stranded roadmap resume` continues a roadmap run when a person asks for it. Roadmap runs are outside the first release, as the owner decided on 2027-01-02. They are in the source and can be tried, but the release does not wait for the open tasks in step 9.
