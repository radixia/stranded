---
id: "ADR-0007"
status: proposed
created: "2026-12-29"
decision_date: null
decision_makers: []
supersedes: []
superseded_by: null
related: [PRD-0004, ADR-0006]
---

# ADR-0007 — Run cloud steps on Bedrock AgentCore behind the runner interface

## Context and decision drivers

[PRD-0004](../prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) proposes at least 200 agents at the peak. One machine is unlikely to run that many. The same roadmap must also run on own machines, changing only the settings file. All current runners are local and work directly in a worktree.

The drivers, most important first:

1. A cloud worker cannot change what lands. It runs model output and code from the repository, so it is untrusted.
2. Each step is isolated from the others and leaves nothing behind.
3. Moving a step to the cloud changes no roadmap, spec or check.
4. Two hundred or more steps can run at once, each for up to an hour.
5. There is little infrastructure to build, and it costs nothing when idle.

## Options considered

Quotas are AWS defaults, read on 2026-12-29. Many can be raised on request, and new accounts may start lower.

| Option | Benefits | Costs and risks |
| --- | --- | --- |
| Local runners only | Works now. Code stays on the machine | Limited by one machine. Workers can read files the user can read |
| [AgentCore Runtime](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/bedrock-agentcore-limits.html) | A separate microVM for each session. 2,500 active sessions per account in most regions and 25 new ones per second. Jobs up to 8 hours. [CPU is not billed while waiting for a model](https://aws.amazon.com/bedrock/agentcore/pricing/) | Synchronous requests stop at 15 minutes. 2 vCPU and 8 GB by default. A service to learn, and tied to AWS |
| [Fargate](https://docs.aws.amazon.com/general/latest/gr/ecs-service.html) | Standard containers, easier to move elsewhere | A default quota of 6 vCPU, so 200 workers need an increase. We would build the job queue, results and cleanup |
| [Lambda functions](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html) | 1,000 concurrent executions by default | Stops at 30 minutes. Synchronous payloads are limited to 6 MB |
| [Lambda MicroVMs](https://docs.aws.amazon.com/lambda/latest/dg/gettingstarted-limits.html#microvms-quotas) | One microVM per step, up to 8 hours. The closest alternative | We would build the agent endpoint, sessions and results. 5 new microVMs per second |
| [CodeBuild](https://docs.aws.amazon.com/codebuild/latest/userguide/limits.html) | Made for checkouts and builds, up to 36 hours | Listed defaults are 0 or 1 concurrent build for each compute type, and up to 20 for some |
| Self-hosted runners | Full control, and any provider | We would patch, scale, isolate and clean up machines ourselves |

## Decision and rationale

Propose AgentCore Runtime on microVMs, as one more runner called `agentcore`. It runs the same Strands agent as the local `strands` runner, inside a container. Local runners remain the default, and nothing outside the runner knows where a step ran.

AgentCore fits best because isolation, sessions and scaling come with the service, and an agent spends much of its time waiting for a model. The runner interface limits the commitment: a Fargate or Lambda MicroVM runner could replace it without changing the coordinator.

**Trust boundary.** The worker proposes and the controller decides.

| Cloud worker | Controller |
| --- | --- |
| Receives the prompt and the project files at one commit | Chooses the commit and which files to send |
| Has no Git history, Git hosting credentials or way to reach the controller's repository | Owns every worktree, commit and branch |
| Edits files and may run tests to guide itself | Runs setup and every check again. Ignores the worker's own results |
| Returns a patch or an answer, with token usage | Treats all of it as untrusted input. Applies the patch in a clean worktree and commits it with hooks disabled |

The controller refuses a patch that is too large, does not apply, writes outside the project, touches `.git`, passes through a symlink or changes a protected file. A worker that is lost, late or duplicated can waste money but cannot change a branch.

**Running a step.** Use a new session for every attempt. Do not depend on one synchronous request, because a step can last longer than 15 minutes. Either [start the work and collect the result later](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-long-run.html), or stream it, which allows 60 minutes. Requests and responses can be up to 100 MB. Refuse a larger project with a clear error instead of adding storage now.

**Credentials.** Any code in the microVM [can read the runtime's role credentials](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-security-best-practices.html). Limit that role to the chosen models and its own logs. Give it no access to storage, secrets or other runtimes. Use a separate AWS account with a budget alarm.

**Region and data.** AgentCore is off until the project owner allows it for a project and names a region. Runtime is [available in Frankfurt, Ireland, Paris and four other EU or UK regions](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/agentcore-regions.html) among others. Two Bedrock settings matter as much as the region:

- A geographic inference profile keeps requests in the EU, while a [global profile can send them to any commercial region](https://docs.aws.amazon.com/bedrock/latest/userguide/cross-region-inference.html).
- [Retention mode `none`](https://docs.aws.amazon.com/bedrock/latest/userguide/data-retention.html) stops Bedrock from storing prompts and answers, except content flagged as suspected child abuse material. Some models require retention and are unavailable in this mode.

**Network.** A worker with open internet access could be tricked by a file or dependency into sending source code elsewhere. Restrict outbound access before using private code. AWS documents a private network with no internet path, and [Strands Box](https://docs.aws.amazon.com/bedrock-agentcore/latest/devguide/runtime-get-started-box.html), which allows only listed hosts and is still in preview. Package installation then needs an allowed registry.

## Consequences

- The controller's machine becomes the limit. It applies every patch and runs every check, so it sets how many steps can finish at once. If that becomes the bottleneck, checks need their own clean cloud sessions, separate from any agent. That is a later decision.
- Compute is a small part of the cost at full scale. A session using all of its 2 vCPU and 8 GB costs about $0.39 per hour at the listed ARM rates, so 200 sessions for 24 hours cost at most about $1,900. Model tokens are extra and probably larger.
- A step sends the project files again on every attempt, so large repositories will be slower.
- The container must be built, stored and updated with the controller. The controller should refuse a worker built for a different version.
- A cloud step is harder to watch and debug than a local one. Logs in AWS may contain source code and need a retention limit.
- Claude Code, Codex and Herdr steps remain local. Only the Strands agent runs in AgentCore.

## Verification and review

Without an AWS account:

- Test the runner against a local stand-in for the service: success, timeout, lost connection, duplicate answer and throttling.
- Run the container locally and complete one step with a simulated model.
- Send hostile patches: parent paths, `.git`, symlinks, protected files and oversized content.
- Run one roadmap with the local runner and with the stand-in, changing only the settings file.

With an AWS account, after the owner sets a spending limit:

- Run one step, then 10, then 200, and compare the bill with the recorded usage.
- From inside a session, try to use the role for anything except the chosen models, and to reach a host that is not allowed.

**Checked on 2026-12-29, in documentation only:** quotas, session isolation, regions, list prices, data retention and network options at the links above.

**Not checked:**

- anything in a real AWS account, including start time, throughput and actual quotas;
- whether the Linux write sandbox (`bwrap`) works inside an AgentCore microVM;
- which models are available in each EU region, and their token limits at 200 concurrent agents;
- whether prices differ by region;
- whether Strands Box supports a TypeScript agent. The AWS guide uses a Python project.

Revisit this decision if:

- the sandbox or restricted network cannot be made to work in AgentCore;
- a step regularly needs more than 8 hours, or more than 8 vCPU and 32 GB;
- the cost per accepted change is higher than on own machines for the same roadmap;
- the owner needs a provider other than AWS.
