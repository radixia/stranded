# Run steps in AWS Bedrock AgentCore

The `agentcore` runner sends a step to the same Strands agent that the `strands` runner uses, running in an AgentCore session in your AWS account. The controller stays on your machine: it commits, runs every check and owns Git. Running steps costs money for both AgentCore and the model.

## Settings

Add your runtime once in `harness.yaml`, then choose the runner for each step:

```yaml
agentcore:
  runtimeArn: arn:aws:bedrock-agentcore:REGION:ACCOUNT_ID:runtime/RUNTIME_ID
  region: REGION
  # qualifier: prod                  # optional endpoint name, DEFAULT if left out
  # endpoint: http://127.0.0.1:8080  # optional local worker instead of AWS
profiles:
  cloud:
    backend: { runner: agentcore, cli: strands, provider: bedrock, model: eu.anthropic.claude-sonnet-4-6 }
```

Use a model or inference profile ID that your account can call in that region. To run the same step on your own machine, change `runner` to `strands`. The controller finds AWS credentials the way the AWS CLI does (profile, SSO or environment). No model API key is involved.

## What is sent and what comes back

- The controller sends the files committed at `HEAD`, the prompt, the model name and whether the step may write. It never sends `.git`, untracked files or environment files, even committed ones.
- Each step gets a new session. The worker accepts one job, and the controller stops the session when the step ends, fails, times out (20 minutes) or is interrupted. A worker that hears nothing for 3 minutes cancels its job.
- A step that may write returns a patch of up to 10 MB. The controller refuses changes to links, submodules, `.git`, environment files, ignored files or anything outside the checkout. A read-only step that returns a patch fails.
- Throttling and connection faults are retried up to 5 times with the same job ID, so the work is not done twice.

AgentCore accepts 100 MB per request. That leaves about 75 MB for the compressed checkout. A larger one fails with a clear message: run that step locally.

## What contains the agent

Each AgentCore session has its own microVM, and that is the boundary there: the write sandbox used on your machine may not work inside it. The agent gets only the file tool, which refuses paths outside the checkout. Custom harness commands are not available. The image contains a marker file that tells the worker this. Without the marker, the worker listens on this machine only and will not start unless the local write sandbox works.

Code in a session can use the runtime's IAM role. `execution-policy.json` lets it pull this image, write its logs and call the models you name, nothing else. Logs hold job IDs, timings and results such as `done`, never prompts, code or error text.

## Deploy

The shorter way is the CloudFormation template next to this file, `account.yaml`. It creates the role, the repository, the runtime, the controller policy and a budget alarm. Follow [Set up the AWS account](https://github.com/radixia/stranded/blob/main/docs/AWS_ACCOUNT.md). The template has been checked offline only, never deployed. Use it or the manual steps below, not both in one account: the names are the same.

To create the resources by hand, you need the AWS CLI and Docker with buildx. Building on an x86 machine also needs ARM64 emulation. Run these from the project root:

```sh
export AWS_REGION=eu-west-1
export ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export IMAGE=$ACCOUNT_ID.dkr.ecr.$AWS_REGION.amazonaws.com/stranded-worker:$(date +%Y%m%d%H%M)

# Replace the placeholders. PROFILE_ID is for example eu.anthropic.claude-sonnet-4-6,
# MODEL_ID the same name without the region group.
mkdir -p /tmp/stranded-iam
for f in trust execution; do
  sed "s/REGION/$AWS_REGION/g; s/ACCOUNT_ID/$ACCOUNT_ID/g; s/PROFILE_ID/YOUR_PROFILE/g; s/MODEL_ID/YOUR_MODEL/g" \
    .harness/agentcore/$f-policy.json > /tmp/stranded-iam/$f.json
done
aws iam create-role --role-name stranded-worker --assume-role-policy-document file:///tmp/stranded-iam/trust.json
aws iam put-role-policy --role-name stranded-worker --policy-name worker \
  --policy-document file:///tmp/stranded-iam/execution.json

aws ecr create-repository --repository-name stranded-worker
aws ecr get-login-password | docker login --username AWS --password-stdin "${IMAGE%%/*}"
docker buildx build --platform linux/arm64 --provenance=false -f .harness/agentcore/Dockerfile \
  -t "$IMAGE" --push .harness

RUNTIME=(
  --agent-runtime-artifact "containerConfiguration={containerUri=$IMAGE}"
  --role-arn "arn:aws:iam::$ACCOUNT_ID:role/stranded-worker"
  --network-configuration networkMode=PUBLIC
  --lifecycle-configuration idleRuntimeSessionTimeout=300,maxLifetime=1800
)
aws bedrock-agentcore-control create-agent-runtime --agent-runtime-name stranded_worker "${RUNTIME[@]}"
```

Creation takes a few minutes. When `aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id RUNTIME_ID` says `READY`, turn on version 2 of the metadata service. AgentCore refuses to run anything without it, and it can only be set by an update:

```sh
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id RUNTIME_ID "${RUNTIME[@]}" \
  --metadata-configuration requireMMDSV2=true
```

Wait for `READY` again and put `agentRuntimeArn` in `harness.yaml`. To ship a new worker, push a new image and repeat the update, always with the metadata setting. The person or machine that runs Stranded needs `controller-policy.json`, with its placeholders replaced.

The default AWS limits allow 25 new sessions per second and at least 2,500 at once. Set a budget alarm before a large run.

## Try a worker on this machine

This uses the local write sandbox and calls Bedrock, so it needs AWS credentials and costs model tokens:

```sh
npm --prefix .harness exec -- tsx .harness/src/agentcore/worker.ts
```

Set `endpoint: http://127.0.0.1:8080` while it runs. `STRANDED_WORKER_PORT` changes the port. The worker has no sign-in, so it answers only on this machine.
