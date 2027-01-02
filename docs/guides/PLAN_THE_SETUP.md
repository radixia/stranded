# Plan the setup

Use this page to decide where Stranded fits in your delivery process, set it up for a project and know its limits. Read the [architecture overview](../architecture/OVERVIEW.md) first, and check the [decision status](../architecture/DECISIONS.md) before you rely on something a record describes.

## Check the fit

| Question | Needed |
| --- | --- |
| Where does the code live? | One Git repository, with `.harness/` at its root and a clean base branch |
| What does it run on? | macOS, or Linux with Bubblewrap and user namespaces. Node.js 22.21 or later, also for projects in other languages |
| Can a fresh checkout be built and tested by commands? | Yes, without a person. `setup` and every gate run in new worktrees |
| Do the checks need Docker? | On Linux the sandbox cannot reach the usual container sockets. Keep such tests in your CI |
| Is the test suite reliable? | Yes. A random failure sends good work back |
| How long do the checks take? | They run several times for each feature, so minutes matter |

## Choose the engine

| | `stranded run` | `stranded roadmap run` |
| --- | --- | --- |
| Use for | One feature split between a backend and a UI role | Several features, with dependencies |
| Coordination | Fixed graph | Event journal and landing queue |
| After a crash | Start again | `stranded roadmap resume` |
| Spending limit | None | `budgetUsd`, required |
| Merge judge | Full | Protected files only |

If one agent can hold the whole task, use one agent. See the [measurements](../BENCHMARK.md#first-results).

## Choose where agents run

| Topology | Code goes to | Choose it when |
| --- | --- | --- |
| Agent CLIs on your machine | The provider of each CLI | Your team already has accounts for them |
| Strands SDK on your machine | Anthropic, OpenAI, Bedrock or Ollama | You want API keys and no extra CLI |
| Remote Linux machine | The same providers | Runs are long, or you want to keep secrets off the machine |
| AgentCore in your AWS account | AWS and Bedrock | Agents need isolation and scale. **It has never run on AWS** |

In all four the controller, Git and the checks stay together on one machine. The [local](../tutorials/run-locally.md) and [cloud](../tutorials/run-in-the-cloud.md) tutorials have the steps.

## Set up a project

1. **Install the harness** and commit it after review: [modernize an existing codebase](../tutorials/modernize-an-existing-codebase.md).
2. **Define the gates** in `.harness/harness.yaml`. The verifier's gate decides, so put the end-to-end tests there.
3. **Protect what judges.** Gate scripts and test settings are found by following the gate commands. Name a file in the command if a script only imports it. For roadmaps, review `protect`.
4. **Write the guardrails,** your design rules, in `.project/guardrails.md`:

   ```markdown
   ### G-001 (required) — Services talk through events
   ```

   The level is `required`, `preferred`, `forbidden` or `ask me`. An ADR that a rule covers can be accepted without you, unless it touches security, data migration, public interfaces or new paid services. Two agents make that judgment, so read a sample.
5. **Rehearse** with [simulated agents](../tutorials/run-locally.md#rehearse-your-own-checks) before paying for a model.
6. **Choose models per role.** Developers in a roadmap can have several routes, from cheap to strong. The architect and the reviewer have one each.

## Fit it into your delivery process

| Your process | Where Stranded connects |
| --- | --- |
| Requirements | PRDs in `.project/prds/`, approved and committed |
| Architecture board | ADRs in `.project/adrs/`. A build stops while a related one is `proposed` |
| Pull requests and CI | Stranded ends at a local branch. Push it and use your usual review and checks |
| Releases | Not covered |

Stranded needs a person at a terminal for approvals, so it does not run inside a CI job.

## Plan for these limits

- One controller on one machine. If the machine is lost, so are the run and its local branches.
- One landing queue. Throughput is at most the batch size divided by the time of one combined check.
- The sandbox limits writes and not reads or network access.
- `init` never updates an existing harness. Compare a newly generated one with yours to upgrade.
- An AgentCore step sends the project on every attempt, with about 75 MB compressed as the limit.

## Extend it

| To change | Edit |
| --- | --- |
| Who agents are and how they work | `.harness/roles/*.md`, or a `roles` folder next to your settings |
| Checks, models, limits | `.harness/harness.yaml` |
| The process itself | `.harness/src/`. It is your copy, and you then maintain the difference |

Contracts, states and failure cases are in the [technical design](../architecture/TECHNICAL_DESIGN.md). Every setting is in the [quickstart](../../QUICKSTART.md#settings).
