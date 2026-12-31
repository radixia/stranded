import { mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { gzip } from 'node:zlib'
import { clean, head } from '../git.js'
import { discard, environment, run, temp } from '../process.js'
import { MAX_PATCH } from './protocol.js'

const compress = promisify(gzip)
const command = (cwd: string, env: NodeJS.ProcessEnv, ...args: string[]) =>
  run({
    cwd,
    env: { ...environment(), GIT_TERMINAL_PROMPT: '0', ...env },
    argv: ['git', '-c', 'core.hooksPath=/dev/null', ...args],
  })

// Committed bytes in, committed bytes out. Attributes in the repository must not leave files out,
// rewrite line endings or run filters, or the worker would edit something that is not HEAD.
const RAW = '* -export-ignore -export-subst -text -eol -ident -filter -working-tree-encoding\n'
const protectedName = /^\.env(?:$|\.(?!example$))/i
const environmentFile = (path: string) => path.split('/').some((part) => protectedName.test(part))

// Controller: exactly the files committed at HEAD, as a gzipped tar. No .git, nothing untracked and
// no environment file, even a committed one.
export async function pack(cwd: string, maxBytes: number) {
  const commit = await head(cwd)
  await clean(cwd, commit)
  const scratch = temp('stranded-pack-')
  try {
    // An empty repository that borrows the objects lets us set attributes without touching the user's.
    const format = await command(cwd, {}, 'rev-parse', '--show-object-format')
    const objects = await command(cwd, {}, 'rev-parse', '--path-format=absolute', '--git-path', 'objects')
    const env = { GIT_DIR: join(scratch, 'git'), GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects) }
    await command(scratch, {}, 'init', '-q', '--bare', '--template=', '--object-format=' + format, env.GIT_DIR)
    mkdirSync(join(env.GIT_DIR, 'info'))
    writeFileSync(join(env.GIT_DIR, 'info/attributes'), RAW)
    const names = (await command(scratch, env, 'ls-tree', '-r', '-z', '--name-only', commit)).split('\0')
    const excluded = names.filter(environmentFile).map((name) => ':(exclude,literal)' + name)
    const tar = join(scratch, 'checkout.tar')
    await command(scratch, env, 'archive', '--format=tar', '-o', tar, commit, '--', ...excluded)
    const tooBig = () =>
      Error(
        'The committed checkout is too large for AgentCore: it must compress to ' +
          Math.floor(maxBytes / 1e6) + ' MB or less. Run this step on another runner.',
      )
    if (statSync(tar).size > 1024 ** 3) throw tooBig()
    const archive = await compress(readFileSync(tar))
    if (archive.length > maxBytes) throw tooBig()
    return { commit, archive }
  } finally {
    discard(scratch)
  }
}

// Worker: unpack into a fresh directory. Its Git data stays outside, where the agent's tools cannot reach.
export async function unpack(root: string, archive: Buffer) {
  const cwd = join(root, 'checkout')
  const env = {
    GIT_DIR: join(root, 'git'),
    GIT_WORK_TREE: cwd,
    GIT_CONFIG_GLOBAL: '/dev/null',
    GIT_CONFIG_NOSYSTEM: '1',
  }
  mkdirSync(cwd)
  const file = join(root, 'checkout.tar.gz')
  writeFileSync(file, archive)
  await run({ cwd, env: environment(), argv: ['tar', '-xzf', file, '--no-same-owner', '-C', cwd] })
  discard(file)
  await command(cwd, env, 'init', '-q', '--template=')
  mkdirSync(join(env.GIT_DIR, 'info'), { recursive: true })
  writeFileSync(join(env.GIT_DIR, 'info/attributes'), RAW)
  // Tracked files can match .gitignore. Later additions that match it stay out, as in a local run.
  await command(cwd, env, 'add', '--all', '--force')
  const base = await command(cwd, env, 'write-tree')
  return {
    cwd: realpathSync(cwd),
    async diff() {
      await command(cwd, env, 'add', '--all')
      const file = join(root, 'result.patch')
      // Text hunks carry any bytes. Git's compressed binary format would let a small patch expand
      // without limit on the controller, which therefore refuses it.
      await command(
        cwd, env, '-c', 'diff.suppressBlankEmpty=false', 'diff', '--cached', '--text', '--full-index',
        '--no-renames', '--no-ext-diff', '--no-textconv', '--no-color', '--src-prefix=a/', '--dst-prefix=b/',
        '--output=' + file, base,
      )
      if (statSync(file).size > MAX_PATCH) throw Error('The changes are larger than 10 MB')
      return readFileSync(file)
    },
  }
}

// Every line an honest worker can send. File content always has a one-character prefix, so anything
// else is a header: this leaves no room for binary hunks, copies, renames, symlinks or submodules.
const allowed =
  /^(?:[ +-]|@@ |\\ No newline|diff --git |index [0-9a-f]|(?:old mode|new mode|new file mode|deleted file mode) 100(?:644|755)$)/

// Controller: apply an untrusted patch. Git first applies it to a throwaway index, and we judge the result
// Git reports instead of parsing paths ourselves. Only then does it touch the worktree.
export async function applyPatch(cwd: string, commit: string, patch: Buffer) {
  if (!patch.length) return
  if (patch.length > MAX_PATCH) throw Error('Worker patch is larger than 10 MB')
  const lines = patch.toString('latin1').split('\n')
  if (lines.pop() !== '' || !lines.every((line) => allowed.test(line)))
    throw Error('Worker patch has an unsupported change')
  if (realpathSync(await command(cwd, {}, 'rev-parse', '--show-toplevel')) !== realpathSync(cwd))
    throw Error('Expected the checkout root')
  await clean(cwd, commit)
  const scratch = temp('stranded-patch-')
  try {
    const file = join(scratch, 'worker.patch')
    writeFileSync(file, patch)
    mkdirSync(join(scratch, 'objects'))
    const objects = await command(cwd, {}, 'rev-parse', '--path-format=absolute', '--git-path', 'objects')
    const env = {
      GIT_INDEX_FILE: join(scratch, 'index'),
      GIT_OBJECT_DIRECTORY: join(scratch, 'objects'),
      GIT_ALTERNATE_OBJECT_DIRECTORIES: JSON.stringify(objects),
    }
    // Refuse every spelling of .git that any file system folds together, whatever this one does.
    const strict = ['-c', 'core.protectHFS=true', '-c', 'core.protectNTFS=true']
    const apply = [...strict, 'apply', '--whitespace=nowarn', '-p1']
    await command(cwd, env, 'read-tree', commit)
    await command(cwd, env, ...apply, '--cached', file)
    const raw = (await command(cwd, env, 'diff-index', '--cached', '-z', '--no-renames', commit)).split('\0')
    const added: string[] = []
    for (let i = 0; i + 1 < raw.length; i += 2) {
      const [before, after, , , status] = raw[i].slice(1).split(' ')
      const path = raw[i + 1]
      if (![before, after].every((mode) => ['000000', '100644', '100755'].includes(mode)))
        throw Error('Worker patch changes a link or submodule: ' + JSON.stringify(path))
      if (path.split('/').some((part) => /^(?:\.git|git~\d+)$/i.test(part)))
        throw Error('Worker patch changes Git metadata: ' + JSON.stringify(path))
      if (environmentFile(path)) throw Error('Worker patch changes an environment file: ' + JSON.stringify(path))
      if (status === 'A') added.push(path)
    }
    // Without --index, Git also refuses to write through an untracked symlink such as node_modules/x.
    await command(cwd, {}, ...apply, file)
    // A file that Git ignores here could sway the checks and yet be missing from the commit.
    const seen = new Set(
      (await command(cwd, {}, 'status', '--porcelain', '-z', '--untracked-files=all', '--no-renames')).split('\0'),
    )
    const hidden = added.find((path) => !seen.has('?? ' + path))
    if (hidden !== undefined) {
      await command(cwd, {}, ...apply, '-R', file)
      throw Error('Worker patch adds a file that Git ignores: ' + JSON.stringify(hidden))
    }
  } finally {
    discard(scratch)
  }
}
