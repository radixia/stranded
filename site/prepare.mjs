// Copies the Markdown files of the repository into .content/ and points their links to the site or to GitHub.
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, posix } from 'node:path'
import { groups } from './pages.mjs'

const site = import.meta.dirname
const root = join(site, '..')
const out = join(site, '.content')
const github = 'https://github.com/radixia/stranded'
const records = '.project/adrs'

const pages = new Map(groups.flatMap(([, list]) => list.map(([source, page]) => [source, page])))
const menu = []
for (const name of readdirSync(join(root, records)).filter((name) => /^ADR-\d+.*\.md$/.test(name)).sort()) {
  const source = records + '/' + name
  const page = 'decisions/' + name.slice(0, -3).toLowerCase()
  pages.set(source, page)
  const title = readFileSync(join(root, source), 'utf8').match(/^# (ADR-\d+) — (.*)$/m)
  if (!title) throw Error(source + ' has no title')
  menu.push({ text: title[1].slice(4) + ' ' + title[2], link: '/' + page })
}

function target(link, source) {
  if (/^([a-z]+:|#|\/)/.test(link)) return link
  const [path, anchor] = link.split('#')
  const file = posix.normalize(posix.join(posix.dirname(source), path)).replace(/\/$/, '')
  if (file.startsWith('..') || !existsSync(join(root, file))) throw Error(source + ' links to a missing file: ' + link)
  const suffix = anchor ? '#' + anchor : ''
  if (pages.has(file)) return '/' + pages.get(file) + '.md' + suffix
  if (file === records) return '/architecture/decisions.md'
  return [github, statSync(join(root, file)).isDirectory() ? 'tree' : 'blob', 'main', file].join('/') + suffix
}

function convert(text, source) {
  const meta = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1] ?? ''
  const field = (name) => meta.match(new RegExp('^' + name + ': *"?([^"\\n]*)"?$', 'm'))?.[1]
  let body = text.replace(/^---\n[\s\S]*?\n---\n/, '')
  // Code blocks stay as they are.
  body = body.split(/^( *```[\s\S]*?^ *```) *$/m).map((part, i) => i % 2 ? part
    : part.replace(/\]\(([^)\s]+)\)/g, (_, link) => '](' + target(link, source) + ')')).join('')
  if (source.startsWith(records)) {
    const date = field('decision_date')
    body = body.replace(/^(# .*)$/m, '$1\n\n**Status:** ' + field('status') + (date && date !== 'null' ? ', ' + date : '') + '. [Is it built?](/architecture/decisions.md)')
  }
  return '---\neditLink: true\nsource: ' + source + '\n---\n' + body
}

rmSync(out, { recursive: true, force: true })
for (const [source, page] of pages) {
  const file = join(out, page + '.md')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, convert(readFileSync(join(root, source), 'utf8'), source))
}
cpSync(join(site, 'home.md'), join(out, 'index.md'))
mkdirSync(join(out, 'public'), { recursive: true })
cpSync(join(root, 'docs/assets/stranded-icon.svg'), join(out, 'public/icon.svg'))
writeFileSync(join(out, 'decisions.json'), JSON.stringify(menu, null, 2))
console.log('Prepared ' + pages.size + ' pages')
