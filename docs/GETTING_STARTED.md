# Getting started with Stranded

Stranded is an open source CLI that puts a development harness in your Git repository. You approve what will be built, agents build it, your checks run, and you get a local branch to review. Nothing is pushed.

The harness is code, YAML and Markdown in `.harness/`. You review it, commit it and change it like the rest of your project.

## Two ways to build

| | `stranded run` | `stranded roadmap run` |
| --- | --- | --- |
| Builds | One feature | A list of features, some depending on others |
| Agents | Architect, backend, UI and verifier | Architect, developers, testers and reviewers |
| You approve | One specification | Every specification |
| Result | `stranded/<id>` | `stranded/roadmap-<id>` |
| Spending limit | None | Required |

Both start from decisions you have approved: a product requirements document (PRD) and the architecture decision records (ADRs) it needs. `stranded plan` writes them with you.

If your work fits one agent, use one agent. On a [sample of six small features](BENCHMARK.md#first-results), a single agent and a roadmap run passed the same 74 hidden tests. The agent took 4.2 minutes and $0.92, the roadmap 9.5 minutes and $7.72. That is one run each on one project, so it is an indication and not proof. It compared the roadmap, not `stranded run`, which also uses several agents. Choose Stranded when you want the approvals, the checks on every landed commit and independent review, or when the work is too large for one context. The second case has not been measured.

## Prerequisites

- Git, 2.38 or later for roadmaps, with `user.name` and `user.email` configured.
- Node.js 22.21 or later, and npm.
- macOS with `sandbox-exec`, or Linux with [Bubblewrap](https://github.com/containers/bubblewrap) (`bwrap`) and user namespaces enabled.
- For live runs, model credentials and possibly agent CLIs. See [choose a profile](tutorials/run-locally.md#choose-a-profile).

Use Stranded on projects you trust. The sandbox limits writes, but commands can still read your files and use the network. Read the [security policy](../SECURITY.md).

## Install

The package is not published on npm. Install it from a checkout.

```sh
git clone https://github.com/radixia/stranded.git
cd stranded
npm run harness:setup
npm run build
npm pack --pack-destination dist
npm install --global ./dist/stranded-0.1.0.tgz
stranded --version
```

Keep the `./`: without it, npm reads the path as a GitHub repository. If you prefer not to install anything globally, run `node /path/to/stranded/dist/stranded.mjs`.

Instead of building, you can download the archive that [CI](https://github.com/radixia/stranded/actions/workflows/ci.yml) builds for each commit on `main`. It is kept for seven days. Extract it, run `shasum -a 256 -c SHA256SUMS` and install `./stranded-0.1.0.tgz` from that directory.

## Create your first harness

Start with a project that has at least one commit, a clean working tree, an npm lockfile and a passing `npm test`. The starter assumes all of these, and a base branch named `main`. For another branch, change `mainBranch` in `.harness/harness.yaml` after `init`. For other layouts see [modernize an existing codebase](tutorials/modernize-an-existing-codebase.md). If you have no project, [build one from an empty directory](tutorials/create-an-ai-sdlc-factory.md).

Run these commands from the project root.

```sh
stranded init --dry-run
stranded init
npm --prefix .harness ci --ignore-scripts
stranded check
```

`--dry-run` lists the files without writing them. `init` creates only `.harness/`, installs nothing, commits nothing and stops if `.harness` already exists. `check` ends with:

```text
Configuration and sandbox OK: hybrid_default /path/to/project
```

It does not run your checks or contact a model.

Review `.harness/harness.yaml`. The starter runs `npm ci` with install scripts disabled as `setup`, and `npm test` as the three gates. A gate is a list of commands that must pass: one gate for each of the two developer roles and one for the combined result. Make sure Git ignores what these produce, such as `node_modules/`, then commit.

```sh
git add .gitignore .harness
git commit -m "Add the Stranded harness"
```

## See it work without paying

From a directory with an installed harness:

```sh
stranded roadmap demo
```

It builds eight features in a temporary sample project with simulated agents and invented prices. The sandbox, checks and Git are real. It ends like this.

```text
Demo (b12a53b3): complete. Every feature landed
8 of 8 landed
```

The demo uses its own project and checks, so it says nothing about yours. To test your `setup` and gates without a model, use the [rehearsal script](tutorials/run-locally.md#rehearse-your-own-checks).

## Build your first feature

Write a PRD, then approve it in the terminal.

```sh
stranded record new prd "Farewell"
```

The command prints the path of a template in `.project/prds/`. Fill it in, then:

```sh
stranded record approve PRD-0001
git add .project
git commit -m "Approve the farewell PRD"
```

The build reads records from the commit it starts from, so an approval that is not committed does not count. If a choice needs an ADR, see [approve the plan first](../QUICKSTART.md#approve-the-plan-first). Here there is nothing to decide, so pass `--no-adr`.

The shortest path to a live run is the `pure_strands` profile, which needs two API keys and no other agent CLI. Live runs cost money, and `stranded run` has no spending limit.

```sh
read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY
read -rs OPENAI_API_KEY && export OPENAI_API_KEY
stranded run --profile pure_strands --prd PRD-0001 --no-adr "Export farewell(name) from src/farewell.mjs, with a test. Backend owns the function and its test. UI adds a usage section to README.md."
```

A good requirement names the behavior, how to verify it and what each developer role owns. The two roles work at the same time and do not see each other's changes, so give them different files.

Read the proposed specification at the prompt. Answer `y` to approve it. Anything else stops the run. Run this from a terminal: see [what happens without one](tutorials/run-in-the-cloud.md#do-not-run-it-unattended).

If the run stops with an error, look it up in the [troubleshooting table](tutorials/run-locally.md#troubleshooting).

## Review and merge

Before the branch is created, your gates run on the combined result, the [merge judge](../QUICKSTART.md#judge-a-change) examines the change and a verifier reviews it. The run ends with:

```text
Verified local branch stranded/<id> <commit>
```

Your current branch has not moved. If the judge printed `Judge: person`, read the lines it listed. Then inspect the branch, try it and merge it.

```sh
git log --oneline main..stranded/<id>
git diff main...stranded/<id>
git switch stranded/<id>
npm test
git switch main
git merge --ff-only stranded/<id>
```

The diff includes `docs/architecture/current-spec.md`, the specification you approved. Each run overwrites that file. Pushing is up to you.

## Next steps

- [Create an AI SDLC factory](tutorials/create-an-ai-sdlc-factory.md): from an idea to several landed features.
- [Modernize an existing codebase](tutorials/modernize-an-existing-codebase.md).
- [Run locally](tutorials/run-locally.md): profiles, credentials, rehearsal and troubleshooting.
- [Run in the cloud](tutorials/run-in-the-cloud.md): AgentCore or a remote machine.
- [Quickstart](../QUICKSTART.md), the reference.
- [Architecture overview](architecture/OVERVIEW.md): how it works and why.
