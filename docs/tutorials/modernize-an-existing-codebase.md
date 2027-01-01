# Modernize an existing codebase

You will add the harness to a repository you already have, adapt it to that project and then modernize it one approved step at a time. [Install Stranded](../GETTING_STARTED.md#install) first. Only do this with code you [trust](../../SECURITY.md), since its scripts run on your machine.

## 1. Start from a known state

Work on a clean branch and run the project's tests yourself. Fix or remove failing ones before you add the harness. A test that already fails makes every gate fail.

Note the commands that install dependencies, build and test, and the name of the base branch.

## 2. Add the harness

```sh
stranded init --dry-run
stranded init
npm --prefix .harness ci --ignore-scripts
stranded check
```

The harness needs Node.js and npm even if your project uses neither. It must sit at the repository root.

Keep `.harness/` out of your project's own linters, type checkers and test discovery. A `tsc` run with no `include` setting, for example, picks up `.harness/*.ts` and fails in worktrees where the harness dependencies are not installed.

## 3. Adapt the branch, setup and gates

Edit `.harness/harness.yaml`.

- `mainBranch`: the branch you work from, such as `master`.
- `setup`: what a fresh checkout needs before its tests can run. Use `[]` if nothing.
- `gates.backend`, `gates.ui`, `gates.verifier`: all three are required and each needs at least one command.

Commands are argument lists run without a shell, so pipes, `&&` and variables do not work. Put those in a script in your repository and call the script. Commands run from the repository root with a temporary home and a [reduced environment](run-locally.md#what-gate-commands-can-see). Toolchains or private registries configured in your home directory or through environment variables need to be made available another way.

### Example: Python on a `master` branch

For a project with a `shop/` package and `unittest` tests under `tests/`:

```yaml
mainBranch: master
setup: []
gates:
  backend:
    maxRetries: 2
    commands:
      - [python3, -m, unittest, discover, -s, tests, -t, .]
  ui:
    maxRetries: 2
    commands:
      - [python3, -m, unittest, discover, -s, tests, -t, .]
  verifier:
    maxRetries: 0
    commands:
      - [python3, -m, unittest, discover, -s, tests, -t, .]
```

Replace only these keys and keep `session`, `activeProfile`, `accounts` and `profiles`. Running Python creates `__pycache__/`, so `.gitignore` must list it. Without that entry the run stops with `Checkout changed since snapshot`.

If the project has dependencies, create a virtual environment in each worktree and use it in the gates. Ignore `.venv/` too.

```yaml
setup:
  - [python3, -m, venv, .venv]
  - [.venv/bin/python, -m, pip, install, -r, requirements.txt]
```

Then replace `python3` with `.venv/bin/python` in the three gate commands.

### Example: npm workspaces

The [npm workspaces example](../../.harness/examples/npm-workspaces.yaml) runs separate backend, UI and end-to-end scripts. It expects a lockfile and root scripts named `typecheck`, `test:backend`, `build:ui`, `test:ui` and `test:e2e`. Copy its `setup` and `gates` into your `harness.yaml` and rename the scripts to yours.

You can also leave the target repository untouched and [run a Stranded checkout against it](../../QUICKSTART.md#using-an-external-repository) with that file as `--config`.

## 4. Commit and rehearse

Check that your `.gitignore` does not hide any harness file you expect to commit, then commit the harness on its own.

```sh
git status --short --ignored .harness
git add .gitignore .harness
git commit -m "Add the Stranded harness"
sh ~/stranded-rehearse.sh stranded run --skip-planning "Rehearsal"
```

The [rehearsal script](run-locally.md#rehearse-your-own-checks) runs your real setup and gates with stand-in agents. Repeat until you get `Verified local branch`, then delete that branch with `git branch -D`. `Judge: person` is expected here, because no test checks the placeholder files.

The controller turns Git hooks off for its own commits, so a check that only a hook runs must also be in your gates.

## 5. Know what the judge does

After your gates pass on the combined result, the [merge judge](../architecture/TECHNICAL_DESIGN.md#merge-judge) examines the change. It calls no model.

| What happened | Outcome |
| --- | --- |
| A file that your checks run, an approved record or a package script behind a gate changed | Blocked. An agent cannot add or change these |
| An existing test was edited or removed, and its old version now fails | `person`: you read it |
| A source file can be undone, or a small fault planted in it, and every gate still passes | `person`: nothing tests that change |
| Dependencies changed | `person` |

A `person` result still creates the branch, lists the lines to read and ignores `--merge`. A refactoring often ends this way, because no test can tell a harmless change from one that no test notices. Planted faults apply to JavaScript and TypeScript only.

The judge runs your gates again for each changed source file, up to 20, and for each planted fault, up to 20. Keep the `verifier` gate fast.

## 6. Modernize in small steps

Plan the work as changes that each leave the project working.

1. **Pin current behavior.** Add tests for what the code does today, without changing it. The better they are, the less the judge leaves to you.
2. **Strengthen the gates yourself.** Add a linter or type checker in its most lenient setting, its configuration, package scripts and `harness.yaml` in your own commit. Agents are not allowed to.
3. **Change one thing.** One module, one dependency or one pattern at a time.
4. **Tighten.** Raise the strictness yourself once the code meets it.

Every build starts from an approved PRD. Write one for the modernization, with the behavior that must not change, and an ADR for each choice that is expensive to reverse.

```sh
stranded record new prd "Modernize the pricing module"
stranded record new adr "Use decimal.Decimal for money" --for PRD-0001
# edit both files
stranded record approve PRD-0001
stranded record approve ADR-0001
git add .project
git commit -m "Approve the pricing modernization"
```

Then run one step at a time. These examples use the `activeProfile` from `harness.yaml`. The starter's default needs [Herdr running](run-locally.md#interactive-and-headless-roles). Add `--arch-runner headless` to avoid that, or [choose another profile](run-locally.md#choose-a-profile).

```sh
stranded run --prd PRD-0001 "Add tests that record the current behavior of the pricing functions, including empty input. Do not change production code. Backend writes the tests. UI does nothing."
```

```sh
stranded run --prd PRD-0001 "Replace the rounding helper in shop/pricing.py with decimal.Decimal. Every existing test must pass unchanged. Backend owns the change. UI does nothing."
```

Both developer roles always run. It is fine for one of them to change nothing. If neither changes anything, the run stops. For a small fix that needs no record, `--skip-planning` replaces `--prd`.

Say what must stay the same, and check that the specification says it too. Reject a specification that is broader than your step. After each run, [review and merge the branch](../GETTING_STARTED.md#review-and-merge) before the next one, which starts from your current base branch.

Several independent steps can go into one [roadmap](create-an-ai-sdlc-factory.md#5-build). For a few small steps, a single coding agent that you supervise is often [cheaper and faster](../GETTING_STARTED.md#two-ways-to-build).

## Limits to plan around

- **Deleting and renaming.** Native agents, including every role in `pure_strands` and every AgentCore step, can only list, read and write files. For migrations that remove or rename files, use a CLI role, for example `--backend-cli claude --backend-model sonnet`, or do it by hand.
- **File size.** Native agents read files up to 256 KiB. They also trim leading and trailing whitespace from what they read, so check for lost final newlines in files they rewrite.
- **Symlinks and `.env` files** are rejected by the native file tool.
- **Parallel edits.** If both developer roles of `run` change the same lines, the merge fails and the run stops. Give them separate files.
- **Submodules and ignored files** are not present in the temporary worktrees unless `setup` provides them.
- **One specification file.** Each `run` overwrites `docs/architecture/current-spec.md`. If your project already uses that path, move your file first.
