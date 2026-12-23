# Stranded

[![CI](https://github.com/aletheia/stranded/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/aletheia/stranded/actions/workflows/ci.yml)

Stranded is a CLI that creates a development harness in a Git repository. This repository uses its own [harness](.harness/) to develop the CLI. Its backend and UI agents work on the runtime and command-line experience. Both build and test the CLI. QA repeats the checks on the combined revision and packages it before review.

## Create a harness

From this checkout, using Node.js 22.21 or later and npm, replace `/path/to/project` with an existing project directory.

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

`init` creates only `.harness/` and refuses to overwrite an existing one. The starter assumes an npm project with a lockfile and a root `npm test`. Review the generated README and adapt the checks before committing the harness. See the [quickstart](QUICKSTART.md) for installing the CLI, running a feature and developing Stranded itself.

| Goal | Start here |
| --- | --- |
| Install the harness, select a profile and run the CLI | [Quickstart](QUICKSTART.md) |
| Track milestones and acceptance criteria | [Implementation plan](docs/IMPLEMENTATION_PLAN.md) |
| Create requirements, record decisions and track issues | [Project workflow and templates](docs/PROJECT_WORKFLOW.md) |
| Understand the graph, Git revisions, runners and sandbox | [Technical design](docs/architecture/TECHNICAL_DESIGN.md) |
| Adapt checks to an external project | [npm workspaces example](.harness/examples/npm-workspaces.yaml) |
| Submit changes or report a security concern | [Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) |
| Read the original Italian proposal and historical code samples | [Original proposal](HARNESS.md) |

## First checks

You need Git, npm, Node.js 22.21 or later and a supported write sandbox. Run these commands from the repository root. They require no model credentials.

```sh
npm run harness:setup
npm run harness:check
npm run typecheck
npm test
npm run test:smoke
```

The smoke test runs the real controller with simulated agents in a temporary Stranded checkout. It installs the resulting package, generates a second project’s harness and runs a feature there. It needs access to the npm registry. See the [quickstart](QUICKSTART.md) before running live models.

## GitHub builds

[CI](https://github.com/aletheia/stranded/actions/workflows/ci.yml) checks pushes and pull requests targeting `main` on Linux and macOS. After both pass on `main`, the workflow packages the CLI. Download the artifact for the commit you want, extract it and run `shasum -a 256 -c SHA256SUMS` in the extracted directory. The archive is available for seven days. See [Contributing](CONTRIBUTING.md) to reproduce the build locally.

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
│   ├── hooks/                    File path checks
│   ├── tools/                    File operations for native agents
│   ├── templates/                Starter configuration and README for generated projects
│   ├── examples/                 Configurations for external projects
│   └── tests/                    Unit, integration and smoke tests
└── docs/
    ├── IMPLEMENTATION_PLAN.md    Milestones and acceptance criteria
    ├── PROJECT_WORKFLOW.md       Record contents, naming and status changes
    └── architecture/             Harness design and operational contracts
```

## Running against a project

The [Strands graph](.harness/src/pipeline.ts) starts from a clean branch. The controller records the approved specification in the target project's `docs/architecture/current-spec.md` and creates a temporary worktree for each developer. Once both roles pass their checks, QA integrates the revisions and reviews the resulting commit.

Pass `--merge` to update the base branch as well. The controller permits a fast-forward to the verified commit only if the base is unchanged. Pushing remains a manual step.

The sandbox restricts writes but allows network access and reads of files accessible to the user. Run only trusted projects and commands.
