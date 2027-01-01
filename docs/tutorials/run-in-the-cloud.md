# Run Stranded in the cloud

Stranded has no deployment command and no hosted service. There are two options, and in both you approve each specification yourself.

1. **[Agent steps in AWS](#run-agent-steps-in-aws-bedrock-agentcore).** The agents run in Bedrock AgentCore. The controller stays on your machine.
2. **[Everything on a remote machine](#run-everything-on-a-remote-linux-machine).** The ordinary CLI on a Linux machine that you reach over SSH.

## Run agent steps in AWS Bedrock AgentCore

**Read this first.**

- **The AgentCore runner has never run on AWS.** It has been tested against workers on the same machine and a simulated service. The CloudFormation template has been checked offline and [never deployed](../AWS_ACCOUNT.md#what-is-not-proven).
- **Use public or sample code only.** Sessions use the `PUBLIC` network mode, so code in a session can reach the internet. The template has no private network yet.
- **Your source code leaves your machine.** A step receives the files committed at `HEAD`.
- **It costs money**, for AgentCore and for the model. The repository has no cost figures for AgentCore.

### What runs where

| In your AWS account | On your machine |
| --- | --- |
| The agent of each step that uses `runner: agentcore` | The controller, Git and all commits |
| Model calls of those steps, on Bedrock | `setup`, gates, the merge judge and other checks |
| Worker image, IAM role, runtime and logs | Approvals, landing and the run journal |

Steps with other runners stay where they were.

A step gets a new session. It receives the committed files, never `.git`, untracked files or environment files. A step that writes returns a patch, which the controller checks before it applies it. Agents in a session have the file tool only: they cannot delete or rename files, run commands or use a custom executable. The limits are about 75 MB for the compressed checkout, 10 MB for a patch and 20 minutes for a step.

### Prepare the account

Use a separate AWS account. You need the AWS CLI and Docker with buildx, and ARM64 emulation on an x86 machine.

Follow [Set up the AWS account](../AWS_ACCOUNT.md). It deploys one CloudFormation template, builds and pushes the worker and turns on a metadata setting that AgentCore requires. Decide first whether the model call may be routed across EU regions, and choose a budget amount.

Run those steps from a **Stranded checkout** at the same version as your CLI. `stranded init` copies the Dockerfile, the policies and the guide into your project, but not the CloudFormation template. To create the resources by hand from your project instead, use `.harness/agentcore/README.md`.

### Permissions

| Identity | Can |
| --- | --- |
| Deployer | An administrator of the new account. Do not run Stranded as this identity |
| Controller, the person or machine that runs Stranded | Run and stop steps on this runtime ([policy](../../.harness/agentcore/controller-policy.json)) |
| Worker role, which code in a session can use | Pull the worker image, write its logs and call the models you listed ([policy](../../.harness/agentcore/execution-policy.json)) |

The controller finds AWS credentials the way the AWS CLI does. No model API key is involved.

### Point the harness at the runtime

Add this to `.harness/harness.yaml`, with the values that the setup printed. Keep your other profiles and add `cloud` under `profiles`.

```yaml
agentcore:
  runtimeArn: arn:aws:bedrock-agentcore:eu-central-1:123456789012:runtime/RUNTIME_ID
  region: eu-central-1
profiles:
  cloud:
    architect: &cloud { runner: agentcore, cli: strands, provider: bedrock, model: eu.anthropic.claude-sonnet-4-6 }
    backend: *cloud
    ui: *cloud
    verifier: *cloud
```

For roadmaps and `plan`, set routes instead.

```yaml
roadmap:
  budgetUsd: 10
  testCheck: [node, --test, '{files}']
  routes:
    architect: &worker
      - { name: cloud, runner: agentcore, cli: strands, provider: bedrock, model: eu.anthropic.claude-sonnet-4-6, cost: 0.5, price: { input: 3, output: 15 } }
    developer: *worker
    reviewer: *worker
```

`cost` and `price` are placeholders. Replace them with your estimate per call and the price of your model in USD per million tokens. Add `maxCost` to stop each call at an amount. The model is an example: use one your account can call in that region.

Commit the change. Then check the configuration, which does not contact AWS, and start with one small feature and no `--merge`.

```sh
stranded check --profile cloud
export AWS_PROFILE=<your-profile>
stranded run --profile cloud --prd PRD-0001 "Describe the feature"
```

### Control the cost

- `budgetUsd` stops a **roadmap** run before a step that would cross it. It counts your estimates and reported tokens, not the AWS bill.
- `stranded run` has **no spending limit**.
- The AWS budget of the template **only sends email**, possibly hours late. It stops nothing.
- [Costs and limits](../../QUICKSTART.md#settings) explains how much a run can exceed `budgetUsd`.

### Clean up

Follow [delete everything](../AWS_ACCOUNT.md#delete-everything): detach the controller policy, delete the stack and look for log groups that remain. The account's data retention setting stays. Usage from the last hours can still appear on the bill.

## Run everything on a remote Linux machine

Use this to keep a run going away from your computer, or to use agent CLIs there. These steps have not been tested as a whole. The Linux sandbox and simulated runs are part of [CI](../../.github/workflows/ci.yml) on Ubuntu 24.04.

### Prepare a dedicated machine

The sandbox limits writes only. Anything an agent or a test runs can read files your user can read and send them over the network. So:

- Use a separate machine that holds only this project, with a separate non-root user.
- Do not attach a cloud role or service account to it. Code on the machine could obtain those credentials.
- Use API keys made for this purpose, with spending limits, and revoke them when you finish.

Install Git, [Node.js](https://nodejs.org/en/download) 22.21 or later, Bubblewrap and `tmux`. On Ubuntu or Debian:

```sh
sudo apt-get update
sudo apt-get install -y git bubblewrap tmux
bwrap --ro-bind / / -- true
```

No output from the last command means the sandbox can start. A `uid map: Permission denied` error means the system restricts user namespaces: see [Contributing](../../CONTRIBUTING.md#verify-locally). Do not work around it by running as root. Set `git config --global user.name` and `user.email`.

### Copy the project and check it

[Install Stranded](../GETTING_STARTED.md#install) on the machine. Clone your project with read-only access if it is hosted. Otherwise send a Git bundle, so that the machine needs no repository credentials.

```sh
# on your computer, in the project
git bundle create project.bundle main
scp project.bundle user@host:

# on the machine
git clone -b main project.bundle project
cd project
npm --prefix .harness ci --ignore-scripts
stranded check
```

Then [rehearse](run-locally.md#rehearse-your-own-checks) before you add credentials. Your checks may behave differently on Linux.

### Run in a persistent terminal

```sh
tmux new -s stranded
read -rs ANTHROPIC_API_KEY && export ANTHROPIC_API_KEY
read -rs OPENAI_API_KEY && export OPENAI_API_KEY
stranded run --profile pure_strands --prd PRD-0001 "Describe the feature"
```

The controller waits at the approval prompt. Detach with `Ctrl-b d` and return with `tmux attach -t stranded`. A roadmap run can also continue after a stop with `stranded roadmap resume` on the same machine.

### Bring back the branch

Nothing is pushed. From your copy of the project:

```sh
git fetch user@host:project stranded/<id>:stranded/<id>
git diff main...stranded/<id>
```

Review it, push it yourself and let your CI check it.

## Do not run it unattended

Builds need a person at each approval, but not every command enforces that. These results come from running the commands with stand-in agents on macOS.

| Command | Input closed, as in many CI jobs | `y` piped in |
| --- | --- | --- |
| `stranded run` | **Exits with status 0**, creates no branch and leaves a temporary worktree | **Approves the specification unread.** With `--merge`, the base branch can move |
| `stranded roadmap run` | Pauses and exits with status 1 | A line sent before the prompt is dropped. **A line sent after it approves unread** |
| `stranded plan` | Refuses | Refuses |
| `stranded record approve` | Refuses | Refuses |

Never pipe an answer into `run` or `roadmap run`, and do not treat a zero exit status from `run` as a build: check for the `Verified local branch` line. In CI, use Stranded's branches as input to your normal checks.
