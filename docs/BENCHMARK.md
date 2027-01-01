# Compare the roadmap engine with one agent

A development tool. It gives the same small project and the same specifications to the roadmap engine and to one single agent, and measures both. It is not part of the installed package. Real runs call real models and cost money.

## Input

```text
INPUT/base/                  Git repository with a main branch, where npm test passes
INPUT/features/roadmap.json  [{ id, title, requirement, spec, dependsOn }], spec is a file in features/
INPUT/hidden/score.mjs       score.mjs APP_DIR prints { features: { ID: { passed, total } }, passed, total } and exits with 0
```

Every run clones `base` into its own output folder and commits the specifications there. The input is never changed.

## Run

```sh
npm --prefix .harness run benchmark -- stranded --input INPUT --out runs/stranded-1 \
  --model MODEL --price-input N --price-output N --budget 20 --minutes 120 --agents 4
npm --prefix .harness run benchmark -- single --input INPUT --out runs/single-1 \
  --model MODEL --price-input N --price-output N --budget 20 --minutes 120 --follow-ups 3
npm --prefix .harness run benchmark -- report --out runs/report runs/stranded-1 runs/single-1
```

The agent is headless Codex unless `--cli` names another one. Prices are in USD per million tokens. `--help` lists every option. Run one benchmark at a time: they would slow each other down, and a run hides only the results of runs that already exist.

- `stranded` runs the engine. The specifications are ready, so no architect is called, and the script approves them by itself. Developers write their own tests, unless `--separate-testers` is given.
- `single` asks one agent for all features in dependency order, with tests, and commits its work. While `npm test` fails, it gets up to `--follow-ups` more calls with the log. All of them count.
- `report` writes `report.json` and `report.md`. It warns when the runs had different conditions.

Each run writes `result.json` in its output folder, also when it fails or reaches a limit. Ctrl+C stops the agents and still measures what there is. A second Ctrl+C ends at once.

## What is hidden

Neither an agent nor a check of its code can read the input folder, with `hidden/` and any `reference/`, or the results of earlier runs. The write sandbox denies it. Name other copies of these files with `--hide`. The hidden score runs once, after the build, in the sandbox and on a clean copy of the final commit.

## Read the numbers with care

- **Few runs say little.** Models vary. Repeat both modes, and compare only runs with the same model, machine and start commit.
- **Cost.** `reported` comes from the runner and `computed` from tokens and your prices. If one call has no usage, the cost is `unknown`. A computed cost counts cached input at a tenth of the input price, which can differ from the price list.
- **Tokens.** Some runners cannot tell cached input apart. It is then part of the input.
- **Spending limit.** One agent is only checked between its calls, so a call can go over the limit. While costs are unknown, `--call-cost` is counted for each call.
- **No 15-minute limit.** Agent calls may last until the time limit of the run in both modes, unlike in a normal roadmap run.
- **Time limit.** Agents end at the limit. A check that is already running may finish first. Final `npm test` and scoring are not part of the wall-clock time.
- **Different work.** Stranded also pays for reviews. The single agent has none, and nobody checks its features one by one. `Features landed` therefore exists for Stranded only: compare the hidden scores.
- **Specifications.** Writing and approving them is not measured, for either side.
- **Effort.** The result says when the runner does not pass `--effort` on. That is so for Codex at the moment.

## First results

31 December 2026. Six small features of a web app without dependencies, 74 hidden tests, `gpt-6.3-astra` through Codex on an Apple M4 Max. One run each, so this is a first indication only. Cost is the list price, recalculated from tokens with the real rate for cached input.

| | Roadmap, first run | Roadmap, reviews repaired | One agent |
| --- | --- | --- | --- |
| Hidden tests passed | 62 | 74 | 74 |
| Features landed | 5 of 6 | 6 of 6 | one delivery |
| Time | 15.9 min | 9.5 min | 4.2 min |
| Model calls | 39 | 26 | 1 |
| Cost | $11.67 | $7.72 | $0.92 |

- **Small work suits one agent.** It fits in one context, and splitting it only adds joining and reviewing.
- **Reviews cost more than building,** with 16 of 26 calls in the second run.
- **The first run lost a feature to contradictory reviews.** Nothing was refused in the second, so the repaired handling of refusals has been seen in tests only.
- **Not measured:** work too large for one agent, which is what a roadmap is for, and faults outside the specification. Reviewers found some that the hidden tests do not cover.
- The machine was busier during the first run (load 10 to 28) than during the others (at most about 13).
