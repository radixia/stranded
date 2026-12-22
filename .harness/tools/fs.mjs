import fs from 'node:fs'
import path from 'node:path'

const [action, file, content] = process.argv.slice(2)
const root = fs.realpathSync(process.cwd())
if (!file || path.isAbsolute(file)) throw Error('A relative path is required')
const parts = file.split('/')
if (parts.some((p) => p === '..' || /^\.git$|^\.env(?:\.|$)/i.test(p))) throw Error('Protected path')
let target = root
for (const part of parts) {
  target = path.join(target, part)
  if (fs.lstatSync(target, { throwIfNoEntry: false })?.isSymbolicLink())
    throw Error('Symlinks are not supported')
}
if (action === 'list') {
  console.log(
    fs
      .readdirSync(target)
      .filter((n) => n !== '.git' && !n.startsWith('.env'))
      .join('\n'),
  )
} else if (action === 'read') {
  const stat = fs.statSync(target)
  if (!stat.isFile() || stat.size > 256 * 1024) throw Error('Expected file up to 256 KiB')
  process.stdout.write(fs.readFileSync(target))
} else if (action === 'write' && content !== undefined) {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  const stat = fs.lstatSync(target, { throwIfNoEntry: false })
  if (stat && (!stat.isFile() || stat.nlink !== 1)) throw Error('Expected an ordinary file')
  fs.writeFileSync(target, content)
  console.log('Saved ' + file)
} else throw Error('Expected list/read/write and a relative path')
