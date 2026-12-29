# Your Stranded harness

Run these commands from the project root using Node.js 22.21 or later.

```sh
npm --prefix .harness ci --ignore-scripts
npm --prefix .harness run typecheck
npm --prefix .harness start -- --check
```

Before a live run, review `harness.yaml`. The starter assumes a clean Git branch named `main`, an npm lockfile and a working root `npm test`. Adapt the branch, setup and each role's commands to this project. A command is an argument array. Use `setup: []` if setup is unnecessary. The check command validates configuration and sandbox startup only.

Review and commit the generated files before running a feature. Keep `.env` and credentials private. The sandbox restricts writes but allows network access and host reads. Use trusted projects only.

For native agents, set `ANTHROPIC_API_KEY` and `OPENAI_API_KEY` and use the following command. Live models may incur charges.

```sh
npm --prefix .harness start -- --profile pure_strands "Describe your feature"
```

For the default hybrid profile, start `./.harness/start-herdr.sh` in another terminal. Configure Claude Code, Codex and the Anthropic key. Review the architect's proposal in the controller terminal. Success creates a local review branch. Only an explicit `--merge` moves the base branch. If the base has moved, the controller merges your change onto it and repeats the checks and review first. The controller never pushes.

## Build a roadmap

A roadmap is a list of features built in one run. Commit a file such as `roadmap.yaml`:

```yaml
name: First release
features:
  - id: order-list
    title: List the orders of one customer
    requirement: Add a page that lists the orders of the signed-in customer, newest first.
  - id: order-export
    title: Export orders as CSV
    spec: docs/specs/order-export.md   # a committed specification instead of a requirement
    dependsOn: [order-list]
```

```sh
stranded roadmap demo                  # simulated agents, no model calls
stranded roadmap run roadmap.yaml
stranded roadmap status
stranded roadmap resume
```

Without the `stranded` command, use `npm --prefix .harness start -- --roadmap` in its place.

You approve each specification in the terminal. Finished features land on a local branch, `stranded/roadmap-<id>`, after setup, checks and review of the combined commit. With `run --merge`, the base branch moves once, at the end, if every feature landed. `resume --retry ID` gives a failed feature new attempts.

The architect, `backend` and `verifier` roles do the work. By default, the `backend` commands check each feature and the `verifier` commands check each landing. An optional `roadmap` section in `harness.yaml` changes this:

```yaml
roadmap:
  agents: 4            # agent steps at once
  checks: 2            # feature check runs at once
  batch: 8             # most features in one landing
  attempts: 6          # failed attempts before a feature stops
  climbAfter: 2        # failures before moving to the next developer route
  faults: 5            # retries after a temporary fault
  # budgetUsd: 20      # needs a cost on every route of all three roles
  # routes:            # architect, developer and reviewer, each a list
  #   developer:       # cheapest first; the other two roles take one route
  #     - { name: small, runner: strands, cli: strands, provider: anthropic, model: claude-haiku-4-5, cost: 0.1 }
  # developer: [[npm, test]]
  # landing: [[npm, test]]
  # additive: [CHANGELOG.md]
```

`protect` lists the files that no feature may change. The default in `src/config.ts` covers approved specifications, `.harness/`, `.github/`, package scripts, `.npmrc`, `.gitattributes` and agent instruction files. Your own list replaces it. Add the scripts your checks run.

The default hybrid profile opens Herdr for the architect, which a person must finish. For a roadmap with requirements, use `--profile pure_strands` or set `routes`.

To run steps in AWS, see [agentcore/README.md](agentcore/README.md). Roadmap runs and the AWS runner have been tested only on Linux, with simulated agents and services. They have not been used with paid models, on real AWS or on macOS. Start small, with a spending limit and without `--merge`.
