// Approved drawings of pages, and when to compare the product with them. The comparison is in tools/browser.mjs.
import { readFileSync } from 'node:fs'
import { join, posix } from 'node:path'
import { parse } from 'yaml'
import { z } from 'zod'
import { homedir } from 'node:os'
import { dir, type Settings } from '../config.js'
import { g, some } from './checkout.js'

const inside = z.string().min(1).refine((path) => !path.startsWith('/') && !path.split('/').includes('..'), 'stay inside the project')
const page = z.string().regex(/^\/(?!\/)/, 'start with one /')
const size = z.tuple([z.number().int().min(200).max(4000), z.number().int().min(200).max(4000)])
const state = z.strictObject({
  name: z.string().regex(/^[a-z0-9][a-z0-9-]{0,39}$/, 'use lowercase letters, digits and hyphens'),
  // Next to the file that names it. In HTML, everything can be compared. An image only goes to the reviewers.
  mockup: inside.refine((path) => /\.(?:html?|png)$/i.test(path), 'give an .html or .png file'),
  page: page.optional(),
  status: z.number().int().min(100).max(599).default(200),
  // Answers for requests that the page makes in the browser, by URL pattern, to reach states such as an error.
  respond: z.record(z.string().min(1), z.strictObject({ status: z.number().int().min(200).max(599).default(200), body: z.unknown().optional() })).default({}),
})
const file = z.strictObject({
  page,
  // Features of a roadmap that the page needs. It is compared once all of them are there.
  features: z.array(z.string()).default([]),
  sizes: z.array(size).min(1).default([[1280, 800], [375, 812]]),
  states: z.array(state).min(1),
})
export type Mockup = z.infer<typeof file> & { name: string }

export async function readMockups(repo: string, commit: string, folder: string): Promise<Mockup[]> {
  const list = (await g(repo, 'ls-tree', '-r', '-z', '--name-only', commit, '--', folder + '/')).split('\0').filter(Boolean)
  const known = new Set(list)
  const mockups: Mockup[] = []
  for (const path of list.filter((path) => /\.ya?ml$/.test(path))) {
    const { data, error } = file.safeParse(parse(await g(repo, 'show', '--no-textconv', commit + ':' + path)))
    if (!data) throw Error('Mockup ' + path + ': ' + error.issues.map((i) => i.path.join('.') + ' ' + i.message).join('; '))
    const name = posix.relative(folder, path).replace(/\.ya?ml$/, '').replaceAll('/', '-')
    const states = data.states.map((s) => ({ ...s, mockup: posix.join(posix.dirname(path), s.mockup) }))
    const missing = states.map((s) => s.mockup).filter((path) => !known.has(path))
    if (missing.length) throw Error('Mockup ' + path + ' names files that are not committed in ' + folder + ': ' + some(missing))
    if (new Set(states.map((s) => s.name)).size !== states.length) throw Error('Mockup ' + path + ': give each state its own name')
    mockups.push({ ...data, name, states })
  }
  if (new Set(mockups.map((m) => m.name)).size !== mockups.length) throw Error('Two mockup files in ' + folder + ' have the same name')
  return mockups
}

export type Browser = NonNullable<Settings['browser']>
type More = { mockups?: Mockup[]; shots?: string; each?: boolean }
// The command that builds the product, starts it and looks at it.
export const browse = ({ build, start, check, tokens }: Browser, files: string[], { mockups = [], shots, each }: More = {}) => [
  process.execPath, join(dir, 'tools/browser.mjs'),
  JSON.stringify({
    build, start, check, tokens, each, shots,
    mockups: mockups.map(({ features: _, ...m }) => m),
    // The sandbox has a home of its own, where no browser is installed.
    browsers: process.env.PLAYWRIGHT_BROWSERS_PATH || join(homedir(), process.platform === 'darwin' ? 'Library/Caches/ms-playwright' : '.cache/ms-playwright'),
  }),
  ...files,
]
