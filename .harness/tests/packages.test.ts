// Installed packages, once for each set of dependencies, with a private layer for every checkout.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { git, head } from '../src/git.js'
import { discard, isolated, temp } from '../src/process.js'
import { Checkouts } from '../src/roadmap/checkout.js'
import { Packages, type Prepared, type Sharing } from '../src/roadmap/packages.js'
import { demoFeatures } from '../src/roadmap/simulate.js'
import { events, product, start } from './roadmap-setup.js'

// Stands in for npm: installs what the lockfile lists, in two folders, and works without a network.
const installer = `import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
for (const root of ['node_modules', 'packages/web/node_modules'])
  for (const [name, version] of Object.entries(JSON.parse(readFileSync('package-lock.json', 'utf8')))) {
    mkdirSync(root + '/' + name, { recursive: true })
    writeFileSync(root + '/' + name + '/index.js', 'version ' + version)
  }
`
const files = {
  'package.json': '{"scripts":{"test":"node --test"}}', 'package-lock.json': '{"left":1}', '.gitignore': 'node_modules\ndist\n',
  'packages/web/package.json': '{}', 'install.mjs': installer, 'src.txt': 'one',
}
const setup = [['node', 'install.mjs']]
const put = (root: string, all: Record<string, string>) => {
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
}
type Kit = { repo: string; checkouts: Checkouts; packages: Packages; said: Prepared[]; commit: (all: Record<string, string>) => Promise<string>; bases: () => string[] }
async function kit(action: (k: Kit) => Promise<void>, { without = false, sharing = { share: true }, commands = setup, free }: {
  without?: boolean; sharing?: Sharing; commands?: string[][]; free?: () => number
} = {}) {
  const root = temp('stranded packages ')
  const repo = join(root, 'product')
  const checkouts = new Checkouts(repo, 'test-' + process.pid + '-' + Math.random().toString(36).slice(2), free)
  try {
    mkdirSync(repo)
    await git(repo, 'init', '--quiet')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@localhost']]) await git(repo, 'config', key, value)
    const commit = async (all: Record<string, string>) => {
      put(repo, all)
      await git(repo, 'add', '.')
      await git(repo, 'commit', '--quiet', '--allow-empty', '-m', 'Change')
      return head(repo)
    }
    await commit(files)
    await checkouts.clear()
    const said: Prepared[] = []
    const packages = new Packages(checkouts, commands, sharing, () => [], (event) => said.push(event), without || process.platform !== 'linux')
    await action({ repo, checkouts, packages, said, commit, bases: () => readdirSync(join(checkouts.root, 'packages')) })
    assert.equal((await git(repo, 'worktree', 'list')).split('\n').length, 1, 'no worktree is left')
  } finally {
    await checkouts.clear().catch(() => {})
    discard(checkouts.root)
    discard(root)
  }
}
const sh = (cwd: string, script: string, writable = true) => isolated(cwd, ['sh', '-ec', script], writable)
const digest = (path: string) => execFileSync('sh', ['-c', 'find . -type f -exec cksum {} + | sort'], { cwd: path, encoding: 'utf8' })

for (const without of process.platform === 'linux' ? [false, true] : [true]) {
  const how = without ? 'as copies' : 'in layers'
  test('two checkouts that change the same package file never see each other, ' + how, () => kit(async ({ repo, checkouts, packages, said, bases }) => {
    const sha = await head(repo)
    await checkouts.use('first', sha, (a) => checkouts.use('second', sha, async (b) => {
      await Promise.all([a, b].map((cwd) => packages.install(cwd, sha)))
      assert.deepEqual(said, [{ way: without ? 'copies' : 'layers' }], 'setup ran once')
      assert.equal(bases().length, 1)
      const base = join(checkouts.root, 'packages')
      const before = digest(base)
      await Promise.all([a, b].map((cwd, i) =>
        sh(cwd, 'echo mine' + i + ' > node_modules/left/index.js; echo x > node_modules/new' + i + '; rm -r packages/web/node_modules/left')))
      // The next command in the same checkout still has the changes, also when it may only read.
      for (const [i, cwd] of [a, b].entries())
        for (const writable of [true, false])
          assert.equal(await sh(cwd, 'cat node_modules/left/index.js; ls node_modules packages/web/node_modules', writable), 'mine' + i + '\nnode_modules:\nleft\nnew' + i + '\n\npackages/web/node_modules:')
      await assert.rejects(sh(a, 'echo x > node_modules/y', false), /Read-only|not permitted/i)
      assert.equal(digest(base), before, 'and the base is as it was')
      assert.equal(await git(a, 'status', '--porcelain'), '')
      // A new round of checks starts from clean packages.
      await packages.install(a, sha)
      assert.equal(await sh(a, 'cat node_modules/left/index.js packages/web/node_modules/left/index.js; ls node_modules'), 'version 1version 1left')
    }))
  }, { without }))

  test('a feature with a new dependency gets packages of its own, ' + how, () => kit(async ({ repo, checkouts, packages, commit, said }) => {
    const old = await head(repo)
    const code = await commit({ 'src.txt': 'two' })
    const added = await commit({ 'package-lock.json': '{"left":2,"right":1}' })
    await Promise.all([old, code, added].map((sha, i) => checkouts.use('c' + i, sha, async (cwd) => {
      await packages.install(cwd, sha)
      assert.equal(await sh(cwd, 'ls node_modules; cat node_modules/left/index.js'), i < 2 ? 'left\nversion 1' : 'left\nright\nversion 2')
    })))
    assert.equal(said.length, 2, 'the first two share')
  }, { without }))
}

test('commands that run at once in one checkout all see its packages', { skip: process.platform !== 'linux' && 'needs overlay mounts' }, () => kit(async ({ repo, checkouts, packages }) => {
  const sha = await head(repo)
  await checkouts.use('c', sha, async (cwd) => {
    await packages.install(cwd, sha)
    await sh(cwd, 'echo kept > node_modules/kept')
    const said = await Promise.all(Array.from({ length: 6 }, (_, i) => sh(cwd, 'cat node_modules/kept; sleep 1.5; echo ' + i + ' > node_modules/' + i + '; cat node_modules/' + i)))
    assert.deepEqual(said, Array.from({ length: 6 }, (_, i) => 'kept\n' + i))
    // Only one of them had the lasting layer.
    assert.equal((await sh(cwd, 'ls node_modules | grep -c "^[0-6]$"')), '1')
  })
}))

test('no command can leave the fence or change the base, also as root', { skip: process.platform !== 'linux' && 'needs bubblewrap' }, () => kit(async ({ repo, checkouts, packages, bases }) => {
  const sha = await head(repo)
  await checkouts.use('c', sha, async (cwd) => {
    const outside = join(homedir(), '.stranded-escape-' + process.pid)
    const attempts = async () => {
      const base = existsSync(join(checkouts.root, 'packages')) ? join(checkouts.root, 'packages', bases()[0], 'f0/left/index.js') : outside
      const tricks = ['mount -o remount,rw,bind /', 'umount node_modules', 'umount -l /', 'mount -o remount,rw /'].map((t) => t + ' 2>/dev/null').join('; ')
      for (const script of [tricks, "unshare -Urm sh -c '" + tricks + "; touch " + outside + "'"])
        await isolated(cwd, ['sh', '-c', script + '; touch ' + outside + '; echo bad > "$1"; echo bad > ../.layers/kept/0/upper/x; true', 'x', base])
      assert.ok(!existsSync(outside), 'wrote outside')
      return base
    }
    await attempts()
    await packages.install(cwd, sha)
    assert.equal(readFileSync(await attempts(), 'utf8'), 'version 1')
    assert.ok(!existsSync(join(cwd, '../.layers/kept/0/upper/x')))
    // A link in place of the folder leads nowhere either.
    const target = temp()
    try {
      rmSync(join(cwd, 'packages/web'), { recursive: true })
      symlinkSync(target, join(cwd, 'packages/web'))
      await packages.install(cwd, sha).catch(() => {})
      assert.deepEqual(readdirSync(target), [])
    } finally {
      discard(target)
    }
  })
}))

const also = [...setup, ['sh', '-c', 'mkdir -p dist && cat src.txt > dist/out']]
for (const [name, change, commands, reason] of [
  ['install scripts of the project', { 'package.json': '{"scripts":{"postinstall":"node make.mjs"}}' }, setup, /package\.json has install scripts/],
  ['a package from a folder of the project', { 'package.json': '{"dependencies":{"mine":"file:../mine"}}' }, setup, /package\.json has install scripts or packages of the project/],
  ['setup that builds from the sources', {}, also, /setup also makes dist/],
  ['setup that changes a file in Git', {}, [...setup, ['sh', '-c', 'echo x >> src.txt']], /setup changes src\.txt/],
  ['setup without packages', {}, [['true']], /no node_modules/],
] as [string, Record<string, string>, string[][], RegExp][])
  test('nothing is shared with ' + name, () => kit(async ({ commit, checkouts, packages, said }) => {
    const sha = await commit(change)
    for (const label of ['a', 'b']) await checkouts.use(label, sha, async (cwd) => {
      await packages.install(cwd, sha)
      if (commands !== setup && commands.length > 1) assert.ok(existsSync(join(cwd, 'node_modules/left/index.js')), 'the checkout has its own')
    })
    assert.equal(said.length, 1)
    assert.equal(said[0].way, 'each')
    assert.match(said[0].reason!, reason)
  }, { commands }))

test('files that the owner lists belong to the dependencies', () => kit(async ({ repo, commit, checkouts, packages, said }) => {
  const read = (sha: string) => checkouts.use('c', sha, async (cwd) => {
    await packages.install(cwd, sha)
    return sh(cwd, 'cat dist/out; test -f node_modules/left/index.js')
  })
  assert.equal(await read(await head(repo)), 'one')
  assert.equal(await read(await commit({ 'other.txt': 'x' })), 'one')
  assert.equal(said.length, 1)
  assert.equal(await read(await commit({ 'src.txt': 'two' })), 'two')
  assert.equal(said.length, 2)
}, { commands: also, sharing: { share: true, inputs: ['src.txt'] } }))

test('a failed setup is tried again, and old packages make room', () => kit(async ({ repo, commit, checkouts, packages, bases }) => {
  const bad = await commit({ 'package-lock.json': 'broken' })
  await checkouts.use('c', bad, async (cwd) => {
    for (let i = 0; i < 2; i++) await assert.rejects(packages.install(cwd, bad), /JSON/)
  })
  for (let i = 0; i < 6; i++) {
    const sha = await commit({ 'package-lock.json': '{"left":' + i + '}' })
    await checkouts.use('c', sha, async (cwd) => {
      await packages.install(cwd, sha)
      assert.equal(await sh(cwd, 'cat node_modules/left/index.js'), 'version ' + i)
    })
  }
  await new Promise((r) => setTimeout(r, 300))
  assert.ok(bases().length <= 4, bases().length + ' bases')
}))

test('a feature waits while the disk has no room for its checkout, and never for ever', () => {
  let free = 1000e6
  return kit(async ({ repo, checkouts }) => {
    const sha = await head(repo)
    let open = 0, most = 0
    // Checkouts are made one after the other, which can take longer than a short stay in one of them.
    const company = async () => {
      for (let i = 0; most < 2 && i < 200; i++) await new Promise((r) => setTimeout(r, 50))
    }
    await Promise.all(Array.from({ length: 6 }, (_, i) => checkouts.use('f' + i, sha, async (cwd) => {
      most = Math.max(most, ++open)
      free -= 300e6
      if (!i) {
        writeFileSync(join(cwd, 'big'), Buffer.alloc(30e6, 1))
        await new Promise((r) => setTimeout(r, 100))
        assert.equal(open, 1, 'nobody else starts until the first one shows how much they need')
        await checkouts.measure(cwd)
      }
      await company()
      free += 300e6
      open--
    }, true)))
    assert.equal(open, 0)
    assert.ok(most > 1)
    // Now the size is known: 30 MB each. With room for two of them and the reserve, two are open at once.
    free = 165e6
    most = 0
    await Promise.all(Array.from({ length: 6 }, (_, i) => checkouts.use('g' + i, sha, async () => {
      most = Math.max(most, ++open)
      free -= 30e6
      await company()
      // Time for a third one to show up, if it was let in.
      await new Promise((r) => setTimeout(r, 1000))
      free += 30e6
      open--
    }, true)))
    assert.equal(most, 2)
  }, { free: () => free })
})

test('packages stay visible in a checkout whose neighbours are hidden', () => kit(async ({ repo, checkouts, packages }) => {
  const sha = await head(repo)
  await checkouts.use('a', sha, (a) => checkouts.use('b', sha, async (b) => {
    for (const cwd of [a, b]) await packages.install(cwd, sha)
    const see = (path: string, writable: boolean) => isolated(a, ['cat', path], writable, [checkouts.root])
    for (const writable of [true, false]) {
      assert.equal(await see('node_modules/left/index.js', writable), 'version 1')
      await assert.rejects(see(join(b, 'src.txt'), writable), /No such file|not permitted/)
    }
  }))
}))

test('a roadmap installs once for all its checkouts', { timeout: 120_000 }, () => product(async (s) => {
  put(s.repo, { 'install.mjs': installer, 'package-lock.json': '{"left":1}', '.gitignore': 'node_modules\n', 'packages/web/package.json': '{}' })
  await git(s.repo, 'add', '.')
  await git(s.repo, 'commit', '--quiet', '-m', 'Packages')
  s.config.setup = setup
  s.settings.landing = s.settings.developer = [['sh', '-ec', 'grep -q "version 1" node_modules/left/index.js; echo spoiled > node_modules/left/index.js'], ['node', '--test']]
  const r = await (await start(s, demoFeatures(12))).run()
  assert.equal(r.landed, 12, JSON.stringify([r.outcome, r.detail, r.features.filter((f) => f.status !== 'landed')]))
  const list = events(s, r.run).filter((e) => e.type === 'packages.prepared')
  assert.deepEqual(list.map((e) => e.way), [process.platform === 'linux' ? 'layers' : 'copies'])
}))
