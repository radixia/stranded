# Set up the AWS account

This page prepares a separate AWS account for steps that run in Bedrock AgentCore. One CloudFormation template, [account.yaml](../.harness/agentcore/account.yaml), replaces the manual role, repository and runtime commands in the [AgentCore guide](../.harness/agentcore/README.md).

The template has been checked offline only. Nobody has deployed it yet. [What is not proven](#what-is-not-proven) lists what only a real deployment can show.

## Decide first

1. **Several EU regions, or one?** [PRD-0004](../.project/prds/PRD-0004-build-a-roadmap-of-approved-features-at-once.md) says private code uses "one EU region" with "model access limited to the EU". An inference profile that starts with `eu.` may process each request, including your code, in Frankfurt, Stockholm, Milan, Spain, Ireland or Paris. AWS chooses the region. This stays in the EU but not in one region. In the regions this template accepts, AWS lists Claude Sonnet 4.6 only through such a profile, not in the region alone. So either accept EU-wide routing for the model call, or choose a model that AWS offers in your region alone. Check the model's page in the Bedrock user guide.
2. **Outbound network.** The same rule asks for restricted outbound access. This runtime uses the `PUBLIC` network mode, as the existing guide does, so code in a session can reach the internet. **Use public or sample code only until that is solved.** The template has no private network.
3. **Amount.** Choose a monthly amount for the alarm. There is no default.

## What it creates

| Resource | Settings |
| --- | --- |
| ECR repository `stranded-worker` | Tags cannot be overwritten. Images are scanned on push and encrypted with AES-256. Untagged images expire after 7 days, and only the last 10 images are kept |
| IAM role `stranded-worker` | What code in a session can do: pull this image, write its own logs and call the models you list |
| AgentCore runtime `stranded_worker` | Created once you give an image tag. A session ends after 5 idle minutes or 30 minutes in total |
| Log group of the runtime | Kept for 30 days unless you change `LogRetentionDays`. CloudWatch encrypts logs by default |
| IAM policy `stranded-controller` | Run and stop steps on this runtime. You attach it to the identity that runs Stranded |
| Budget | Emails at 50% and 100% of the amount, and when the forecast passes 100% |

Nothing is open to the public. The repository has no policy that lets another account in, and the runtime accepts only signed AWS requests from identities with permission.

**Regions.** The template accepts Frankfurt (`eu-central-1`), Ireland (`eu-west-1`) and Paris (`eu-west-3`). In the CloudFormation schemas of 2026-12-17, these are the only EU regions of the standard AWS partition with both the runtime and the budget. Stockholm, Milan and Spain have the runtime but not the budget. London is outside the EU.

**Permissions.** The statements are the same as in the three policy files next to the template, and a test compares them. The one difference is the model list. `execution-policy.json` allows the model in every region (`*`), including outside the EU. The template asks for full ARNs and accepts only EU regions, no wildcards and no `global.` or `us.` profiles.

The role can also call a listed model directly in any listed region, without the profile. With EU-wide routing, that means all six regions.

## The alarm does not stop spending

AWS updates ordinary budgets up to three times a day, so an alarm can arrive many hours after the money is spent. It then sends an email. It does not stop anything.

What stops a roadmap run is Stranded's own limit, `budgetUsd` in [harness.yaml](../QUICKSTART.md#build-a-roadmap). It uses your estimates and the reported tokens, not the AWS bill, so set `cost` and `price` with care. It applies to `stranded roadmap`. The single-feature command `stranded run` has no spending limit.

The template has no budget action that blocks model calls. It would act as late as the alarm, so it would not be a limit, and it needs another role that can change permissions. AWS also has an [AI cost budget](https://docs.aws.amazon.com/cost-management/latest/userguide/create-ai-cost-budget.html) that follows Bedrock model costs within minutes. We could not confirm that CloudFormation supports it, and it does not cover AgentCore itself. You can add one in the console.

## Set it up

You need the AWS CLI, signed in to the new account as an administrator, and Docker with buildx. Building on an x86 machine also needs ARM64 emulation. If you followed the manual guide in this account before, delete its role, repository and runtime first, because the names are the same.

Run everything from the project root, in one terminal.

**1. Enter your choices.** The model below is an example. Use one your account can call.

```sh
export AWS_REGION=eu-central-1
MODEL=anthropic.claude-sonnet-4-6
BUDGET_USD=50
BUDGET_EMAIL=you@example.com
ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
```

Then run only one of these two. For a model that AWS offers in your region alone:

```sh
MODEL_ARNS="arn:aws:bedrock:${AWS_REGION}::foundation-model/${MODEL}"
```

For EU-wide routing, if you accepted it in decision 1:

```sh
MODEL_ARNS="arn:aws:bedrock:${AWS_REGION}:${ACCOUNT_ID}:inference-profile/eu.${MODEL}"
for r in eu-central-1 eu-north-1 eu-south-1 eu-south-2 eu-west-1 eu-west-3; do
  MODEL_ARNS="${MODEL_ARNS},arn:aws:bedrock:${r}::foundation-model/${MODEL}"
done
```

To allow several models, join their ARNs with commas.

**2. Create the repository, role and budget.**

```sh
aws cloudformation deploy --stack-name stranded --template-file .harness/agentcore/account.yaml \
  --capabilities CAPABILITY_NAMED_IAM \
  --parameter-overrides "ModelArns=$MODEL_ARNS" "BudgetUsd=$BUDGET_USD" "BudgetEmail=$BUDGET_EMAIL"
```

**3. Build and push the worker.**

```sh
output() {
  aws cloudformation describe-stacks --stack-name stranded \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text
}
TAG=$(date +%Y%m%d%H%M%S)
IMAGE="$(output RepositoryUri):$TAG"
aws ecr get-login-password | docker login --username AWS --password-stdin "${IMAGE%%/*}"
docker buildx build --platform linux/arm64 --provenance=false -f .harness/agentcore/Dockerfile \
  -t "$IMAGE" --push .harness
```

**4. Create the runtime.** Values you do not repeat keep their last setting.

```sh
aws cloudformation deploy --stack-name stranded --template-file .harness/agentcore/account.yaml \
  --capabilities CAPABILITY_NAMED_IAM --parameter-overrides "ImageTag=$TAG"
```

**5. Turn on version 2 of the metadata service.** AgentCore refuses to run steps without it, and CloudFormation has no property for it. This update replaces all settings of the runtime, so it repeats the ones in the template:

```sh
aws bedrock-agentcore-control update-agent-runtime --agent-runtime-id "$(output RuntimeId)" \
  --agent-runtime-artifact "containerConfiguration={containerUri=$(output ImageUri)}" \
  --role-arn "$(output WorkerRoleArn)" \
  --network-configuration networkMode=PUBLIC \
  --lifecycle-configuration idleRuntimeSessionTimeout=300,maxLifetime=1800 \
  --metadata-configuration requireMMDSV2=true
```

Repeat this until it prints `READY` and `True`:

```sh
aws bedrock-agentcore-control get-agent-runtime --agent-runtime-id "$(output RuntimeId)" \
  --query '[status, metadataConfiguration.requireMMDSV2]' --output text
```

**6. Stop Bedrock from keeping prompts and answers.** This sets the whole account in this region. Some models are not available in this mode.

```sh
aws bedrock put-account-data-retention --mode none --region "$AWS_REGION"
```

**7. Allow your identity to run steps.** Use the command that fits, with your own name. With IAM Identity Center, add the customer managed policy `stranded-controller` to your permission set instead.

```sh
aws iam attach-user-policy --user-name NAME --policy-arn "$(output ControllerPolicyArn)"
aws iam attach-role-policy --role-name NAME --policy-arn "$(output ControllerPolicyArn)"
```

Do not run Stranded as the administrator who deployed the stack.

**8. Copy the settings.** Put the printed lines in `harness.yaml`:

```sh
printf 'agentcore:\n  runtimeArn: %s\n  region: %s\n' "$(output RuntimeArn)" "$AWS_REGION"
```

The step's `model` is the model ID, with `eu.` in front if you chose EU-wide routing.

## Change it later

In a new terminal, set `AWS_REGION` and define `output` from step 3 again.

- **New worker:** repeat steps 3, 4 and 5. Always repeat step 5 after step 4: a stack update may reset the metadata setting. Deploy at least one of every 10 images you push, or the repository deletes the one in use.
- **Other models, amount, address or retention:** run the step 2 command with only the parameters that change, such as `"BudgetUsd=100"`. If the runtime was updated too, repeat step 5.

## Delete everything

Detach `stranded-controller` from your identity or permission set first. CloudFormation cannot delete a policy that is in use.

```sh
aws iam detach-user-policy --user-name NAME --policy-arn "$(output ControllerPolicyArn)"   # or:
aws iam detach-role-policy --role-name NAME --policy-arn "$(output ControllerPolicyArn)"

aws cloudformation delete-stack --stack-name stranded
aws cloudformation wait stack-delete-complete --stack-name stranded
```

This deletes the runtime, its logs, all images, the roles and the budget. If AgentCore wrote logs after the stack removed its log group, a new group can remain. This lists any that are left:

```sh
aws logs describe-log-groups --log-group-name-prefix /aws/bedrock-agentcore/runtimes/stranded_worker
```

The data retention setting from step 6 stays. Usage from the last hours can still appear on the bill, after the budget is gone.

## What is not proven

Checked offline: the template against the CloudFormation schemas with `cfn-lint`, and its permissions, limits and conditions by [a test](../.harness/tests/aws-account.test.ts). Only a deployment can show:

- that AWS accepts the template, including the region rule, which uses `AWS::Region`;
- that the runtime starts with this image and role;
- whether a stack update resets the metadata setting, and whether new runtimes already have it;
- that the log group does not exist yet when the stack creates it. AWS says AgentCore creates it on the first call. If step 4 fails because the group exists, the stack rolls back;
- that the role is sufficient for EU-wide routing, and that it is refused everything else;
- that alarm emails arrive, and how late;
- the quotas of a new account, which can be lower than the published defaults;
- how AgentCore encrypts session data at rest. We did not find a setting for it in the runtime's CloudFormation schema.
