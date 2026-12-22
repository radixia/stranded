#!/usr/bin/env node
import fs from 'node:fs'
import path from 'node:path'

// Early feedback for file tools. The OS sandbox enforces shell writes.
function check(file) {
  if (typeof file !== 'string' || !file) throw Error('Missing path')
  if (process.env.HARNESS_RESPONSE && path.resolve(file) === process.env.HARNESS_RESPONSE) return
  const root = fs.realpathSync(process.env.ALLOWED_WORKTREE)
  const rel = path.relative(root, path.resolve(root, file))
  if (!rel || rel === '..' || rel.startsWith('../') || /^\.git(\/|$)/i.test(rel))
    throw Error('Protected path')
  let p = root
  for (const part of rel.split('/')) {
    p = path.join(p, part)
    if (fs.lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink()) throw Error('Symlink in path')
  }
}
try {
  const { tool_name, tool_input } = JSON.parse(fs.readFileSync(0, 'utf8'))
  if (tool_name === 'apply_patch') {
    const paths = (tool_input.patch ?? tool_input.input ?? '').matchAll(
      /^\*\*\* (?:Update File|Add File|Delete File|Move to):\s*(.+)$/gm,
    )
    const files = Array.from(paths, (m) => m[1].trim())
    if (!files.length) throw Error('Missing patch paths')
    files.forEach(check)
  } else {
    check(tool_input.file_path ?? tool_input.notebook_path ?? tool_input.path)
  }
} catch (error) {
  console.error('Worktree fence: ' + error.message)
  process.exitCode = 2
}
