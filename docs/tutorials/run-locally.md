# Run Stranded locally

This tutorial assumes a project that already has a committed `.harness/`. See [Getting started](../GETTING_STARTED.md) to create one.

Run the commands from your project root. `stranded` is the [installed CLI](../GETTING_STARTED.md#install). Without it, replace `stranded run` with `npm --prefix .harness start --` and `stranded check` with `npm --prefix .harness start -- --check`.

## Choose a profile

`stranded run` has four roles: architect, backend, UI and verifier. The verifier is also called QA, and its options start with `--qa-`. A profile in `.harness/harness.yaml` assigns a tool and a model to each. The [quickstart table](../../QUICKSTART.md#profiles) lists the three starter profiles. This is what each one needs.

| Profile | Executables on your `PATH` | Credentials |
| --- | --- | --- |
| `pure_strands` | None beyond the base requirements | `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` |
| `hybrid_default` (default) | `herdr`, `claude`, `codex` | Claude and Codex logins or keys, plus `ANTHROPIC_API_KEY` for the verifier |
| `fast` | `herdr`, `claude`, `codex`, `agy` | As above, plus a login or `GEMINI_API_KEY` for Antigravity |

Native agents (`pure_strands`) run inside the controller and can list, read and write files. They cannot delete or rename files or run commands, unless you add a [custom executable](../../QUICKSTART.md#using-an-external-repository). They can also use Bedrock or a local [Ollama](../architecture/TECHNICAL_DESIGN.md#3-configuration-and-execution-modes) server, and `cli: pi` runs the Pi CLI.

Check that your accounts can use the models named in `harness.yaml`. Live runs may incur charges, and `stranded run` has no spending limit.

```sh
stranded run --profile pure_strands --prd PRD-0001 "Describe the feature"
stranded run --profile pure_strands --backend-cli claude --backend-model sonnet --prd PRD-0001 "Describe the feature"
```

The second command keeps the profile but runs the backend role with Claude Code. Set `activeProfile` to change the default.

A roadmap and `stranded plan` use the `routes` in the [`roadmap` section](create-an-ai-sdlc-factory.md#2-add-the-harness-and-set-limits). Without routes, the architect, backend and verifier of the active profile do the work.

## Provide credentials

Use environment variables for the current shell, or copy `.harness/.env.example` to `.harness/.env` if that file does not exist yet. Git ignores `.harness/.env`. Variables already set in your shell take precedence over the file.

```sh
read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY
read -rs OPENAI_API_KEY && export OPENAI_API_KEY
```

Each command waits for you to paste the key and does not echo it.

For CLI roles, the controller gives each process a temporary home. It copies `.credentials.json` and `.claude.json` from the selected Claude account directory, and `auth.json` from `CODEX_HOME` or `~/.codex`. The account directories come from `accounts` in `harness.yaml`, overridden by variables such as `CLAUDE_WORK_DIR`. A login stored in a keychain is not copied. Claude Code keeps its login in the keychain on macOS, so set `ANTHROPIC_API_KEY` there. With a ChatGPT login, Codex refuses some models, including the starter's `gpt-5.4`: choose one that your plan includes.

## Interactive and headless roles

A `headless` role runs without interaction and returns its output to the controller. A `herdr` role opens in a [Herdr](../../QUICKSTART.md#run-a-feature) pane where you can work with it. The starter's `hybrid_default` runs the architect in Herdr.

[Herdr](https://herdr.dev/) is a separate program for running coding agents, and Stranded does not install it. The runner calls the `herdr` command, which comes with the terminal version: follow the [Herdr TUI installation](https://herdr.dev/tui/docs/install/) and use version 0.9.5. The app on the Herdr home page is controlled with `hc` instead. Whether the runner works with it has not been tried (`ISSUE-0008`).

To use Herdr, start it in a second terminal before the run.

```sh
./.harness/start-herdr.sh
```

The controller prints the pane it created. For the architect and the QA role, it also prints a temporary file. Have the agent save its answer there, then exit the CLI to continue. Backend and UI roles in Herdr only need to exit. A pane has one hour to finish.

To skip Herdr for one run, make the architect headless.

```sh
stranded run --arch-runner headless --prd PRD-0001 "Describe the feature"
```

In every mode you approve the specification in the terminal that runs the controller. Only `y` approves it.

On macOS, Codex runs without its own sandbox inside Stranded's write sandbox, which does not limit the network.

## Try it without a model

Two things need no credentials.

- `stranded roadmap demo` builds features in its own sample project with simulated agents. Use it to see what a roadmap run does. Run it from a directory with an installed harness.
- A **rehearsal** runs `stranded run` on your own project with stand-in `claude`, `codex` and `agy` executables. Your setup and gate commands, worktrees, sandbox, merge judge and Git steps run for real. Use it to test your configuration before paying.

To check a roadmap's setup and checks, commit a specification file, name it as `spec:` in a [roadmap](../../QUICKSTART.md#write-the-file) and answer `n` at the prompt. The controller runs setup and checks on the starting commit before it asks, and makes no agent call for a rejected feature. The run ends with `0 agent steps` and leaves a `stranded/roadmap-<id>` branch, which you can delete. This needs the `roadmap` section with a budget.

## Rehearse your own checks

Save this script outside your project, for example as `~/stranded-rehearse.sh`. An untracked file inside the project stops the run.

```sh
#!/bin/sh
# Run the real controller with stand-in agents: no credentials, no model calls.
# Usage: sh stranded-rehearse.sh <your stranded run command>
set -eu
case " $* " in *" --merge "*) echo 'Do not merge rehearsal files.' >&2; exit 1 ;; esac
fake=$(mktemp -d)
trap 'rm -rf "$fake"' EXIT

cat > "$fake/claude" <<'AGENT'
#!/bin/sh
set -eu
case "$*" in
  *"Return just a Markdown"*) printf '# Rehearsal\n\nAdd one note per developer role.\n' ;;
  *"implement the backend"*) echo 'backend was here' > rehearsal-backend.txt ;;
  *"implement the ui"*) echo 'ui was here' > rehearsal-ui.txt ;;
  *"Review the combined"*) printf '{"verdict":"pass","commit":"%s"}' "$(git rev-parse HEAD)" ;;
  *) exit 2 ;;
esac
AGENT
chmod +x "$fake/claude"
cp "$fake/claude" "$fake/codex"
cp "$fake/claude" "$fake/agy"

# Every role is pinned to a stand-in, whatever the profile says. Account
# directories point at the empty folder so that no login is copied.
PATH="$fake:$PATH" CLAUDE_WORK_DIR="$fake" CLAUDE_PERS_DIR="$fake" CODEX_HOME="$fake" \
  ANTHROPIC_API_KEY= OPENAI_API_KEY= GEMINI_API_KEY= \
  "$@" \
  --arch-cli claude --arch-model sonnet \
  --backend-cli claude --backend-model sonnet \
  --ui-cli codex --ui-model gpt-5.4 \
  --qa-cli agy --qa-model gemini-3-flash
```

Run it from a clean, committed project.

```sh
sh ~/stranded-rehearse.sh stranded run --skip-planning "Rehearsal"
```

Type `y` at the prompt. Output from a successful rehearsal looks like this. The branch suffix and commit differ on every run.

```text
→ architect
→ approval
# Rehearsal

Add one note per developer role.
Approve this specification? [y/N] y
→ backend
→ ui
→ qa
Judge: person
  person unnoticed-change rehearsal-backend.txt:1
  person unnoticed-change rehearsal-ui.txt:1
→ publish
Verified local branch stranded/PIUcko 47916cd3540d0715276ba9c1aa4c44924219adc1
{
  branch: 'stranded/PIUcko',
  commit: '47916cd3540d0715276ba9c1aa4c44924219adc1',
  merged: false,
  decision: 'person'
}
```

`Judge: person` is correct here: no test checks the two placeholder files. The branch holds only those. Delete it afterwards, using the name from your output.

```sh
git branch -D stranded/PIUcko
```

A rehearsal does not test logins, model access or the quality of any agent's work.

## What gate commands can see

`stranded check` validates the configuration and starts the sandbox. It does not run `setup` or the gates, check the branch or contact a provider.

Commands run in a fresh checkout of committed files, with a temporary `HOME`. Of your environment they receive `PATH`, `LANG`, `TERM`, `USER`, proxy settings and certificate settings, and the controller adds `CI=1`. As a result:

- Ignored files from your working copy, such as `.env` or installed dependencies, are absent. `setup` must create what the checks need.
- Tools that look for configuration or toolchains in your home directory do not find them. For example, npm does not read your `~/.npmrc`.
- Other variables, including API keys, are not passed to them.
- Anything a command writes inside the checkout must be ignored by Git, or the run stops.

The sandbox limits writes. It still allows network access and reads of any file your user can read. Run only projects and commands you trust.

## Troubleshooting

| Message or symptom | Cause and fix |
| --- | --- |
| `Run stranded init first or switch to the project root.` | Change to the directory that contains `.harness/`. |
| `Install dependencies with npm --prefix .harness ci --ignore-scripts` | Run that command. |
| `Existing .harness left unchanged at ...` | `init` never overwrites. See [self-hosting and distribution](../architecture/TECHNICAL_DESIGN.md#8-self-hosting-and-distribution) to compare versions. |
| `Name the approved PRD this work comes from.` | Pass `--prd`, or `--skip-planning`. |
| `The plan is not approved yet:` | Read the list below it. Approve the named records and commit them. |
| `Set a spending limit first: budgetUsd, ...` | Add the [`roadmap` section](create-an-ai-sdlc-factory.md#2-add-the-harness-and-set-limits). |
| `Planning needs a terminal`, `Approving a record needs a terminal` or `Approving a specification needs a terminal` | Run the command yourself, without piped input. |
| `Expected branch main` | Check out `mainBranch`, or change it in `harness.yaml`. |
| `Checkout changed since snapshot: <path>` with your project path | Commit, stash or ignore local changes and untracked files. |
| `Checkout changed since snapshot: <path>` under `.codex/worktrees` | A setup or gate command wrote a file that Git does not ignore, such as `__pycache__/`. Add it to `.gitignore` and commit. |
| `Judge: block` | The change touched something that only a person may change. The lines are listed. |
| `server_not_running` from `herdr` | Start `./.harness/start-herdr.sh`, or pass `--arch-runner headless`. Both terminals must use the same `HARNESS_SESSION`. |
| `Missing or invalid response file` | The Herdr role exited without saving its answer. Run again. |
| `Could not resolve authentication method` | A native role has no API key. |
| `Specification rejected` | You answered something other than `y`, or closed the input. |
| `No implementation changes` | Neither developer role changed a file. Make the requirement more specific. |
| `QA did not approve this commit` | The verifier returned something other than the pass verdict. The rejected text is printed above. |
| A roadmap is `paused. Waiting for a person to approve the specifications` | Input closed at the prompt, or `resume` ran without a terminal. Run `stranded roadmap resume` from a terminal. |
| `bwrap: setting up uid map: Permission denied` | Linux restricts user namespaces. See [Contributing](../../CONTRIBUTING.md#verify-locally). |

A run that is killed can leave temporary worktrees behind. List them, then remove only the ones under `.codex/worktrees/stranded-*` that no active run is using.

```sh
git worktree list
git worktree remove --force <path>
```
