<img src="docs/assets/stranded-icon.svg" alt="Stranded icon: a palm tree on a small island, drawn with square pixels" width="96" height="96">

# Stranded

[![CI](https://github.com/radixia/stranded/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/radixia/stranded/actions/workflows/ci.yml)

Stranded is an open source CLI that puts a development harness for coding agents in your Git repository. You approve what will be built, agents build it in separate worktrees, your own checks run on the combined result and a separate agent reviews that commit. You get a local branch to review and merge. Nothing is pushed.

The harness is code, YAML and Markdown in `.harness/`. You review it, commit it and change it like the rest of your project. The documentation is at [stranded.radixia.ai](https://stranded.radixia.ai).

This repository uses its own [harness](.harness/) to develop the CLI. Its backend and UI agents work on the runtime and the command-line behavior. Both build and test the CLI. QA repeats the checks on the combined revision and packages it before review.

## Where to start

- [Getting started](docs/GETTING_STARTED.md): install the CLI, create a harness and build a first feature.
- [Evaluate Stranded](docs/guides/EVALUATE.md): when it fits, the evidence, the risks and a pilot.
- [Plan the setup](docs/guides/PLAN_THE_SETUP.md): requirements, topologies, setup and limits.
- [Build features](docs/guides/BUILD_FEATURES.md): first hour, everyday commands and what to do when a run stops.
- [Run locally](docs/tutorials/run-locally.md): profiles, credentials, a rehearsal without a model and troubleshooting.

The [architecture overview](docs/architecture/OVERVIEW.md) explains how Stranded works and why it is built this way. The [decision status](docs/architecture/DECISIONS.md) shows which architecture decisions are open, built or superseded.

## Create a harness

Run these commands from this checkout, with Node.js 22.21 or later and npm. Replace `/path/to/project` with an existing project directory.

```sh
npm run harness:setup
npm run build
cli="$PWD/dist/stranded.mjs"
"$cli" init /path/to/project --dry-run
"$cli" init /path/to/project
cd /path/to/project
npm --prefix .harness ci --ignore-scripts
"$cli" check
```

`init` creates only `.harness/` and refuses to overwrite an existing one. The starter assumes an npm project with a lockfile and a root `npm test`. Review the generated README and adapt the checks before committing the harness. [Getting started](docs/GETTING_STARTED.md) goes on from here to a first feature. The [quickstart](QUICKSTART.md) is the reference for every command and setting, and for developing Stranded itself.

## All documentation

| Goal | Start here |
| --- | --- |
| Learn Stranded with worked examples | [Getting started](docs/GETTING_STARTED.md) |
| Start a new project with an AI SDLC factory | [Factory tutorial](docs/tutorials/create-an-ai-sdlc-factory.md) |
| Adopt the harness in existing code and modernize it | [Modernization tutorial](docs/tutorials/modernize-an-existing-codebase.md) |
| Run on your computer or in the cloud | [Run locally](docs/tutorials/run-locally.md) · [Run in the cloud](docs/tutorials/run-in-the-cloud.md) |
| Install the harness, select a profile and run the CLI | [Quickstart](QUICKSTART.md) |
| Build a list of approved features in one run | [Roadmap guide](QUICKSTART.md#build-a-roadmap) · [Example file](docs/examples/roadmap.yaml) |
| Run agent steps in AWS | [AgentCore guide](.harness/agentcore/README.md) |
| Prepare the AWS account | [AWS account](docs/AWS_ACCOUNT.md) |
| Replay a period of a real repository and score the result | [Replay guide](docs/REPLAY.md) |
| Compare accepted changes per person before and after | [Throughput guide](docs/MEASURE_THROUGHPUT.md) |
| Compare the roadmap engine with one single agent | [Benchmark guide](docs/BENCHMARK.md) |
| Track milestones and acceptance criteria | [Implementation plan](docs/IMPLEMENTATION_PLAN.md) |
| Create requirements, record decisions and track issues | [Project workflow and templates](docs/PROJECT_WORKFLOW.md) |
| Understand the graph, Git revisions, runners and sandbox | [Technical design](docs/architecture/TECHNICAL_DESIGN.md) |
| Adapt checks to an external project | [npm workspaces example](.harness/examples/npm-workspaces.yaml) |
| Submit changes or report a security concern | [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) |
| Read the original Italian proposal and historical code samples | [Original proposal](HARNESS.md) |

## First checks

You need Git, npm, Node.js 22.21 or later and a supported write sandbox: `sandbox-exec` on macOS, or `bwrap` on Linux with user namespaces enabled. Run these commands from the repository root. They require no model credentials.

```sh
npm run harness:setup
npm run harness:check
npm run typecheck
npm test
npm run test:smoke
```

The smoke test runs the real controller with simulated agents in a temporary Stranded checkout. It installs the resulting package, generates a second project’s harness and runs a feature there. It needs access to the npm registry. See the [quickstart](QUICKSTART.md) before running live models.

## GitHub builds

[CI](https://github.com/radixia/stranded/actions/workflows/ci.yml) checks pushes and pull requests targeting `main` on Linux and macOS. After both pass on `main`, the workflow packages the CLI. Download the artifact for the commit you want, extract it and run `shasum -a 256 -c SHA256SUMS` in the extracted directory. The archive is available for seven days. See [Contributing](CONTRIBUTING.md) to reproduce the build locally.

## Repository layout

```text
stranded/
├── package.json                  Commands available from the root
├── .project/
│   ├── adrs/                     Architecture decision records
│   ├── prds/                     Product requirements documents
│   ├── issues/                   todo/ → in-progress/ → done/
│   └── templates/                Markdown templates for all three record types
├── src/cli.mjs                   Public init, check and run commands
├── scripts/                      Build, project records and tests
├── dist/                         Generated executable and local package (ignored)
├── .harness/
│   ├── package.json              Private package with its own lockfile
│   ├── pipeline.ts               Controller entry point
│   ├── harness.yaml              Profiles and checks for Stranded
│   ├── .env.example              Environment variable names
│   ├── start-herdr.sh            Interactive session launcher
│   ├── src/                      Graph, configuration, runners, processes and Git
│   │   ├── roadmap/              Roadmap runs, their journal and the landing queue
│   │   └── agentcore/            Client and worker for steps in AWS
│   ├── agentcore/                Worker image, AWS policies and deployment guide
│   ├── hooks/                    File path checks
│   ├── tools/                    File operations for native agents
│   ├── templates/                Starter configuration and README for generated projects
│   ├── examples/                 Configurations for external projects
│   └── tests/                    Unit, integration and smoke tests
└── docs/
    ├── IMPLEMENTATION_PLAN.md    Milestones and acceptance criteria
    ├── PROJECT_WORKFLOW.md       Record contents, naming and status changes
    ├── guides/                   Evaluate, plan the setup and build features
    ├── tutorials/                Step-by-step tutorials
    ├── examples/                 An example roadmap file
    ├── assets/                   Project icon
    └── architecture/             Overview, status of the decisions and technical design
```

## Running against a project

`stranded run` builds one feature. Its [graph](.harness/src/pipeline.ts), made with the [Strands Agents](https://strandsagents.com/) SDK, starts from a clean branch. The controller records the approved specification in the target project's `docs/architecture/current-spec.md` and creates a temporary worktree for each developer. Once both roles pass their checks, QA integrates the revisions and reviews the resulting commit.

Pass `--merge` to update the base branch as well. Runs on the same repository take turns to land. If the base has moved, the controller merges the verified commit onto the new base, repeats setup, checks and review on that exact commit, and then fast-forwards. It tries this up to five times. If it cannot land, the base stays as it is and the verified branch remains. Pushing remains a manual step.

## Building a roadmap

`stranded roadmap run roadmap.yaml` builds a list of features in one run. You approve every specification. Features that do not depend on each other are built at the same time, then land in batches on a local branch, `stranded/roadmap-<id>`. Every commit that lands has passed the checks and a review in a fresh checkout. A stopped run continues with `stranded roadmap resume`. With `--merge`, the base branch moves once, at the end, if every feature has landed.

After a build, try it without any model call:

```sh
node dist/stranded.mjs roadmap demo
```

The [roadmap guide](QUICKSTART.md#build-a-roadmap) covers the file, the commands and the settings. Roadmap runs are new and [outside the first release](docs/IMPLEMENTATION_PLAN.md#release-policy). [PRD-0004](.project/prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) defines them. They have been tested with simulated agents on Linux and macOS. Runs with real models have been small: three so far, with at most nine features. They have not run on real AWS as a whole, and give no figures for speed, quality or cost at scale.

The sandbox restricts writes but allows network access and reads of files accessible to the user. Run only trusted projects and commands.

## License

Stranded is open source under the [Apache License 2.0](LICENSE). You may use, change and share it, also in commercial work, under the terms of that license. Contributions are welcome and come under the same license: start with [Contributing](CONTRIBUTING.md).
