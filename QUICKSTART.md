# Stranded quickstart

Build Stranded from its own harness, then use `stranded init` in another project. You can also [use an external repository](#using-an-external-repository) without installing a copy there. The original [HARNESS.md](HARNESS.md) is preserved in Italian for historical reference.

## Setup

Install Git, npm and Node.js 22.21 or later. You need a configured Git identity and either `sandbox-exec` on macOS or `bwrap` on Linux with namespaces enabled. For a development run, the target repository needs at least one commit, a clean working tree and the configured base branch checked out.

Run these commands from the Stranded repository root.

```sh
npm run harness:setup
npm run build
npm run typecheck
npm test
npm run harness:check
```

`npm run harness:check` is equivalent to `npm run harness -- --check`. It validates the configuration and starts the sandbox. It does not contact providers or verify logins.

If you need a local environment file, copy `.harness/.env.example` to `.harness/.env` only if the destination does not already exist. Set the required keys there or export them in your shell. Keep credentials out of Git.

## Install and use the CLI

The built `dist/stranded.mjs` runs directly with Node. For a `stranded` command on your PATH, you can install the local package after building.

```sh
npm pack --pack-destination dist
npm install --global ./dist/stranded-0.1.0.tgz
```

From the root of an existing trusted project, preview and then create its local harness.

```sh
stranded init --dry-run
stranded init
npm --prefix .harness ci --ignore-scripts
stranded check
```

You can also run `stranded init /path/to/project` from another directory. Initialization never installs packages, modifies existing project files or makes commits. If `.harness` exists, initialization stops. For an existing installation, use `check` or generate a copy in an empty directory and compare it manually.

Review `.harness/README.md` and `.harness/harness.yaml`. The starter runs `npm ci` with install scripts disabled and `npm test` in fresh worktrees. Adapt those commands to your project, configure the branch and commit the reviewed files. Keep private settings in `.harness/.env`. After configuring a [profile](#profiles), use `stranded run --profile pure_strands "Describe the feature"` from the target root. The CLI runs the project's own controller.

## Develop Stranded with Stranded

The checked-in harness can start before a CLI build exists. From a clean, committed `main`, pick a task in [the backlog](.project/issues/todo/) and describe its scope and acceptance criteria. For example, with provider credentials configured, run the following command.

```sh
npm run harness -- --profile pure_strands "Add a read-only command that lists the files init would install. Cover help and error handling."
```

Review the proposal before approving. Assign Markdown template changes to the backend role and command-line behavior to the UI role. The merge judge refuses agent changes to the rest of `.harness/`, so make runtime changes by hand. Each developer worktree builds the CLI and tests initialization. QA rebuilds and packs the combined revision. Review the resulting local branch, then build from that revision to obtain the executable. Worktree build outputs are temporary.

For a credential-free rehearsal, run `npm run test:smoke`. It uses disposable repositories, simulated role executables and test approval. It needs npm registry access. The smoke test runs separately from the worktree checks to avoid recursive runs.

## Profiles

| Profile | Architecture | Backend | UI | QA |
| --- | --- | --- | --- | --- |
| `hybrid_default` | Claude in Herdr | Claude CLI | Codex CLI | Strands with Anthropic |
| `pure_strands` | Strands with Anthropic | Strands with Anthropic | Strands with OpenAI | Strands with Anthropic |
| `fast` | Claude in Herdr | Strands with Anthropic | Codex CLI | Antigravity CLI |

For `pure_strands`, set `ANTHROPIC_API_KEY` and `OPENAI_API_KEY`. Mixed profiles also need the relevant CLI executables and accounts. Check that each account has access to the models in [harness.yaml](.harness/harness.yaml). Live runs may incur charges.

Each CLI gets a temporary home. For Claude, configure `CLAUDE_WORK_DIR` and `CLAUDE_PERS_DIR`. The controller copies selected login files and passes the provider key when available. For Codex, it reads `auth.json` from `CODEX_HOME` or `~/.codex`. Logins that rely on a keychain or other files may require an API key. For Antigravity, you can export `GEMINI_API_KEY`. The controller leaves your original settings in place.

## Run a feature

For interactive roles, start Herdr 0.9.5 in a second terminal with `./.harness/start-herdr.sh`. The default session is `product-harness`. If you change `HARNESS_SESSION`, use the same value in both terminals.

The controller creates a workspace for each interactive invocation and uses the pane ID Herdr returns. For architecture and QA, save the response to the temporary file shown in the terminal and exit the CLI. You may need to approve leaving plan mode first. Approve the specification in the controller terminal.

Choose one of these examples.

```sh
npm run harness -- "Summarize how long each gate takes"
npm run harness -- --profile pure_strands "Summarize how long each gate takes"
npm run harness -- --arch-runner headless --ui-cli strands --ui-model gpt-5.4 "Add metrics"
```

By default, the harness creates a verified local review branch and leaves the base branch unchanged. To advance the base as well, pass `--merge` before the requirement. The controller only fast-forwards to the exact commit QA verified, and only when the merge judge passes it. It never pushes. The controller attempts to remove temporary worktrees on completion and after handled failures.

## Judge a change

The merge judge runs in every feature run, after the integration checks. To run it alone on two commits, use the gates of the installed harness.

```sh
stranded judge --base main --candidate my-branch
stranded judge --base main --candidate my-branch --json
```

It answers `pass`, `person` with the lines to read, or `block`. The base must be an ancestor of the candidate. See the [design](docs/architecture/TECHNICAL_DESIGN.md#merge-judge) for the checks and their limits.

## Using an external repository

Copy the [npm workspaces example](.harness/examples/npm-workspaces.yaml) to a file outside the target project. The example uses the `product` profile and expects an npm lockfile and the following root scripts — `typecheck`, `test:backend`, `build:ui`, `test:ui` and `test:e2e`. For all three profiles, start with the configuration generated by `stranded init`.

Adapt `mainBranch`, `setup`, `gates.backend.commands`, `gates.ui.commands` and `gates.verifier.commands`. Each command is an argument array such as `[npm, run, build:ui]`. Include the project's end-to-end tests in the QA gate. Use `setup: []` if no dependencies need installation. Make sure Git ignores generated test artifacts.

```sh
npm run harness:check -- --repo /path/to/project --config /path/to/project.yaml
npm run harness -- --repo /path/to/project --config /path/to/project.yaml "Describe the feature"
```

Combine the prefixes `--arch-`, `--backend-`, `--ui-` and `--qa-` with `runner`, `cli`, `model` or `provider` to override a single role. Select a compatible model when switching providers. The `--runner` and `--profile` flags apply to the whole pipeline.

Native agents use [tools/fs.sh](.harness/tools/fs.sh) to list, read and write files. Use `--custom-harness` to add a trusted executable such as `pi` that accepts noninteractive arguments. Relative tool paths resolve from `.harness/`. The default QA step runs configured checks and a code review. Configure browser tests or a dedicated tool for visual verification.

## Isolation limits

The sandbox limits process writes to the assigned checkout and private temporary storage. The architect and reviewer have read-only access to the checkout. The controller manages commits. The sandbox permits network access and does not guarantee confidentiality for files the user can read. Use trusted repositories, CLIs and checks. Handle untrusted input in a separate environment without secrets.

See the [technical design](docs/architecture/TECHNICAL_DESIGN.md) for module responsibilities and gate contracts. The [implementation plan](docs/IMPLEMENTATION_PLAN.md) lists the remaining work.
