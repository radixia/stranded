# Stranded architecture and operational contracts

Stranded builds a CLI from its own development harness. The CLI installs that harness into other Git repositories. The person running the workflow approves the specification. The controller prepares checkouts, runs checks and manages Git. Agents propose the specification, change the product or review the result according to their role.

This document describes the current implementation. Sections marked **Proposed** describe work in the [implementation plan](../IMPLEMENTATION_PLAN.md). See the [quickstart](../../QUICKSTART.md) for installation and usage.

## 1. Scope and layout

The **controller repository** contains the private `.harness/` package, its dependencies and tools. The **target project** is the Git root selected with `--repo`. The default target is the parent of the running controller’s `.harness/` directory. The controller can work on an external repository without copying the package into it.

| Component | Responsibility |
| --- | --- |
| [Root scripts](../../package.json) | Build, test and package the CLI, maintain project records and start the checked-in controller. |
| [Public CLI](../../src/cli.mjs) | Create the harness and delegate checks and runs to the installed controller. |
| [Builder](../../scripts/build.mjs) | Embed the runtime, profiles and generated project defaults in a Node executable. |
| [Controller entry point](../../.harness/pipeline.ts) | Load the environment, handle help and initial checks, start the graph and report the outcome. |
| [Configuration](../../.harness/src/config.ts) | Validate YAML, select a profile and resolve role overrides. |
| [Graph](../../.harness/src/pipeline.ts) | Schedule six nodes, collect commit IDs, enforce checks and decide whether to create a branch. |
| [Judge](../../.harness/src/judge.ts) and [rules](../../.harness/src/rules.ts) | Compare a candidate with the approved commit, run the evidence checks and decide pass, person or block. |
| [Git](../../.harness/src/git.ts) | Check the base, create and remove worktrees, record revisions and apply the optional fast-forward. |
| [Runner](../../.harness/src/runner.ts) | Route each role, build CLI arguments and manage Herdr sessions and temporary credentials. |
| [Native agents](../../.harness/src/strands-coder.ts) | Select Anthropic or OpenAI and expose the tools allowed for the role. |
| [Processes](../../.harness/src/process.ts) | Run asynchronous commands, bound output and apply the sandbox to designated operations. |
| [Hook](../../.harness/hooks/fence-worktree.mjs) and [file tool](../../.harness/tools/fs.mjs) | Check paths before file operations. The [fs.sh wrapper](../../.harness/tools/fs.sh) starts the file tool. |

The controller's [manifest](../../.harness/package.json) declares its dependencies and its [lockfile](../../.harness/package-lock.json) pins them. The `setup` commands install product dependencies in the backend, UI and QA worktrees. Setup must be repeatable in fresh checkouts.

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
    P -->|--merge and unchanged base| M["Fast-forward B to C"]
```

The letters represent commit IDs. The graph permits two concurrent nodes and at most six node executions. Developer retries happen within each development node.

1. **Base B.** The directory must be the repository root, the current branch must match `mainBranch` and HEAD must exist. Local changes or untracked files that Git does not ignore stop the run.
2. **Proposal and decision.** The architect works on a copy of B. The controller rejects an empty response, a NUL character or a proposal larger than 100,000 bytes. Only `y`, case-insensitive, authorizes development. The controller records the text in the target project's `docs/architecture/current-spec.md` and reads the Git version back. S can equal B if the file was already identical.
3. **Revisions D and U.** Both roles start from S in separate worktrees. After each attempt, the controller records changes, checks that the specification and [gate files](#merge-judge) are unchanged and runs the role's tests. A failed test returns a diagnostic excerpt to the role if retries remain. After success, the checkout must be clean and point to the tested revision.
4. **Candidate C.** QA waits for both revisions. If both equal S, the graph stops. A fresh checkout of S merges D and then U locally. The controller records C, runs setup and integration checks, then verifies that HEAD and the working tree remain unchanged. The [merge judge](#merge-judge) compares C with S. A block stops the run. The reviewer receives C's full commit ID.
5. **Local publication.** The controller creates `stranded/<id>` at C. With `--merge` and a pass from the judge, it rechecks the branch and clean base, verifies that B is an ancestor of C and fast-forwards to the same commit. If promotion fails, the verified branch can remain available. The controller never pushes.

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

The `--profile` flag overrides the active profile. A role-specific setting such as `--ui-runner` overrides `--runner`. Changing a CLI can also select a runner if none was explicitly chosen. The role prefixes are `arch`, `backend`, `ui` and `qa`.

| Mode | Input and output | Live checks still needed |
| --- | --- | --- |
| Headless | Claude and Antigravity receive the prompt with `-p`. Codex uses `exec`. The controller captures stdout. | Login from a temporary home and separation of final answers from diagnostic messages. |
| Herdr | The [launcher](../../.harness/start-herdr.sh) opens the session. The controller creates a workspace, uses the returned pane and waits for CLI exit. The architect and QA save their response to the designated temporary file. | Leaving plan mode, early closure and custom session selection. |
| Strands | The agent calls `workspace_file` and can use an explicitly configured executable. The controller expects an `endTurn` stop reason. | Provider calls, tool use, timeouts and turn limits. |

Ordinary processes have a default timeout of 15 minutes and an 8 MiB buffer. The native loop has a 60-turn limit and a 15-minute cancellation signal. Herdr waits up to one hour for interactive completion.

## 4. Decisions and failure cases

QA approval currently requires one canonical JSON string. This example uses an illustrative commit ID.

```json
{"verdict":"pass","commit":"0123456789abcdef0123456789abcdef01234567"}
```

The controller trims surrounding whitespace and compares the text to the expected string for C. Reordered keys, extra internal whitespace, comments, duplicate fields or a different commit ID invalidate the attempt.

| Event | Current behavior | Planned change |
| --- | --- | --- |
| The specification contains control characters | The terminal filters some characters for display. The controller records the original proposal. | Normalize once before display and storage. |
| A development check fails | The role can try again within its retry budget. | Record the command, duration and outcome. |
| A merge conflicts or an integration check fails | Publication stops. | Retain a diagnostic summary after cleanup. |
| QA explicitly rejects the change or returns a malformed response | The bundled and generated configurations disable QA retries. A custom positive retry count can retry either response. | Make explicit rejection final. Retry only recoverable errors against the same C. |
| The base changes before fast-forward | The final check blocks promotion if it detects the change. | Coordinate concurrent runs and report the existing verified branch. |
| The process stops abruptly | Normal cleanup may not finish. | Propagate cancellation and report remaining resources. |

## 5. Isolation and sensitive data

- The controller runs Git with the local identity and with hooks disabled, because a hook can live in a checkout that an agent writes to. The sandbox limits worker writes to a temporary directory and, where allowed, the assigned checkout. The architect and reviewer have read-only checkout access. Setup and test commands need write access to the checkout.
- macOS uses `sandbox-exec` and Linux uses `bwrap`. Runs must stop when the required mechanism is unavailable. The sandbox permits network access and reads of files the user can access. Use only trusted projects, configurations and executables.
- The Claude hook checks paths before file operations. The native file tool rejects absolute paths, parent traversal, symlinks and environment files. It reads ordinary files up to 256 KiB. The shared process helper currently trims surrounding whitespace from file contents.
- Each CLI receives a temporary home. The controller can copy selected authentication files and pass provider keys. Temporary Herdr launch scripts can contain environment values until they start. Keep temporary directories private and keep `.env` out of Git.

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
