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
npm --prefix .harness start -- --profile pure_strands --prd PRD-0001 "Describe your feature"
```

For the default hybrid profile, install [Herdr TUI](https://herdr.dev/tui/docs/install/) 0.9.5 and start `./.harness/start-herdr.sh` in another terminal. Configure Claude Code, Codex and the Anthropic key. Review the architect's proposal in the controller terminal. Success creates a local review branch. Only an explicit `--merge` moves the base branch. If the base has moved, the controller merges your change onto it and repeats the checks and review first. The controller never pushes.

## Approve the plan first

A build needs an approved PRD and the accepted ADRs it links to, both committed in `.project/`:

```sh
stranded plan "idea"       # agents write them with you, up to a roadmap file
stranded record new prd "Title"
stranded record new adr "Title" --for PRD-0001
stranded record approve PRD-0001
```

Pass `--no-adr` if there is nothing to decide, or `adrs: []` in a roadmap. `--skip-planning` builds without records.

## Build a roadmap

A roadmap is a list of features built in one run. Commit a file such as `roadmap.yaml`:

```yaml
name: First release
prds: [PRD-0001]       # approved, with its accepted ADRs, in .project/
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

The architect, `backend` and `verifier` roles do the work. By default, the `backend` commands check each feature and the `verifier` commands check each landing. The `roadmap` section in `harness.yaml` changes this. A spending limit is required:

```yaml
roadmap:
  agents: 4            # agents at once, or { architect: 1, developer: 4, reviewer: 2 }
  openFeatures: 8      # features between the start of their build and landing
  checks: 2            # feature check runs at once
  batch: 8             # most features in one landing
  lanes: 1             # combined commits checked at once, each built on the one before
  attempts: 6          # failed attempts before a feature stops
  climbAfter: 2        # failures before moving to the next developer route
  faults: 5            # retries after a temporary fault
  budgetUsd: 20        # required, with a cost on every route of every role
  routes:              # also set architect and reviewer, with one route each
    developer:         # cheapest first
      - { name: small, runner: strands, cli: strands, provider: anthropic, model: claude-haiku-4-5, cost: 0.1 }
  testCheck: [node, --test, '{files}'] # runs the tests that separate agents write, or false
  # developer: [[npm, test]]
  # landing: [[npm, test]]
  # browser: { build: [npx, next, build], start: [npx, next, start, -p, '{port}'], mockups: design/mockups, tokens: design/tokens.css }
  # evaluations: { folder: evaluations, models: { YOUR-MODEL-ID: { provider: anthropic, price: { input: 3, output: 15 } } } }   # for products made of agents
  # additive: [CHANGELOG.md]
```

Who each agent is comes from the files in `roles/`: instructions, steps, models and number of agents. A file of the same name in a `roles` folder next to your settings replaces the one that comes with Stranded, and a new name adds a role. Product owner, functional analyst and UX designer are included but turned off.

The tests of a feature come from three other agents, not from its developer. The acceptance tests stay hidden from developers until the roadmap has landed. Set `testCheck` to the command that runs a test file in your project, or to `false` to let developers write their own tests. The folders are `tests/unit`, `tests/integration` and `tests/acceptance`, and the files in `roles/` can change them. With `browser`, a fourth agent writes browser tests in `tests/browser`, and pages are compared with their mockups. With `evaluations`, a product made of agents is run many times on scenarios before it can land, and one more agent writes hidden scenarios.

`protect` lists the files that no feature may change. The default in `src/config.ts` covers approved specifications, PRDs, ADRs, guardrails and roadmap files, `.harness/`, `.github/`, package scripts, package manager settings, `.gitattributes` and agent instruction files. Your own list replaces it. Add the scripts your checks run.

The default hybrid profile opens Herdr for the architect, which a person must finish. For a roadmap, set `routes`.

To run steps in AWS, see [agentcore/README.md](agentcore/README.md). Roadmap runs and the AWS runner have been tested mostly with simulated agents and services. Real models have built one feature so far, and no roadmap has run on real AWS. Start small, with a spending limit and without `--merge`.
