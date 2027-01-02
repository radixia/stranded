# Create an AI SDLC factory with Stranded

SDLC stands for software development life cycle. Here a "factory" is a repository set up so that every change follows the same path: idea, plan, your approval, build, checks, review and a branch you merge. You will start with an empty directory and end with two features of a small greeting tool.

You need [Stranded installed](../GETTING_STARTED.md#install) and the [prerequisites](../GETTING_STARTED.md#prerequisites). This tutorial uses headless Claude Code for every agent, so install the `claude` CLI and have an `ANTHROPIC_API_KEY`. Everything up to step 3 is free. Planning and building call models and cost money.

For work this small, one agent is cheaper and faster. See [two ways to build](../GETTING_STARTED.md#two-ways-to-build). The project is small so that you can follow each step.

## 1. Create the project

```sh
mkdir greeter
cd greeter
git init -b main
npm init -y
npm pkg set type=module scripts.test="node --test"
mkdir src test
printf 'node_modules/\n' > .gitignore

cat > src/greet.mjs <<'EOF'
export const greet = (name) => `Hello, ${name}!`
EOF

cat > src/cli.mjs <<'EOF'
import { greet } from './greet.mjs'

console.log(greet(process.argv[2] ?? 'world'))
EOF

cat > test/greet.test.mjs <<'EOF'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { greet } from '../src/greet.mjs'

test('greets by name', () => assert.equal(greet('Ada'), 'Hello, Ada!'))
EOF

npm install --package-lock-only
npm test
```

The starter harness needs the lockfile, even with no dependencies.

## 2. Add the harness and set limits

```sh
stranded init
npm --prefix .harness ci --ignore-scripts
stranded check
```

Planning and roadmaps need a spending limit and a cost for every route. A route says how to run one kind of agent. Add this section at the end of `.harness/harness.yaml`.

```yaml
roadmap:
  budgetUsd: 10
  testCheck: [node, --test, '{files}']
  routes:
    architect: [{ runner: headless, cli: claude, model: opus, cost: 0.5 }]
    developer: [{ runner: headless, cli: claude, model: sonnet, cost: 0.2 }]
    reviewer: [{ runner: headless, cli: claude, model: sonnet, cost: 0.2 }]
```

- `cost` is your estimate in USD for one call. The values here are placeholders, not measurements.
- `testCheck` runs a test file that a tester agent wrote. Tester agents write into `tests/`, so your `npm test` must also find tests there. `node --test` does.
- The gates of the starter run `npm test`. The roadmap uses the `backend` gate on each feature and the `verifier` gate on each landing.

Without `maxCost` on the routes, `budgetUsd` is not a hard limit. Read how [costs and limits](../../QUICKSTART.md#settings) work before a large run, and set a limit with your provider.

Commit the harness.

```sh
git add -A
git commit -m "Start greeter with a Stranded harness"
```

## 3. Check the factory for free

```sh
stranded roadmap demo
```

The demo shows how features are built and landed, on its own sample project. To check your own project, save the [rehearsal script](run-locally.md#rehearse-your-own-checks) and run it.

```sh
sh ~/stranded-rehearse.sh stranded run --skip-planning "Rehearsal"
```

Approve with `y`. A `Verified local branch` line means your setup and gates work in fresh worktrees. Delete that branch with `git branch -D`.

## 4. From idea to approved plan

```sh
read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY
stranded plan "Let the greeter say goodbye"
```

`plan` needs a terminal. It goes through these steps.

1. **PRD.** The architect asks one question at a time, with a recommendation. Enter accepts it, `/write` writes the PRD now. Then you approve the PRD: `y` approves, Enter stops, and any other text asks for a change.
2. **Guardrails.** Your design rules. Describe your principles, or press Enter to decide everything yourself.
3. **Decisions.** Agents write the ADRs that are needed. You accept each one that your guardrails do not cover.
4. **Features.** You approve the list, with the dependencies between features.

Stop at any question and continue with `stranded plan resume`. With stand-in agents in place of models, the end of a session looks like this. Your questions, records and features will differ.

```text
--- farewell: Add farewell
From R1
Export farewell(name) from src/farewell.mjs, returning "Goodbye, NAME!".

--- bye-option: Add the --bye option
From R2, ADR-0001. After farewell
src/cli.mjs --bye NAME prints farewell(NAME).
Approve this list of 2 features?
[y] yes   [Enter] stop here for now   or write what to change: y

Plan 9a13afa9 is complete. Agents cost $2.50, in part estimated if a runner reports no cost.
1 of 1 decisions needed you.
Commit .project, then build with: stranded roadmap run .project/roadmaps/PRD-0001.yaml
```

Read the files under `.project/`, then commit them.

```sh
git add .project
git commit -m "Approve the goodbye plan"
```

You can also write the records and the roadmap file yourself, with `stranded record` and the [roadmap format](../../QUICKSTART.md#write-the-file).

## 5. Build

```sh
stranded roadmap run .project/roadmaps/PRD-0001.yaml
```

The controller first runs setup and your checks on the starting commit. Then it writes each specification and asks you to approve it. Only `y` approves. Approved features start while you read the next one.

For each feature, a developer writes the code and other agents write its tests. Acceptance tests stay hidden from the developer until the roadmap has landed. Each feature is checked and reviewed, and every landed commit is checked again. A run with stand-in agents printed this.

```text
Checks pass on the starting commit (1 s)
...
· farewell: acceptance-tester wrote 1 files that its developer does not see
· farewell is ready to land
✓ farewell  [1/2]
· bye-option: acceptance-tester wrote 1 files that its developer does not see
· bye-option is ready to land
✓ bye-option  [2/2]

Say goodbye (8f2a9cbe): complete. Every feature landed
2 of 2 landed
```

`bye-option` uses `farewell`, so it waited for it. `stranded roadmap status` shows the report again, with time and cost.

For a single feature, use `run` instead of a roadmap. It needs no roadmap section, but it has no spending limit. These options make every role of the starter profile use Claude.

```sh
stranded run --arch-runner headless --ui-cli claude --ui-model sonnet --prd PRD-0001 "Add farewell(name) in src/farewell.mjs, with a test. UI does nothing."
```

## 6. Review and merge

Use the branch name from your report.

```sh
git log --oneline --first-parent main..stranded/roadmap-<id>
git diff main...stranded/roadmap-<id>
git switch stranded/roadmap-<id>
npm test
node src/cli.mjs --bye Ada
git switch main
git merge --ff-only stranded/roadmap-<id>
```

The log shows one landing per feature and a last commit that adds the tests that were hidden from developers. Read the notes of reviewers in the report, and read test changes as carefully as code.

## 7. Keep the factory running

- **A feature failed.** The report says why. `stranded roadmap resume RUN --retry ID` gives it new attempts.
- **A run stopped.** `stranded roadmap resume` continues it.
- **Change the gates yourself.** Agents cannot change the files your checks run, package scripts, `.harness/`, CI files or approved records. Commit those changes before the run that depends on them.
- **Set guardrails** once you know your design rules, so that routine decisions no longer reach you. Read a sample of the ADRs accepted without you.
- **Tune** agents, routes and limits with the [roadmap settings](../../QUICKSTART.md#settings). Each extra reviewer role adds paid calls.
- **Run your own CI** on the pushed branch. Stranded does not replace it, deploy or manage a backlog.

Roadmap runs are new. With real models they have built only small projects, and the [quickstart lists what is not proven](../../QUICKSTART.md#what-is-not-proven-yet). Start with a few small features and no `--merge`.
