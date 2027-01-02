# Stranded architecture and operational contracts

Stranded builds a CLI from its own development harness. The CLI installs that harness into other Git repositories. The person running the workflow approves the specification. The controller prepares checkouts, runs checks and manages Git. Agents propose the specification, change the product or review the result according to their role.

For a shorter introduction and the reasons behind the design, read the [overview](OVERVIEW.md). This document describes the current implementation. Sections marked **Proposed** describe work in the [implementation plan](../IMPLEMENTATION_PLAN.md). See the [quickstart](../../QUICKSTART.md) for installation and usage.

## 1. Scope and layout

The **controller repository** contains the private `.harness/` package, its dependencies and tools. The **target project** is the Git root selected with `--repo`. The default target is the parent of the running controller’s `.harness/` directory. The controller can work on an external repository without copying the package into it.

| Component | Responsibility |
| --- | --- |
| [Root scripts](../../package.json) | Build, test and package the CLI, maintain project records and start the checked-in controller. |
| [Public CLI](../../src/cli.mjs) | Create the harness and delegate checks and runs to the installed controller. |
| [Builder](../../scripts/build.mjs) | Embed the runtime, profiles and generated project defaults in a Node executable. |
| [Controller entry point](../../.harness/pipeline.ts) | Load the environment, handle help and initial checks, start the graph and report the outcome. |
| [Configuration](../../.harness/src/config.ts) | Validate YAML, select a profile and resolve role overrides. |
| [Graph](../../.harness/src/pipeline.ts) | Schedule the six nodes of `stranded run`, collect commit IDs, enforce checks and decide whether to create a branch. |
| [Judge](../../.harness/src/judge.ts) and [rules](../../.harness/src/rules.ts) | Compare a candidate with the approved commit, run the evidence checks and decide pass, person or block. |
| [Roadmap runs](../../.harness/src/roadmap/) | Validate a roadmap, coordinate its features, land them in batches and resume. See [section 9](#9-roadmap-runs). |
| [Git](../../.harness/src/git.ts) | Check the base, create and remove worktrees, record revisions, hold locks and apply the optional fast-forward. |
| [Runner](../../.harness/src/runner.ts) | Route each role, build CLI arguments and manage Herdr sessions and temporary credentials. |
| [Native agents](../../.harness/src/strands-coder.ts) | Select Anthropic, OpenAI or Bedrock and expose the tools allowed for the role. |
| [AgentCore runner](../../.harness/src/agentcore/) | Send a step to a worker in AWS and apply the patch it returns. See [section 10](#10-steps-on-agentcore). |
| [Processes](../../.harness/src/process.ts) | Run asynchronous commands, bound output and apply the sandbox to designated operations. |
| [Hook](../../.harness/hooks/fence-worktree.mjs) and [file tool](../../.harness/tools/fs.mjs) | Check paths before file operations. The [fs.sh wrapper](../../.harness/tools/fs.sh) starts the file tool. |

The controller's [manifest](../../.harness/package.json) declares its dependencies and its [lockfile](../../.harness/package-lock.json) pins them. The `setup` commands install product dependencies in the backend, UI and QA worktrees, and in each worktree that rechecks a run after the base moved. Setup must be repeatable in fresh checkouts.

## 2. Workflow and Git revisions

```mermaid
flowchart TD
    B["B · Clean HEAD on the configured branch"] --> A["architect · Markdown proposal"]
    A --> H{"approval · Human decision"}
    H -->|Reject| X["Stop and clean up"]
    H -->|Approve| S["S · Recorded specification"]
    S --> D["backend · Implement and test"]
    S --> U["ui · Implement and test"]
    D -->|Revision D| Q["qa · Integrate and verify"]
    U -->|Revision U| Q
    Q -->|Valid verdict for C| P["publish · Local branch at C"]
    Q -->|Verification failed| X
    P -->|--merge and unchanged base| M["Fast-forward the base branch to the verified commit"]
    P -->|--merge and moved base| R["Merge C onto the new base and verify that commit"]
    R -->|Valid verdict| M
    R -->|Conflict or verification failed| K["Stop. Keep the verified branch"]
```

The letters represent commit IDs. The graph permits two concurrent nodes and at most six node executions. Developer retries happen within each development node.

1. **Base B.** The directory must be the repository root, the current branch must match `mainBranch` and HEAD must exist. Local changes or untracked files that Git does not ignore stop the run.
2. **Proposal and decision.** The architect works on a copy of B. The controller rejects an empty response, a NUL character or a proposal larger than 100,000 bytes. Only `y`, case-insensitive, authorizes development. The controller records the text in the target project's `docs/architecture/current-spec.md` and reads the Git version back. S can equal B if the file was already identical.
3. **Revisions D and U.** Both roles start from S in separate worktrees. After each attempt, the controller records changes, checks that the specification and [gate files](#merge-judge) are unchanged and runs the role's tests. A failed test returns a diagnostic excerpt to the role if retries remain. After success, the checkout must be clean and point to the tested revision.
4. **Candidate C.** QA waits for both revisions. If both equal S, the graph stops. A fresh checkout of S merges D and then U locally. The controller records C, runs setup and integration checks, then verifies that HEAD and the working tree remain unchanged. The [merge judge](#merge-judge) compares C with S. A block stops the run. The reviewer receives C's full commit ID.
5. **Local publication.** The controller creates `stranded/<id>` at C. With `--merge` and a pass from the judge, runs on the same repository take turns to land. The controller rechecks the branch and clean base, verifies that the base is an ancestor of C and fast-forwards to the same commit. If the base has moved since B, the controller first merges C onto the new base in a fresh worktree and repeats setup, integration checks, the judge's rules and review on that exact commit. It then moves `stranded/<id>` to the new commit and fast-forwards. It repeats this at most five times if the base keeps moving. Every run writes `current-spec.md`, so the merge keeps the landing run's approved text for that file. Any other conflict or a failed check stops the landing and leaves the base untouched. The error names the conflicting files and the verified branch, which remains available. The controller never pushes.

Worktrees use detached HEADs under `~/.codex/worktrees/stranded-<id>/<role>/<repository>`. The controller attempts to remove only worktrees it created during the run. An abrupt interruption can leave resources to inspect with `git worktree list`.

### Merge judge

The judge decides from the difference between S and C and from running the gates. It makes no model call and never approves a specification. `stranded judge --base S --candidate C` runs it alone on two commits and exits with 0 for pass, 1 for block and 2 for person.

| Check | Outcome |
| --- | --- |
| A gate file, an approved record or a package script that a gate reaches has changed | Block |
| The approved gates fail against the candidate, with any changed gate files restored | Block |
| An approved test was edited or removed, and its approved version fails | Person |
| Undoing one source file leaves every gate passing, so no gate notices that file | Person |
| A small fault planted in an added line leaves every gate passing | Person |
| Dependencies, other manifest fields, special files or suspicious lines have changed | Person |
| None of the above | Pass |

A block during development returns to the developer as a failed check. A person decision still creates the review branch, lists the lines to read and ignores `--merge`. The judge finds scripts by following names from the approved commands, and every check runs in the write sandbox.

Known limits of this version:

- Tests decide what is checked. A function that returns only the tested answers, with no untested branch, still passes. The [scenarios](../../.harness/tests/judge/scenarios.ts) marked `open` record such tricks.
- Faults come from text patterns in JavaScript and TypeScript, at most 20 per change. A fault that does not compile counts as noticed. Suspicious lines are also found by pattern, so an added, disguised early exit can still pass.
- Modules imported by a gate script are not followed. Name them in the gate command or script to protect them.
- Harmless refactors go to a person, since no test can tell them apart from unnoticed changes.
- Workers can still read the whole disk, so the judge has no secret tests yet.
- `.harness/` is protected except for Markdown. A run on Stranded itself can no longer change the controller. Make those changes by hand and review the diff.

Roadmap runs do not use the full judge yet. They refuse changes to protected files, which include the files that setup and checks execute and the settings of test runners and compilers. Remove `checks#files` from `roadmap.protect` to leave those to developers. Files that a check only names, such as the entry point of a build, stay free to change. New compiler settings are allowed for new packages. New test runner settings are not.

## 3. Configuration and execution modes

The bundled [harness.yaml](../../.harness/harness.yaml) is for developing Stranded. The [npm workspaces example](../../.harness/examples/npm-workspaces.yaml) expects a project that provides the listed scripts. YAML validation does not check whether those scripts exist in the target.

| Field | Meaning |
| --- | --- |
| `mainBranch`, `session`, `activeProfile` | Starting branch, Herdr session and default profile. |
| `profiles.<name>` | Four required roles named `architect`, `backend`, `ui` and `verifier`. |
| `runner`, `cli`, `model`, `provider` | Execution mode, executable or SDK, model and native provider. The controller rejects known incompatible combinations. |
| `accounts`, `account` | Claude directory map and the key selected by the role. An environment variable such as `CLAUDE_WORK_DIR` takes precedence over the map. |
| `setup` | Commands that run before development in each checkout and before integration checks. The list may be empty. |
| `gates.<role>.commands` | Nonempty list of argument arrays. The controller runs each program in sequence in the role's checkout. |
| `maxRetries` | Between 0 and 10 additional attempts. A value of 2 allows up to three development attempts. QA retries apply to the verdict, not the integration commands. |
| `ollama` | Optional. `url` is the address of the Ollama server, without `/v1`. |
| `agentcore` | Optional. `runtimeArn`, `region`, and optionally `qualifier` or a local `endpoint`. Required by the `agentcore` runner. |
| `roadmap` | Optional limits, routes, checks and protected files for roadmap runs. The [quickstart](../../QUICKSTART.md#settings) lists every field. |

The `--profile` flag overrides the active profile. A role-specific setting such as `--ui-runner` overrides `--runner`. Changing a CLI can also select a runner if none was explicitly chosen. The role prefixes are `arch`, `backend`, `ui` and `qa`. `qa` is the `verifier` role, which this document calls QA.

| Mode | Input and output | Live checks still needed |
| --- | --- | --- |
| Headless | Claude and Antigravity receive the prompt with `-p`. Codex uses `exec`. The controller captures stdout. Claude answers in JSON, which adds tokens and cost. Codex runs with `--json`, and its events add tokens but no cost. | Login from a temporary home and separation of final answers from diagnostic messages. |
| Herdr | Needs [Herdr TUI](https://herdr.dev/tui/), which provides the `herdr` command. The [launcher](../../.harness/start-herdr.sh) opens the session. The controller creates a workspace, uses the returned pane and waits for CLI exit. The architect and QA save their response to the designated temporary file. | Leaving plan mode, early closure and custom session selection. |
| Strands | The agent calls `workspace_file` and can use an explicitly configured executable. The controller expects an `endTurn` stop reason. | Provider calls, tool use, timeouts and turn limits. |
| Pi | [Pi](https://pi.dev/) is a minimal coding agent for the terminal. `cli: pi` with `headless` or `herdr`, and provider `anthropic`, `openai` or `ollama`. The controller reads the JSON events, which carry tokens and cost. Pi loads no extensions or settings from the checkout. In a review it has no edit tools, and the sandbox is read-only. | Checked with Pi 1.12.0 against a stand-in server, without a model. `maxCost` is refused, because Pi has no option that stops at an amount. |
| Ollama | `provider: ollama` with `runner: strands` or `cli: pi`. The address is `ollama.url` in the settings, by default `http://127.0.0.1:11434`. It costs nothing in the budget. | Checked against a stand-in server only. Give the model a context window that holds a whole step: Ollama cuts longer prompts. |
| AgentCore | The controller submits the step to a worker in AWS and polls for the answer and a patch. It needs provider `bedrock`. | Everything on real AWS: deployment, permissions, start time, quotas and cost. |

Ordinary processes have a default timeout of 15 minutes and an 8 MiB buffer (256 MiB for Pi, which writes all its events to stdout). The native loop has a 60-turn limit and is cancelled after 15 minutes of work. Time spent waiting for a busy provider or for a turn to use a tool does not count, up to another 15 minutes. An AgentCore step ends after 20 minutes, including upload and start. Herdr waits up to one hour for interactive completion.

## 4. Decisions and failure cases

QA approval currently requires one canonical JSON string. This example uses an illustrative commit ID.

```json
{"verdict":"pass","commit":"0123456789abcdef0123456789abcdef01234567"}
```

Some models put an explanation before that object. In a roadmap run, a second call then reads the explanation and has to answer with the bare object. If it names a failure, a doubt or something not verified, the review is a refusal.

The controller trims surrounding whitespace and compares the text to the expected string for C. Reordered keys, extra internal whitespace, comments, duplicate fields or a different commit ID invalidate the attempt.

| Event | Current behavior | Planned change |
| --- | --- | --- |
| The specification contains control characters | The terminal filters some characters for display. The controller records the original proposal. | Normalize once before display and storage. |
| A development check fails | The role can try again within its retry budget. | Record the command, duration and outcome. |
| A merge conflicts or an integration check fails | Publication stops. | Retain a diagnostic summary after cleanup. |
| QA explicitly rejects the change or returns a malformed response | The bundled and generated configurations disable QA retries. A custom positive retry count can retry either response. | Make explicit rejection final. Retry only recoverable errors against the same C. |
| The base changes before fast-forward | The controller merges the verified commit onto the new base, then verifies and lands that new commit. A conflict or failed check stops the landing and reports the verified branch. | None. |
| The process stops abruptly | Normal cleanup may not finish. | Propagate cancellation and report remaining resources. |

## 5. Isolation and sensitive data

- The controller runs Git with the local identity and with hooks disabled, because a hook can live in a checkout that an agent writes to. The sandbox limits worker writes to a temporary directory and, where allowed, the assigned checkout. On Linux, commands have no capabilities, also when the controller runs as root. The architect and reviewer have read-only checkout access. Setup and test commands need write access to the checkout.
- macOS uses `sandbox-exec` and Linux uses `bwrap`. Runs must stop when the required mechanism is unavailable. The sandbox permits network access and reads of files the user can access. Use only trusted projects, configurations and executables. macOS refuses a second sandbox inside the first, so Codex runs there without its own. The write fence still applies, but commands that Codex runs can then reach the network.
- On Linux, each sandbox has its own `/tmp` and cannot reach the usual sockets of container engines, key agents, the message bus and the user's runtime folder, so setup and checks cannot use Docker. This is not complete: other Unix sockets, sockets without a file, and services on local ports stay reachable, and one that runs commands for its callers gets around the write limits. macOS has none of this protection.
- The Claude hook checks paths before file operations. The native file tool rejects absolute paths, parent traversal, symlinks and environment files. It reads ordinary files up to 256 KiB. The shared process helper currently trims surrounding whitespace from file contents.
- Each CLI receives a temporary home. The controller can copy selected authentication files and pass provider keys. Temporary Herdr launch scripts can contain environment values until they start. Keep temporary directories private and keep `.env` out of Git.
- Processes receive a short list of variables. It includes the standard proxy, npm proxy and certificate settings. The controller removes proxy passwords and other logins from error output before it shows, stores or sends it to an agent.
- The controller runs Git outside the sandbox. It turns off hooks, file monitors and recorded conflict resolutions. It refuses a Git repository inside a checkout, and a Git filter or merge driver that runs a file from the checkout.
- Locks are files under `stranded/` in the repository's common Git directory. SQLite takes the lock from the operating system, which releases it when the process ends. Nothing else is stored in these files. Never delete them while a run is active.

## 6. Sample product contract

**Proposed for steps 1 and 2.** The temporary project must expose the scripts in the npm example. Integration checks must use the build of commit C and start the server on an available port. Tests should call the real server and observe visible text in the browser.

| Scenario | GET /health response | Visible state | Check |
| --- | --- | --- | --- |
| Service available | HTTP 200 with JSON body `{"status":"ready"}` | Ready | API contract and page connected to the server |
| Service unavailable | HTTP 503 or refused connection | Unavailable | The page handles the error and clears any previous success state |
| Inconsistent response | HTTP 200 with a missing or unexpected `status` | Unavailable | The contract test fails despite HTTP 200 |
| Wrong UI route | The browser calls a route other than `/health` | The success scenario fails | QA blocks publication even when isolated tests pass |

The successful test must compare the verified branch tip with the SHA observed by QA. Negative tests must record the stopping point, verify that the base is unchanged, and close the server and browser.

## 7. Proposed run report

**Proposed for step 6.** The controller will write `.harness/.runs/<id>/report.json` in the Stranded repository. Git already ignores that directory. The current implementation prints the result in the terminal.

| Group | Fields to record |
| --- | --- |
| Identity | Format version, run ID, start and end times, profile, effective roles and models |
| Revisions | Commit IDs for the base, specification, both developers, candidate and approved revision |
| Checks | Role, check name, attempt, duration, exit code and a bounded, sanitized diagnostic |
| Outcome | Human decision, QA verdict, resulting branch, fast-forward request and result, cleanup status |

Exclude credentials, the full environment, transcripts and raw prompts. Record missing results after early termination separately from successful checks. The controller must base any decision to advance a branch on the current Git state.

## 8. Self-hosting and distribution

The source checkout contains everything required to bootstrap a build after installing the locked controller dependencies. Run `npm run harness` with a requirement to develop Stranded from a committed base. A previously built executable is optional. The active controller stays on the base revision while the worktrees build candidate versions.

1. **Build.** The [builder](../../scripts/build.mjs) embeds an explicit list of runtime files, the lockfile, a reduced controller manifest, the environment example and [starter templates](../../.harness/templates/). Shared role profiles come from the checked-in YAML. Project commands and account directories come from the starter configuration. Keep secrets out of tracked profiles and templates.
2. **Verify.** Each developer runs typechecking, the CLI build and tests, and controller unit tests. QA repeats them on the merged revision, tests the records helper and runs `npm pack`. The output stays in ignored `dist/`. The Git branch identifies the reviewed source. Rebuild that revision to obtain a distributable package.
3. **Initialize.** The executable contains its payload and needs only Node for `init`. It resolves an existing directory, rejects any pre-existing `.harness` entry including a symlink, and creates files exclusively. A dry run lists the paths without writing. An interrupted write may leave a partial directory. Inspect it and move it aside before retrying.
4. **Run.** The project owner installs the controller dependencies and reviews the generated gates. `stranded check` and `stranded run` start the project's own TypeScript controller. Its default checks target an npm project. Stranded's build scripts, planning records, private environment and run history stay in the source checkout.
5. **Test both sides.** The [smoke test](../../.harness/tests/smoke.ts) runs outside the graph's gates. It exercises a change to the CLI and its payload, packs the verified revision and installs it into a separate prefix. It then initializes another Git project and tests the generated controller with simulated agents. Keeping this test outside the gates avoids recursively launching the workflow.

Installing a newer CLI leaves existing harnesses unchanged. Compare a freshly generated directory against the committed copy before adopting an update. [ADR-0002](../../.project/adrs/ADR-0002-build-the-cli-from-the-repository-harness.md) records the trade-offs.

## 9. Roadmap runs

`stranded roadmap` builds many features in one run. It does not use the graph in section 2. The [quickstart](../../QUICKSTART.md#build-a-roadmap) covers its use, and [ADR-0006](../../.project/adrs/ADR-0006-coordinate-roadmap-runs-with-an-event-journal-and-a-landing-queue.md) records the choices.

| Module | Responsibility |
| --- | --- |
| [model.ts](../../.harness/src/roadmap/model.ts) | Validate the roadmap file and name the specification files. |
| [journal.ts](../../.harness/src/roadmap/journal.ts) | Append events, read them back and refuse a second controller. |
| [state.ts](../../.harness/src/roadmap/state.ts) | Compute the state of a run from its events, choose a route and build the report. |
| [engine.ts](../../.harness/src/roadmap/engine.ts) | Run steps and checks, land features and resume. |
| [checkout.ts](../../.harness/src/roadmap/checkout.ts) | Manage worktrees, merges, conflicts and protected files. |
| [packages.ts](../../.harness/src/roadmap/packages.ts) and [layers.sh](../../.harness/tools/layers.sh) | Install once for each set of dependencies and give every checkout a private view. |
| [cli.ts](../../.harness/src/roadmap/cli.ts) and [simulate.ts](../../.harness/src/roadmap/simulate.ts) | Commands, approval in the terminal and the simulated agents of the demo. |

### Journal and state

Each run has one file, `.harness/.runs/<run>/journal.jsonl`, with one JSON event per line and a sequence number. The controller writes each event to disk before it acts on it. State is always computed from the events. A last line that was cut off is dropped. A damaged or missing line stops the run.

A feature is `waiting`, `proposed`, `approved`, `queued`, `landed`, `failed` or `rejected`. The report shows a feature as `blocked` when something it depends on failed or was rejected.

```mermaid
stateDiagram-v2
    [*] --> waiting
    waiting --> proposed: spec.proposed
    proposed --> approved: spec.decided, yes
    proposed --> rejected: spec.decided, no
    approved --> approved: work.failed, try again
    approved --> queued: feature.queued
    queued --> landed: landing.landed
    queued --> approved: landing.returned
    approved --> failed: feature.failed
    queued --> failed: feature.failed
    failed --> approved: feature.retried
    rejected --> proposed: feature.retried
    landed --> [*]
```

A feature can also fail before approval. A retry then goes back to `waiting`, or to `proposed` if its specification was already written. A retry happens only when you pass `--retry` to `stranded roadmap resume`.

These are the main events. [state.ts](../../.harness/src/roadmap/state.ts) defines them all. The journal is an internal format, and nothing publishes its events to other systems.

| Group | Events | What they tell you |
| --- | --- | --- |
| Run | `run.started`, `run.resumed`, `run.finished` | Which commit and records a run used, and how it ended |
| Approval | `spec.proposed`, `spec.asked`, `spec.decided` | Which exact text was approved, and how long the run waited for a person |
| Agent work | `step.started`, `step.finished`, `work.recorded`, `work.failed` | What each call cost, and which commit it produced |
| Tests | `tests.written`, `tests.sealed`, `evaluation.decided` | Which tests other agents wrote, and whether an evaluated product is good enough |
| Landing | `feature.queued`, `landing.checked`, `landing.prepared`, `landing.landed`, `landing.returned`, `landing.split` | Why a commit landed or did not |
| Failure and retry | `feature.failed`, `feature.retried` | Why a feature stopped, and when you asked to try it again |

On resume, the controller removes its leftover worktrees and compares the journal with Git. If the branch holds a landing that was prepared but not recorded, it adds the missing event. If someone else moved the branch, it stops. Settings are read again.

### Building a feature

1. The specification is read from the starting commit or written by the architect. A person approves its exact text, which the journal stores with its SHA-256.
2. When everything it depends on has landed, the feature gets a detached worktree on the newest tip. The controller commits the approved specification and runs setup.
3. The developer step edits the files. The controller commits the result and keeps it at `refs/stranded/<run>/<feature>`.
4. The controller refuses the commit if it changes a protected file or the specification, or implements nothing. Otherwise it runs setup, the `developer` checks and a review of that exact commit.
5. A failure goes back to the developer with the error. A pass puts the feature in the landing queue.
6. Every new attempt first merges the newest tip. If the tip moved during an attempt that fails its checks, the same result is checked once more on the new tip, and only a failure there counts. If the merge conflicts in a file that another feature is resolving, the feature waits for that one.

### Installed packages

[ADR-0009](../../.project/adrs/ADR-0009-share-installed-packages-between-checkouts.md) records the choice. The key of a base is a hash of the Git objects of every manifest, lockfile, patch and package manager setting in the commit, of `setup`, and of the Node version and platform. Setup runs in a checkout that no worker has touched, and its `node_modules` folders move to `packages/` beside the checkouts. When setup could depend on something outside the key, every checkout runs it. A checkout in an open merge does too, because its manifests are not those of a commit.

On Linux, `fenced` starts `layers.sh` in an outer namespace that may mount. It puts an overlay on each `node_modules` and then starts the usual sandbox in a namespace of its own, without any capability, so a command can neither remove the overlay nor write to the base. The mounts end with the command and the changes stay in `.layers` beside the checkout. The kernel does not support two mounts that write to one layer, so a lock gives the lasting layer to one command. A second command in the same checkout reads it and writes to a layer that is thrown away. Each setup starts from an empty layer, so what a worker changed in the packages does not reach the checks.

Up to three unused bases stay for the next features, and the oldest go first. A resumed run makes its bases again. Before a feature opens a checkout, `Checkouts` asks for room for every open checkout at the size of the largest one so far, the landing lanes, and what running setups write for a time. The first feature after a resume starts alone and shows that size.

### Landing

Only one loop moves the integration branch.

1. It compares every queued feature with the tip, using `git merge-tree`. This needs Git 2.38 or later. A feature that conflicts goes back to its developer, but only one at a time for each contested file. It lands next once it is resolved.
2. It merges up to `batch` of the others on the tip in a fresh checkout. It runs setup, the `landing` checks and a review on that exact commit, even for a single feature. A developer's own checkout can hold files that Git ignores, so it is never used for landing.
3. After a pass, it records the intended move, updates the branch only if its tip has not changed, and records the landing.
4. If the checks fail, it runs them again on the same commit, and at the same time for each feature alone. A second run that passes counts, and the failure is recorded as `check.flaky`. After a second failure, features that failed alone are also run again on the same commit. They go back only if that fails too. The others do not wait for this and are tried together again. If they fail only together, it searches for the longest start of the queue that passes and lands that. The next feature stays queued and then fails alone on the new tip. If the review rejects a batch, it is split in half.
5. A failure other than a conflict counts against the route that built the feature. A failing setup counts against nobody if it also fails on the tip. The run then pauses.

With `lanes` above 1, up to that many candidates are checked at once. Each is built on the one before, so it already contains everything that would have landed. These rules keep it safe:

- Only the first candidate can land, by the same compare-and-swap, after its own checks and review. The next one is then first.
- A paid review starts only when the checks of that candidate and of all before it have passed.
- If the first candidate fails, the others are discarded, whatever their result. Their features never left the queue, and new candidates are built on what has landed.
- Only a conflict with the tip sends a feature back. A conflict with a candidate that may never land just makes the feature wait.
- Candidates live in memory. After a crash they are gone, and the journal and the branch agree as with one lane.

[ADR-0008](../../.project/adrs/ADR-0008-check-several-landing-candidates-at-once.md) records this decision and has measurements.

With `--merge`, a complete run then moves `mainBranch` under the same lock as `stranded run`. If that branch moved, the controller merges it into the roadmap branch and verifies the result first. After a failure, the outcome is `incomplete` and `resume` tries again.

### Limits on agents and features

Each role takes its places from one shared limit, or from its own if `agents` or the role's file gives it a number. [Role files](../../.harness/src/roles.ts) are validated when a run starts, and the journal records the hash of each. Advisers run side by side before the architect. Reviewers run side by side on the same commit, and one refusal is enough to send it back. A review of something about to land goes before the review of a single feature. `openFeatures` is a separate limit. A feature takes its place when its build starts and keeps it until it lands or fails, so this also bounds the landing queue. After a restart, features that were open take their places first, even above a lowered limit: a new one could otherwise wait for a conflict that only an old one can resolve.

### Tests by other agents

Roles with the step `test` write the tests of a feature. Those without `sealed` start from the developer's commit, each in its own worktree, and the controller merges their commits into the feature. The event `tests.written` names the commit that has them, so a resumed run does not ask again. Before the merge, the controller runs each new file on the commit without the feature and sends back those that pass.

Tests of a `sealed` role must not reach the developers. Git objects are shared by all worktrees, so these tests never enter the project's repository during the build. [sealed.ts](../../.harness/src/roadmap/sealed.ts) gives their author, and each check that uses them, a repository of its own with a single commit. The files are kept by content hash in the folder of the run, and `tests.sealed` records paths and hashes. A file that no longer has its hash stops the check. The sandbox hides these repositories, the folder of the run and the temporary folder of the machine from every agent and check. From the author it also hides the project's Git data and the worktrees of the developers.

`test` in the engine runs the hidden tests of every feature that a commit contains, after its other checks, so they also guard landings. The failure that goes to the developer has no line that contains a line of a hidden test. The author gets the full text. The last commit of a complete roadmap adds the files, through the same checks and compare-and-swap as a landing.

### Pages in a browser

[browser.mjs](../../.harness/tools/browser.mjs) runs as one sandboxed command. It builds the product, starts it on a free port, runs the browser tests with the project's own Playwright, and compares pages with their mockups in the same browser. `testApart` in the engine calls it once for each commit, with the hidden browser tests of the features in that commit and the mockups whose features are all there. [mockups.ts](../../.harness/src/roadmap/mockups.ts) reads the mockups from the starting commit of the run, and `protect` covers their folder and the tokens.

The comparison takes elements by role and name from the accessibility tree, and colours from the computed styles. It reports to the developer in full, because mockups are no secret. A failed browser test is reported like any hidden test.

Pictures go to `.harness/.runs/<run>/screens/<commit>`. The controller copies only regular PNG files there, because the product ran in the folder they come from. `screens.reviewed` records the hash of each pair that a reviewer accepted, so an unchanged page costs no second call. It also records what a reviewer left to the owner, which stops the merge into `main`. Pictures reach `strands` and `agentcore` as image blocks, Codex through `--image`, and other command line agents as files in the step's scratch folder.

### Products made of agents

`measure` in the engine runs scenarios in rounds until `conclude` in [evaluate.ts](../../.harness/src/roadmap/evaluate.ts) knows the answer. It never decides within a round, because quick runs would then count more often than slow ones. Each run works in a checkout from [sealed.ts](../../.harness/src/roadmap/sealed.ts), read-only.

The rule in [evaluations.ts](../../.harness/src/roadmap/evaluations.ts) is a mixture likelihood ratio against the threshold. By Ville's inequality its error holds however often it is checked and whenever it stops, provided that scenarios are drawn independently. The version tried k-th since the last landing gets the share 1/(k(k+1)) of the allowed error, and these shares add up to one. The comparison with the version in place uses observed rates of the scenarios both had, after at least half of `runs`, and has no such guarantee.

A version is the hash of the Git tree, the evaluation with its hidden scenarios, and the names of the allowed models. `step.finished` carries the result of a run together with its cost, so a crash cannot keep one and lose the other. `evaluation.decided` is final for that version. Runs use the role `evaluation`, which is no agent: they count as cost, and not as agents at work. The journal format is 3 since then.

[relay.ts](../../.harness/src/roadmap/relay.ts) listens on 127.0.0.1 in the controller. Each run gets its own random path, which also serves as its key and ends with it. The relay reserves the longest possible answer before it forwards a call, and only lets through request fields with a known price. A call without final usage in its answer is booked at its reservation. Cached input counts at Anthropic's usual factors, and at the full price for OpenAI. The relay reads each answer to the end before the product sees it, also a streamed one, so it can repeat a call that failed. A run is left out only if a request of the relay's own fails too, because a product must not be able to choose which of its runs count. A run that did something forbidden always counts. A run that sends more than 100 MB, more than 1,000 tool calls or data nested deeper than 100 levels is a bad run.

Known limits. The product can reach the network, so nothing but the owner's `run` command keeps it from real tools. The size of a request is estimated at three bytes for each token, so requests with unusual text can cross `maxCost`. The share of the allowed error starts again after each landing, so the confidence holds for each landing and not for the whole roadmap. On macOS the sandbox does not hide the environment of other processes of the same user, and the controller holds the keys there. No real model has been evaluated yet.

### Planning

[plan.ts](../../.harness/src/plan/plan.ts) runs the planning session. Its state is one JSON file in `.harness/.runs/plan-<id>/`, replaced after each answer and each agent call. The records themselves are files in the project, so edits by hand count. The controller, not an agent, decides whether an ADR is within the guardrails, from the answers of its author, a reviewer and a comparison with the other decisions. An accepted ADR holds the hash of each rule it rests on, and `.project/guardrails.json` the hashes the owner approved. A build compares them.

[planning.ts](../../.harness/src/planning.ts) finds the approved PRDs and ADRs in the starting commit before any agent starts. Their paths are in the first event of the journal.

### Routes, faults and cost

For each developer step, the controller computes the expected cost of a passing result from each route, using the pass rate seen in this run. An untried route counts as one half. After `climbAfter` failures of one feature on a route, that feature moves to a later one. The architect and the reviewer have exactly one route.

An agent error is retried on the same route with growing delays, up to `faults` times. It does not count as a failed attempt. If the retries run out, the run pauses when no other step succeeded in the meantime or when the step was a review. Otherwise the feature fails. When a model refuses calls because of a rate limit, the controller halves the calls it makes to that model at once, then adds one for every full round that succeeds. Waiting for a turn fails no feature. A developer that stops before finishing, for example at the turn limit, counts as a failed attempt. A reviewer that does so refuses the change, so a batch is split. A full disk pauses the run.

The cost of a call is the one its runner reports, then tokens times `price`, then the amount it reserved. Tokens written to a provider's cache count 1.25 times and tokens read from it a tenth, except on OpenAI through Strands, where they count in full. This also holds for failed calls. One that the provider refused costs nothing. Each call reserves the higher of the route's `maxCost`, or `cost` without one, and the most expensive call on its route so far. Calls cut off by a crash are added at that amount on resume. A step starts only if the amount spent, all reservations and its own stay within `budgetUsd`. It waits if it would fit once others finish, and the run pauses if it would not. A route starts with two calls in flight and may have four more for each finished call, so that a wrong estimate is noticed early. Each `step.finished` says whether its cost was reported, computed from tokens or only estimated, and the report adds up the estimates separately. On a route without measured costs, the limit counts calls times the estimate and nothing more. The worst case above the limit is the number of calls in flight times what each costs above its reservation. This happens when prices rise late in a run. With `maxCost`, the runner stops a call before its next turn: Claude through `--max-budget-usd`, the native agent through a hook that multiplies its tokens by `price`. What a call can cost above its reservation is then one turn. Answers that break off are the exception, because the native agent cannot know what they cost. Only a limit at the provider is hard.

### Limits

- One controller on one machine runs a roadmap. Losing the machine loses the run and its local branches.
- The first event of a journal holds the format version. Journals without one still open. A newer version than the harness knows is refused. There is no conversion between versions.
- A discarded candidate finishes the command it is running, because commands cannot be cancelled yet. It keeps its lane until then.
- Pass rates start from nothing in every run.
- A restored protected file leaves the refused commit in the history of the integration branch. The final content is what the checks saw.
- Roadmap runs have been tested with simulated agents on Linux and macOS. The crash test has only run on Linux. Runs with paid models have been small: three runs, at most nine features and four agents at once. In the latest, three features of a small library were built with Claude Haiku 4.5 on Amazon Bedrock for every role, by two agents. Two landed. The third was built and its tests pass, but it had no final approval when the limit of $4.95 stopped the run at $4.84. There are no speed or cost figures from a real project.
- `maxCost` has stopped one real call: Claude Haiku 4.5 on Amazon Bedrock through Strands, at $0.0447 with a cap of $0.03. `budgetUsd` has paused a real run five times, each time below the limit: at $0.65 of $1, at $3.42 and $3.68 of $3.80, at $4.44 of $4.68, and at $4.84 of $4.95.

## 10. Steps on AgentCore

The `agentcore` runner sends one step to the same native agent, running in a Bedrock AgentCore session. The controller, Git and every check stay local. The [AgentCore guide](../../.harness/agentcore/README.md) covers settings, deployment and permissions, and [ADR-0007](../../.project/adrs/ADR-0007-run-cloud-steps-on-bedrock-agentcore-behind-the-runner-interface.md) the choice.

- **Submit and poll.** The controller sends the step with a job ID, then asks for its state until it is done. No request stays open for the length of the step, so the 15-minute limit on one AgentCore request does not apply. Sending the same job again does not start it twice.
- **One session per step.** The controller stops the session when the step ends. A worker that hears nothing for 3 minutes cancels its job.
- **What is sent.** The files committed at `HEAD`, the prompt and the model name. Git data, untracked files and environment files stay behind. While a developer has a merge to resolve, the merged tracked files are sent as they are, with their conflict markers. A request holds up to 100 MB, which leaves about 75 MB for the compressed checkout.
- **What comes back.** An answer, token counts and, for a step that may write, a patch of up to 10 MB. The controller treats it as untrusted. It refuses changes to links, submodules, `.git`, environment files, ignored files or anything outside the checkout. A roadmap run then applies its own protected file rules.
- **What contains the agent.** In AWS, the session's microVM. The agent has only the file tool and cannot run commands or tests. A worker on this machine uses the write sandbox and accepts local connections only.
- **Protocol.** Controller and worker refuse messages of another protocol version. The version of the image itself is not compared, so deploy a new image when you update the harness.

The tests use workers on the same machine and a simulated service. Nothing has run on real AWS, and no automated test builds the container image.
