// The scoring half of the replay kit needs Linux. This half does not.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { git, head } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import { rehearse } from '../src/replay/rehearse.js'
import type { Settings } from '../src/replay/tree.js'

test('a rehearsal lands an original change to a script that its checks run', async () => {
  const root = temp('stranded rehearse ')
  const repository = async (name: string) => {
    const repo = join(root, name)
    mkdirSync(repo)
    await git(repo, 'init', '--quiet', '-b', 'main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.invalid'], ['commit.gpgSign', 'false']]) await git(repo, 'config', key, value)
    return repo
  }
  const commit = async (repo: string, files: Record<string, string>) => {
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(repo, path)), { recursive: true })
      writeFileSync(join(repo, path), text)
    }
    await git(repo, 'add', '--all')
    await git(repo, 'commit', '--quiet', '-m', 'Change')
    return head(repo)
  }
  try {
    const before = { 'tools/build.mjs': 'export const target = 1\n' }
    const source = await repository('source')
    await commit(source, before)
    const change = await commit(source, { 'tools/build.mjs': 'export const target = 2\n' })
    const open = await repository('public')
    await commit(open, { ...before, 'docs/replay/roadmap.yaml': 'name: Replay\nfeatures:\n  - id: f001\n    title: Raise the target\n    spec: docs/replay/specs/f001.md\n', 'docs/replay/specs/f001.md': '# Raise the target\n' })
    const feature = { id: 'f001', commit: change, title: 'Raise the target', body: '', names: [], moved: [], dependsOn: [], tests: [], files: ['tools/build.mjs'], lines: 2 }
    const out = join(root, 'out')
    const result = await rehearse(source, open, out, [feature], { product: ['tools/**'], tests: ['test/**'], config: [], rehearsal: [['node', 'tools/build.mjs']] } as unknown as Settings, 1, 0)
    assert.deepEqual([result.landed, result.notLanded], [1, []])
    assert.equal(await git(out, 'show', result.branch + ':tools/build.mjs'), 'export const target = 2')
  } finally {
    discard(root)
  }
})
