import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { parse } from 'yaml'
import { JOB_TIMEOUT, LEASE } from '../src/agentcore/protocol.js'
import { dir } from '../src/config.js'

// Offline: nothing here calls AWS.
const file = (name: string) => readFileSync(join(dir, name), 'utf8')
const policy = (name: string) => JSON.parse(file('agentcore/' + name + '-policy.json'))
const template = parse(file('agentcore/account.yaml'))
const { Parameters: parameters, Resources: resources } = template
const guide = file('../docs/AWS_ACCOUNT.md')

// What CloudFormation would fill in, in the placeholders of the policy files.
const runtime = 'arn:aws:bedrock-agentcore:REGION:ACCOUNT_ID:runtime/RUNTIME_ID'
const models = policy('execution').Statement.find((s: any) => s.Sid === 'CallChosenModels').Resource
const values: Record<string, unknown> = {
  'AWS::Region': 'REGION',
  'AWS::AccountId': 'ACCOUNT_ID',
  'Repository.Arn': 'arn:aws:ecr:REGION:ACCOUNT_ID:repository/' + resources.Repository.Properties.RepositoryName,
  'Runtime.AgentRuntimeArn': runtime,
  ModelArns: models,
}
const value = (name: string) => {
  assert.ok(name in values, 'no test value for ' + name)
  return values[name]
}
function render(node: any): any {
  if (Array.isArray(node)) return node.map(render)
  if (!node || typeof node !== 'object') return node
  if ('Ref' in node) return value(node.Ref)
  if ('Fn::GetAtt' in node) return value(node['Fn::GetAtt'].join('.'))
  if ('Fn::Sub' in node) return node['Fn::Sub'].replace(/\$\{([^}]+)\}/g, (_: string, name: string) => value(name))
  return Object.fromEntries(Object.entries(node).map(([key, child]) => [key, render(child)]))
}

test('the template grants exactly what the policy files grant', () => {
  const role = resources.WorkerRole.Properties
  assert.deepEqual(render(role.AssumeRolePolicyDocument), policy('trust'))
  assert.equal(role.Policies.length, 1)
  assert.deepEqual(render(role.Policies[0].PolicyDocument), policy('execution'))
  assert.equal(role.ManagedPolicyArns, undefined)
  assert.deepEqual(render(resources.ControllerPolicy.Properties.PolicyDocument), policy('controller'))
})

test('nothing else in the template grants a permission', () => {
  assert.deepEqual(Object.fromEntries(Object.entries<any>(resources).map(([name, r]) => [name, r.Type])), {
    Repository: 'AWS::ECR::Repository',
    WorkerRole: 'AWS::IAM::Role',
    Runtime: 'AWS::BedrockAgentCore::Runtime',
    WorkerLogs: 'AWS::Logs::LogGroup',
    ControllerPolicy: 'AWS::IAM::ManagedPolicy',
    Budget: 'AWS::Budgets::Budget',
  })
  for (const key of ['Users', 'Roles', 'Groups']) assert.equal(resources.ControllerPolicy.Properties[key], undefined)
  assert.equal(resources.Repository.Properties.RepositoryPolicyText, undefined)
})

test('models are full EU ARNs without wildcards', () => {
  const pattern = new RegExp(parameters.ModelArns.AllowedPattern)
  for (const arn of [
    'arn:aws:bedrock:eu-central-1::foundation-model/anthropic.claude-sonnet-4-6',
    'arn:aws:bedrock:eu-south-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0',
    'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/eu.anthropic.claude-sonnet-4-6',
  ]) assert.match(arn, pattern)
  for (const arn of [
    '', '*',
    'arn:aws:bedrock:*::foundation-model/anthropic.claude-sonnet-4-6',
    'arn:aws:bedrock:eu-central-1::foundation-model/*',
    'arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-sonnet-4-6',
    'arn:aws:bedrock:eu-west-2::foundation-model/anthropic.claude-sonnet-4-6',
    'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/global.anthropic.claude-sonnet-4-6',
    'arn:aws:bedrock:eu-west-1:123456789012:inference-profile/us.anthropic.claude-sonnet-4-6',
    'arn:aws:bedrock:eu-west-1:123456789012:application-inference-profile/abc123',
  ]) assert.doesNotMatch(arn, pattern)
  assert.equal(parameters.ModelArns.Type, 'CommaDelimitedList')
})

test('the owner must choose the models, the amount and the address', () => {
  for (const name of ['ModelArns', 'BudgetUsd', 'BudgetEmail']) assert.ok(!('Default' in parameters[name]), name)
  const { Budget, NotificationsWithSubscribers: alarms } = resources.Budget.Properties
  assert.deepEqual(Budget.BudgetLimit, { Amount: { Ref: 'BudgetUsd' }, Unit: 'USD' })
  assert.equal(Budget.BudgetName, undefined)
  assert.deepEqual(alarms.map((a: any) => a.Notification.NotificationType + a.Notification.Threshold), [
    'ACTUAL50', 'ACTUAL100', 'FORECASTED100',
  ])
  for (const { Subscribers } of alarms)
    assert.deepEqual(Subscribers, [{ SubscriptionType: 'EMAIL', Address: { Ref: 'BudgetEmail' } }])
})

test('only checked regions are accepted', () => {
  assert.deepEqual(template.Rules.Region.Assertions.map((a: any) => a.Assert), [
    { 'Fn::Contains': [['eu-central-1', 'eu-west-1', 'eu-west-3'], { Ref: 'AWS::Region' }] },
  ])
  assert.equal(template.Rules.Region.RuleCondition, undefined)
})

test('the repository keeps images fixed, scanned and few', () => {
  const p = resources.Repository.Properties
  assert.equal(p.ImageTagMutability, 'IMMUTABLE')
  assert.equal(p.ImageScanningConfiguration.ScanOnPush, true)
  assert.equal(p.EncryptionConfiguration.EncryptionType, 'AES256')
  const { rules } = JSON.parse(p.LifecyclePolicy.LifecyclePolicyText)
  assert.deepEqual(rules.map((r: any) => [r.rulePriority, r.selection.tagStatus, r.action.type]), [
    [1, 'untagged', 'expire'], [2, 'any', 'expire'],
  ])
})

test('the runtime waits for an image and outlives a step', () => {
  assert.deepEqual(template.Conditions, { HasImage: { 'Fn::Not': [{ 'Fn::Equals': [{ Ref: 'ImageTag' }, ''] }] } })
  assert.equal(parameters.ImageTag.Default, '')
  for (const [name, r] of Object.entries<any>(resources))
    assert.equal(r.Condition, ['Runtime', 'WorkerLogs', 'ControllerPolicy'].includes(name) ? 'HasImage' : undefined, name)

  const p = resources.Runtime.Properties
  const { IdleRuntimeSessionTimeout: idle, MaxLifetime: life } = p.LifecycleConfiguration
  assert.ok(idle * 1000 > LEASE && life * 1000 > JOB_TIMEOUT)
  // The role may write only to log groups with the runtime's name.
  assert.equal(p.AgentRuntimeName, 'stranded_worker')
  assert.equal(
    resources.WorkerLogs.Properties.LogGroupName['Fn::Sub'],
    '/aws/bedrock-agentcore/runtimes/${Runtime.AgentRuntimeId}-DEFAULT',
  )
})

test('the metadata step in the guide repeats the runtime settings', () => {
  // UpdateAgentRuntime replaces everything, so a value missing or different there would undo the template.
  const p = resources.Runtime.Properties
  const { IdleRuntimeSessionTimeout: idle, MaxLifetime: life } = p.LifecycleConfiguration
  const command = guide.match(/update-agent-runtime(?:.*\\\n)*.*/)?.[0] ?? ''
  assert.deepEqual(Object.keys(p).sort(), [
    'AgentRuntimeArtifact', 'AgentRuntimeName', 'LifecycleConfiguration', 'NetworkConfiguration', 'RoleArn',
  ])
  assert.deepEqual(template.Outputs.ImageUri.Value, p.AgentRuntimeArtifact.ContainerConfiguration.ContainerUri)
  for (const part of [
    'containerUri=$(output ImageUri)', '--agent-runtime-artifact', '--role-arn', 'requireMMDSV2=true',
    'networkMode=' + p.NetworkConfiguration.NetworkMode,
    'idleRuntimeSessionTimeout=' + idle + ',maxLifetime=' + life,
  ]) assert.ok(command.includes(part), part)
})
