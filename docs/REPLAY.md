# Replay a period of a real repository

This is the final check of a roadmap run. Stranded gets a repository as it was at a past date, with one specification per change that followed. When it has built them, the tests from the end of the period run on its result. The target in [PRD-0004](../.project/prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) is that at least 90% of those hidden tests pass.

Three parties take part, and the check means nothing if two of them are the same:

| Party | Holds | Does |
| --- | --- | --- |
| Preparing side | The full repository | Chooses the period, prepares both packages, completes the specifications |
| Builders | The start commit and the specifications | Run the roadmap |
| Scorer | The private key and the sealed tests | Scores the result and passes on totals |

Agents can read the whole disk of the machine they run on. Keep the full repository, the private key and the sealed file off the builders' machines and out of storage their credentials can open.

Preparing and scoring need Linux with bubblewrap.

## 1. Scorer: make a key

```sh
npm --prefix .harness run replay -- keygen owner
```

`owner.key` stays with the scorer. `owner.pub` goes to the preparing side.

## 2. Preparing side: describe the project and prepare

A settings file says what is product code, what judges it, and how one test file runs. This one is for a project with pnpm and vitest:

```yaml
product: ['src/**']
tests: ['**/*.test.ts', '**/__snapshots__/**', 'src/test-utils/**']
config: ['**/package.json', 'pnpm-lock.yaml', '**/tsconfig*.json']
setup:
  - [pnpm, install, --frozen-lockfile, --ignore-scripts]
files: ['src/**/*.test.ts']
run: [npx, vitest, --run, --reporter=json, '--outputFile={results}', '{file}']
format: jest
canary: |
  import { test as strandedTest, expect as strandedExpect } from 'vitest'
  strandedTest('stranded-canary', () => { strandedExpect(1).toBe(2) })
skip: ['^\d+\.\d+\.\d+', '^chore\(deps']
```

For `node --test`, use `--test-reporter={node-reporter}` with `--test-reporter-destination={results}` and `format: jest`. `format: junit` works for reports that name the test file, such as pytest with `-o junit_family=xunit1`. The full list of settings is in [tree.ts](../.harness/src/replay/tree.ts).

```sh
npm --prefix .harness run replay -- prepare --repo ../product --from 2026-01-01 --to 2026-07-01 \
  --settings replay.yaml --key owner.pub --out ../builders --sealed ../product.sealed
```

- **Features.** One per commit on the main branch, so a squashed or merged pull request is one feature. Releases, documentation, test-only changes and changes that were reverted in the period are left out and counted.
- **Dependencies.** A feature depends on each one that last changed a line it replaces, that created or moved a file it touches, or that first declared a name its new code uses.
- **Hidden tests** fail at the start commit and pass at the end commit, every time they are run. **Regression tests** pass at both. Every other test is left out and counted with its reason. Both ends run in the test environment of the end commit.
- **Large features.** The report lists changes of more than 1,000 lines. These are often the merge of a long-lived branch. Split them by hand, or leave them out with `omit`.
- **Builders' folder.** The files of the start commit in a new repository with one commit, plus `docs/replay/roadmap.yaml` and the specifications. It holds no later objects, dates, remote or commit hashes.

The specifications are drafts. They hold the original message, without links and references, the public names and the files a change adds or moves. Lines that quote a hidden test are left out. A person completes each draft without copying from the tests, removes the draft line and commits. `replay -- check ../builders` lists the remaining drafts. A person still approves every specification when the roadmap starts.

The builders' folder has no PRD or ADRs, so the builders start the run with `--skip-planning`. The report of the run says so.

## 3. Optional: rehearse the joining

```sh
npm --prefix .harness run replay -- rehearse --repo ../product --from 2026-01-01 --to 2026-07-01 \
  --settings replay.yaml --public ../builders --out ../rehearsal
```

Set `rehearsal` in the settings to a command that builds the project, or broken code will land. A scripted developer applies each original change through the real engine, with hundreds in progress at once and no model calls. Scoring that result shows how much is lost in ordering and joining the changes alone. Where changes overlap, the script resolves them mechanically, worse than a model would. It is a test of the engine and of the derived dependencies. It is never a score for Stranded.

## 4. Scorer: score

```sh
npm --prefix .harness run replay -- score --sealed product.sealed --key owner.key --repo ../result --rev stranded/roadmap-1234abcd
```

The output is JSON with totals: hidden and regression tests passed, test files without a report, test files with signs of tampering, and how often this sealed file has been scored. It never names a test. If scoring fails, the reason goes only to the file given with `--log`, which can quote hidden tests.

First check the scoring itself: the end commit must score 100%, and the start commit 0% of the hidden and 100% of the regression tests.

## What protects the score, and what does not

- The result's own tests, runner settings, manifests and lock files are deleted and replaced with the sealed ones. A dependency that only the builders added is therefore missing during scoring.
- Each test file runs in its own process, without network, with an empty `/tmp` and without access to the key. An endless loop costs only that file.
- Printed results are ignored. Each test file gets one more test that has to fail. If it passes or is missing, the whole file counts as failed.
- **Code written to cheat can still succeed.** It runs in the same process as the tests, so it could recognise single assertions and leave the extra test alone. Read the result when a score looks surprising.
- **A public repository cannot give a valid score.** Models may have seen its later versions, and a package registry may offer them. Use public repositories to practise only.
- A hidden test can depend on a detail that no specification mentions. The end commit passes it and a correct alternative fails it.
- Repeated scoring is a way to search for the answers. The count of attempts is a plain file next to the sealed one, so it only helps while the scorer's machine is trusted.
