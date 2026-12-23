import { readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const project = join(root, '.project')
const stages = ['todo', 'in-progress', 'done']
const folders = {
  adr: ['adrs'],
  prd: ['prds'],
  issue: stages.map((stage) => join('issues', stage)),
}
const usage = [
  'npm run record -- new <adr|prd|issue> "Title"',
  'npm run record -- move ISSUE-0001 <todo|in-progress|done>',
].join('\n')

function records(kind) {
  const pattern = new RegExp('^' + kind.toUpperCase() + '-([0-9]+)(?:-|\\.md$)')
  return folders[kind].flatMap((folder) =>
    readdirSync(join(project, folder), { withFileTypes: true }).flatMap((entry) => {
      const match = pattern.exec(entry.name)
      if (!entry.isFile() || !entry.name.endsWith('.md') || !match) return []
      return [{ folder, name: entry.name, number: Number(match[1]) }]
    }),
  )
}

function create(kind, title) {
  if (!Object.hasOwn(folders, kind) || !title || /[\r\n]/.test(title)) throw Error(usage)
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 80).replace(/^-|-$/g, '')
  if (!slug) throw Error('Use a title containing letters or digits.')
  const next = records(kind).reduce((max, record) => Math.max(max, record.number), 0) + 1
  const id = kind.toUpperCase() + '-' + String(next).padStart(4, '0')
  const path = join(project, folders[kind][0], id + '-' + slug + '.md')
  const template = readFileSync(join(project, 'templates', kind + '.md'), 'utf8')
  const values = { id, title, date: new Date().toISOString().slice(0, 10) }
  writeFileSync(path, template.replace(/{{(id|title|date)}}/g, (_, key) => values[key]), { flag: 'wx' })
  return path
}

function move(id, stage) {
  if (!/^ISSUE-\d{4,}$/.test(id) || !stages.includes(stage)) throw Error(usage)
  const matches = records('issue').filter((record) => record.number === Number(id.slice(6)))
  if (matches.length !== 1) throw Error('Expected one file for ' + id + ', found ' + matches.length)
  const [{ folder, name }] = matches
  const source = join(project, folder, name)
  const destination = join(project, 'issues', stage, name)
  if (source !== destination) renameSync(source, destination)
  return destination
}

try {
  const [action, type, ...args] = process.argv.slice(2)
  if (action === 'new') console.log(relative(root, create(type, args.join(' ').trim())))
  else if (action === 'move' && args.length === 1) console.log(relative(root, move(type, args[0])))
  else if (action === '--help') console.log(usage)
  else throw Error(usage)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
