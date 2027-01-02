# Build features with Stranded

Use this page to get from nothing to a first reviewed branch, and to know what to do when a run stops.

## What happens in a run

You describe a feature. An architect agent writes a specification and you approve or reject it. Agents write the code in separate worktrees. Your tests run, another agent reviews the combined commit and you get a local branch. You read it, try it and merge it.

Your branch does not move unless you pass `--merge`, and nothing is pushed.

## Your first hour

1. **[Install](../GETTING_STARTED.md#install)** Stranded from a checkout.
2. **Add it to a project** with a clean working tree, a lockfile and a passing `npm test`. For other projects, [adapt the gates](../tutorials/modernize-an-existing-codebase.md#3-adapt-the-branch-setup-and-gates).

   ```sh
   stranded init
   npm --prefix .harness ci --ignore-scripts
   stranded check
   ```

3. **Watch a free demo** with simulated agents:

   ```sh
   stranded roadmap demo
   ```

4. **Build one small feature.** Follow [build your first feature](../GETTING_STARTED.md#build-your-first-feature). This calls paid models, and `stranded run` has no spending limit.
5. **Review the branch** as you would a colleague's pull request:

   ```sh
   git diff main...stranded/<id>
   ```

## Everyday commands

| You want to | Command |
| --- | --- |
| Turn an idea into an approved plan | `stranded plan "idea"` |
| Write and approve a requirement | `stranded record new prd "Title"`, then `stranded record approve PRD-0001` |
| Build one feature | `stranded run --prd PRD-0001 "feature"` |
| Make a small fix without records | `stranded run --skip-planning "fix"` |
| Build several features | `stranded roadmap run roadmap.yaml` |
| See or continue a roadmap | `stranded roadmap status`, `stranded roadmap resume` |
| Judge a commit you or any agent made | `stranded judge --base COMMIT --candidate COMMIT` |

Commit approved records: a build reads them from the commit it starts from.

## Write requirements that work

Name the behavior, how to check it and who owns which files:

> Export `farewell(name)` from `src/farewell.mjs`, with a test. Backend owns the function and its test. UI adds a usage section to README.md.

The backend and UI roles work at the same time and do not see each other's changes. Give them different files.

## When it stops

| You see | Meaning | Do |
| --- | --- | --- |
| `needs a terminal` | Input was piped or closed | Run it yourself in a terminal |
| `The plan is not approved yet:` | A record is missing, not approved or not committed | Approve and commit it |
| `Judge: person` | The change touches something no test notices, or a dependency | Read the listed lines. The branch exists |
| `Judge: block` | The change touches a file that judges it, or fails the approved gates | Make changes to gates by hand, in a separate commit |
| A roadmap is `paused` | It needs an answer, a higher limit or a repair | Read the reason, then `stranded roadmap resume` |

The [troubleshooting table](../tutorials/run-locally.md#troubleshooting) has more.

## Stay safe

- Run it on code you trust. Agents can read your files and use the network.
- Keep keys in `.harness/.env`, which Git ignores, or in your shell. Never put them in a prompt.
- Do not delete lock files or worktrees while a run is active.

## Find your way in the code

| Look for | In |
| --- | --- |
| Commands | [`src/cli.mjs`](../../src/cli.mjs), [`.harness/pipeline.ts`](../../.harness/pipeline.ts) |
| The graph of `stranded run` | [`.harness/src/pipeline.ts`](../../.harness/src/pipeline.ts) |
| Roadmap runs | [`.harness/src/roadmap/`](../../.harness/src/roadmap/), starting with `engine.ts` |
| How agents are started | [`.harness/src/runner.ts`](../../.harness/src/runner.ts) |
| The merge judge | [`.harness/src/judge.ts`](../../.harness/src/judge.ts) |

To work on Stranded itself, read [Contributing](../../CONTRIBUTING.md). For the reasons behind the design, read the [architecture overview](../architecture/OVERVIEW.md).
