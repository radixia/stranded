import { readFileSync } from 'node:fs'
import { defineConfig } from 'vitepress'
import { groups } from '../pages.mjs'

const decisions = JSON.parse(readFileSync(new URL('../.content/decisions.json', import.meta.url), 'utf8'))
const sidebar = groups.map(([text, list]) => ({ text, items: list.map(([, page, name]) => ({ text: name, link: '/' + page })) }))
sidebar.splice(3, 0, { text: 'Decision records', collapsed: true, items: decisions })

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
    config(md) {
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
      { text: 'Guides', link: '/guides/evaluate' },
      { text: 'Architecture', link: '/architecture/overview' },
      { text: 'Reference', link: '/reference/quickstart' },
      { text: 'GitHub', link: 'https://github.com/radixia/stranded' },
    ],
    sidebar: [...sidebar, { text: 'Source code', items: [
      { text: 'GitHub repository', link: 'https://github.com/radixia/stranded' },
      { text: 'Report a problem', link: 'https://github.com/radixia/stranded/issues' },
    ] }],
    outline: [2, 3],
    search: { provider: 'local' },
    editLink: { text: 'Edit this page on GitHub', pattern: ({ frontmatter }) => 'https://github.com/radixia/stranded/edit/main/' + frontmatter.source },
    footer: { message: '<a href="https://github.com/radixia/stranded">Stranded on GitHub</a>. Open source under the Apache License 2.0. Independent project, not affiliated with AWS.', copyright: 'Radixia' },
  },
})
