# Evaluate Stranded

Use this page to decide whether to try Stranded, on what work and with which limits. It takes about five minutes.

## What you would be adopting

An open source (Apache 2.0) CLI that puts a development process for coding agents in a Git repository. People approve requirements, decisions and specifications. Agents build. Your own checks run on the exact commit that a separate agent reviews. The result is a local branch that a person merges.

What you gain is control and a record: builds start from approved, versioned decisions unless someone passes `--skip-planning`, and changes to the files that Stranded recognizes as checks are refused. Speed and cost savings are **not** proven.

## When it fits

| Good candidate | Poor candidate |
| --- | --- |
| A repository with reliable automated tests | Few tests, or tests that fail at random |
| Work that needs approval and traceability | Small changes one agent finishes in minutes |
| A list of features with clear boundaries | Exploratory work with no clear specification |
| Code you trust | Unknown code on a machine with secrets |

The quality of your tests sets the ceiling. Stranded enforces the checks you have. It does not make weak ones strong.

## What the evidence says

- On [six small features](../BENCHMARK.md#first-results), a roadmap run and one agent passed the same 74 hidden tests. The roadmap took 9.5 minutes and $7.72, the agent 4.2 minutes and $0.92. This is one run each.
- The case for a roadmap, work too large for one agent, has not been measured.
- Paid roadmap runs have had at most nine features. Larger ones used simulated agents.
- The AWS runner has never run on AWS.

Treat Stranded as an early project to pilot, and not yet as a standard for all teams.

## Risks and who holds them

| Risk | What limits it | What remains yours |
| --- | --- | --- |
| Agents approve their own work | Separate roles, protected gates, approval at a terminal | Reading what you approve |
| Cost | A roadmap needs a spending limit and estimates calls before they start | `stranded run` has **no** limit, and a roadmap can go somewhat over its own. Only a limit at the provider is hard |
| Source code leaves the company | Every model call sends code to the provider you choose. Ollama is supported for local models, tested against a stand-in only | Contract, region and retention settings |
| Access to local files | The sandbox limits writes | Agents can read files and use the network. Use a machine without secrets |
| Dependence on one vendor | Roles can use Anthropic, OpenAI, Bedrock or Ollama, and different agent CLIs | Testing the alternative before you need it |
| Dependence on Stranded | The harness is source code in your repository, and results are ordinary Git branches | Upgrades are merged by hand. There are no supported older releases |

## Run a pilot

1. **Choose** one trusted repository with good tests and a team of two or three people.
2. **Measure first.** Count accepted changes per person for the previous four weeks with the [throughput guide](../MEASURE_THROUGHPUT.md). It runs from a Stranded checkout.
3. **Start free.** Run the demo and the [rehearsal](../tutorials/run-locally.md#rehearse-your-own-checks). They use no model.
4. **Build three to five small features,** with a provider limit and without `--merge`. Give similar work to a single agent, so that you have a comparison.
5. **Record** cost per accepted change, human minutes for approval and review, defects found after the merge, and runs that stopped.
6. **Decide** after four weeks.

Agree beforehand on what ends the pilot. For example: review takes longer than before, cost per accepted change is above your limit, or a defect gets through that your existing process would have caught.

## Decisions to make before the first paid run

- Who may approve a specification, and who reviews the branch?
- Which providers and regions may receive the code?
- What is the monthly limit, and who gets the alarm?
- Which repositories are excluded?

Next: [plan the setup](PLAN_THE_SETUP.md). The reasons behind the design are in the [architecture overview](../architecture/OVERVIEW.md), and the [decision status](../architecture/DECISIONS.md) shows what is built and what is only decided.
