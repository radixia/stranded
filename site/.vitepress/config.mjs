import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitepress'
import { groups } from '../pages.mjs'

const decisions = JSON.parse(readFileSync(new URL('../.content/decisions.json', import.meta.url), 'utf8'))
const sections = groups.map(([text, list]) => ({
  text,
  items: list.map(([, page, name]) => ({ text: name, link: '/' + page })),
}))
const section = (name) => sections.find(({ text }) => text === name)
const architecture = section('Architecture')
const records = { text: 'Decision records', collapsed: true, items: decisions }
const sidebar = sections.flatMap((group) => group === architecture ? [group, records] : [group])

export default defineConfig({
  title: 'Stranded',
  description: 'An open source CLI that puts a human-approved development process for coding agents in your Git repository.',
  lang: 'en-US',
  srcDir: '.content',
  // Radixia surfaces start light. Visitors can switch.
  appearance: { initialValue: 'light' },
  head: [
    ['link', { rel: 'icon', href: '/icon.svg', type: 'image/svg+xml' }],
    // The brand reads data-theme, VitePress sets a class. Keep them together, before the first paint.
    ['script', {}, `{const r=document.documentElement,s=()=>{r.dataset.theme=r.classList.contains('dark')?'dark':'light'};s();new MutationObserver(s).observe(r,{attributeFilter:['class']})}`],
    ['meta', { name: 'theme-color', content: '#050807' }],
  ],
  sitemap: { hostname: 'https://stranded.radixia.ai' },
  // Same anchors as GitHub, so that one link works in both places.
  markdown: {
    theme: { light: 'github-light-high-contrast', dark: 'github-dark-high-contrast' },
    config(md) {
      // Keep hyphens copyable while letting commands and record lists wrap between terms.
      const { text, code_inline } = md.renderer.rules
      const together = '<span class="keep-together">$&</span>'
      md.renderer.rules.text = (...args) => text(...args).replace(/\bADR-\d{4}\b/g, together)
      md.renderer.rules.code_inline = (...args) => code_inline(...args).replace(/--[a-z][\w-]*|\bADR-\d{4}\b/gi, together)

      const fence = md.renderer.rules.fence
      md.renderer.rules.fence = (tokens, i, ...rest) => tokens[i].info.trim() === 'mermaid'
        ? '<Mermaid code="' + encodeURIComponent(tokens[i].content).replace(/'/g, '%27') + '" />' : fence(tokens, i, ...rest)
    },
    anchor: { slugify: (text) => text.trim().toLowerCase().replace(/[^\p{L}\p{N}\p{M}\p{Pc}\- ]/gu, '').replace(/ /g, '-') },
  },
  themeConfig: {
    logo: '/icon.svg',
    nav: [
      { text: 'Get started', link: '/getting-started' },
      { text: 'Guides', items: [
        { items: section('Start here').items.filter(({ link }) => link.startsWith('/guides/')) },
        section('Tutorials'),
      ] },
      { text: 'Reference', items: [{ items: section('Reference').items }, section('Project')] },
      { ...architecture, activeMatch: '^/(architecture|decisions)/' },
      { text: 'GitHub', link: 'https://github.com/radixia/stranded' },
    ],
    sidebarMenuLabel: 'All pages',
    sidebar: [...sidebar, { text: 'Source code', items: [
      { text: 'GitHub repository', link: 'https://github.com/radixia/stranded' },
      { text: 'Report a problem', link: 'https://github.com/radixia/stranded/issues' },
    ] }],
    outline: [2, 3],
    search: {
      provider: 'local',
      // Prefer a named guide or ADR over a section that mentions it repeatedly.
      options: { miniSearch: { searchOptions: { boost: { title: 12, text: 2, titles: 1 } } } },
    },
    notFound: {
      title: 'Page not found',
      quote: 'Check the address or use Search to find a page in the Stranded documentation.',
      linkText: 'Stranded home',
      linkLabel: 'Stranded home',
    },
    editLink: { text: 'Edit this page on GitHub', pattern: ({ frontmatter }) => 'https://github.com/radixia/stranded/edit/main/' + frontmatter.source },
    footer: { message: '<a href="https://github.com/radixia/stranded">Stranded on GitHub</a>. Open source under the Apache License 2.0. Independent project, not affiliated with AWS.', copyright: 'Radixia' },
  },
})
