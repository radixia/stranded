// A cloud worker gets an open merge to resolve, as any other developer does.
import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { applyPatch, pack, unpack } from '../src/agentcore/checkout.js'
import { git, head } from '../src/git.js'
import { discard, temp } from '../src/process.js'
import type { Worker } from '../src/roadmap/engine.js'
import { runStep } from '../src/runner.js'
import { checkouts, cloud, config, realWorker, served } from './runners-setup.js'
import { events, one, product, start } from './roadmap-setup.js'

test('a cloud worker resolves a merge conflict, and both features land', () =>
  product((s) => served({}, async (server) => {
    const local = await realWorker(server.env)
    const settings = { ...config, agentcore: { ...config.agentcore, endpoint: local.endpoint } }
    const spec = { ...cloud, name: 'cloud', cost: 0.01 }
    s.settings.routes = { architect: [spec], developer: [spec], reviewer: [spec] }
    let arrived = 0
    let open: () => void
    const together = new Promise<void>((resolve) => (open = resolve))
    const conflicts: string[] = []
    const worker: Worker = async (role, { name: _name, cost: _cost, price: _price, ...route }, cwd, prompt, features) => {
      if (role === 'developer') {
        // Both start from the same commit, so that the second to land is certain to conflict.
        if (++arrived === 2) open()
        if (arrived <= 2) await together
        if (prompt.includes('conflict markers are open')) conflicts.push(await git(cwd, 'rev-parse', 'MERGE_HEAD'))
      }
      return runStep(settings, { label: role, spec: route, writable: role === 'developer' }, cwd, prompt)
    }
    try {
      const engine = await start(s, [one('shares-1'), one('shares-2')], { worker })
      const result = await engine.run()
      assert.equal(result.outcome, 'complete', result.detail)
      assert.equal(result.landed, 2)
      assert.equal(conflicts.length, 1)
      const recorded = events(s, result.run).filter((e) => e.type === 'work.recorded').map((e) => e.revision)
      const parents = await Promise.all(recorded.map((sha) => git(s.repo, 'rev-list', '--parents', '-1', sha)))
      assert.ok(parents.some((line) => line.split(' ').length === 3 && line.includes(conflicts[0])), 'the merge is recorded as one')
      const index = await git(s.repo, 'show', result.tip + ':src/index.mjs')
      assert.ok(index.includes('shares-1') && index.includes('shares-2') && !index.includes('<<<<'))
    } finally {
      local.stop()
    }
  })))

test('of an open merge only the merged files travel, and the answer leaves the merge open', () =>
  checkouts(['a'], async (at) => {
    const cwd = at('a')
    const commit = async (text: string, extra: string) => {
      writeFileSync(join(cwd, 'src/index.mjs'), text)
      writeFileSync(join(cwd, extra), extra)
      await git(cwd, 'add', '--all', '--force')
      await git(cwd, 'commit', '-m', extra)
      return head(cwd)
    }
    const base = await head(cwd)
    writeFileSync(join(cwd, '.gitignore'), 'private\n')
    const theirs = await commit('// Theirs\n', '.env.production')
    await git(cwd, 'checkout', '-q', '--detach', base)
    writeFileSync(join(cwd, '.gitignore'), 'private\n')
    const ours = await commit('// Ours\n', 'ours.txt')
    await assert.rejects(git(cwd, 'merge', '--no-ff', '--no-commit', theirs))
    writeFileSync(join(cwd, 'private'), 'ignored')
    const status = await git(cwd, 'status', '--porcelain')

    const first = await pack(cwd, 1e6)
    assert.equal(await git(cwd, 'status', '--porcelain'), status, 'packing changes nothing')
    const root = temp()
    after(() => discard(root))
    const worker = await unpack(root, first.archive)
    assert.deepEqual(readdirSync(worker.cwd).sort(), ['.gitignore', 'docs', 'ours.txt', 'package.json', 'src', 'test'])
    assert.match(readFileSync(join(worker.cwd, 'src/index.mjs'), 'utf8'), /<<<<<<<[\s\S]*Ours[\s\S]*=======[\s\S]*Theirs/)

    // A file Git does not know could be anything, so it stops the step instead of travelling.
    writeFileSync(join(cwd, 'stray.txt'), 'secret')
    await assert.rejects(pack(cwd, 1e6), /Unexpected files beside an open merge/)
    await git(cwd, 'clean', '-fq', 'stray.txt')

    const patch = Buffer.from(
      'diff --git a/new.txt b/new.txt\nnew file mode 100644\n--- /dev/null\n+++ b/new.txt\n@@ -0,0 +1 @@\n+new\n')
    // The files moved on since the snapshot.
    writeFileSync(join(cwd, 'ours.txt'), 'changed')
    await assert.rejects(applyPatch(cwd, first.base, patch), /Checkout changed since snapshot/)
    assert.ok(!existsSync(join(cwd, 'new.txt')))
    writeFileSync(join(cwd, 'ours.txt'), 'ours.txt')
    await applyPatch(cwd, first.base, patch)
    assert.equal(await git(cwd, 'rev-parse', 'HEAD', 'MERGE_HEAD'), ours + '\n' + theirs)
    assert.match(await git(cwd, 'status', '--porcelain'), /^AA src\/index\.mjs$|^UU src\/index\.mjs$/m)
    // The markers are still there, so there will be another attempt, with the new file.
    await pack(cwd, 1e6)
  }))
