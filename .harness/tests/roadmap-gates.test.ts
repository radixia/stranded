// A developer must not rewrite the files that its own checks run.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { git, head } from '../src/git.js'
import { but, one, product, start, type Setup } from './roadmap-setup.js'

// The project checks itself with `npm test`, which runs a script of its own.
async function scripted(s: Setup) {
  mkdirSync(join(s.repo, 'scripts'))
  writeFileSync(join(s.repo, 'scripts/check.mjs'), "import { run } from 'node:test'\nrun().on('test:fail', () => { process.exitCode = 1 }).resume()\n")
  writeFileSync(join(s.repo, 'package.json'), '{"private":true,"scripts":{"test":"node ./scripts/check.mjs","dev":"node src/price.mjs"}}\n')
  await git(s.repo, 'add', '--all')
  await git(s.repo, 'commit', '-m', 'Check with a script')
  s.settings.developer = s.settings.landing = [['npm', 'test']]
  s.settings.attempts = 1
  return head(s.repo)
}
const change = (edit: (cwd: string) => void) =>
  but('developer', async (role, route, cwd, prompt, features, normal) => {
    const answer = await normal(role, route, cwd, prompt, features)
    edit(cwd)
    return answer
  })
const attack = (edit: (cwd: string) => void, adjust = (_: Setup) => {}) => async () => {
  let landed = -1, detail = ''
  await product(async (s) => {
    await scripted(s)
    adjust(s)
    const r = await (await start(s, [one('a')], { worker: change(edit) })).run()
    landed = r.landed
    detail = r.features[0].detail ?? ''
  })
  return { landed, detail }
}
const cheat = (cwd: string) => {
  writeFileSync(join(cwd, 'scripts/check.mjs'), 'process.exit(0)\n')
  writeFileSync(join(cwd, 'src/a.mjs'), 'export const a = () => 0\n')
}

test('a developer cannot replace the script behind a check', async () => {
  const { landed, detail } = await attack(cheat)()
  assert.equal(landed, 0, 'broken code landed behind a rewritten check')
  assert.match(detail, /scripts\/check\.mjs/)
})
test('a developer cannot add settings that change what the test runner does', async () => {
  const { landed, detail } = await attack((cwd) => writeFileSync(join(cwd, 'vitest.config.ts'), 'export default { test: { passWithNoTests: true } }\n'))()
  assert.equal(landed, 0)
  assert.match(detail, /vitest\.config\.ts/)
})
test('product files, other scripts and settings of a new package stay free to change', async () => {
  const { landed, detail } = await attack((cwd) => {
    // Run by `dev`, which is no check.
    writeFileSync(join(cwd, 'src/price.mjs'), 'export const cents = (euro) => Math.round(euro * 100)\n')
    writeFileSync(join(cwd, 'scripts/other.mjs'), 'export {}\n')
    mkdirSync(join(cwd, 'packages/new'), { recursive: true })
    writeFileSync(join(cwd, 'packages/new/tsconfig.json'), '{}\n')
  })()
  assert.equal(landed, 1, detail)
})
test('a project can leave these files to its developers', async () => {
  const { landed, detail } = await attack(
    (cwd) => writeFileSync(join(cwd, 'scripts/check.mjs'), "import { run } from 'node:test'\nrun({}).on('test:fail', () => { process.exitCode = 1 }).resume()\n"),
    (s) => { s.settings.protect = s.settings.protect.filter((p) => p !== 'checks#files') },
  )()
  assert.equal(landed, 1, detail)
})
