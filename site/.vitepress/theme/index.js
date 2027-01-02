import theme from 'vitepress/theme-without-fonts'
import '@radixia/brand/tokens.css'
import '@radixia/brand/fonts.css'
import './style.css'
import Mermaid from './Mermaid.vue'

export default { extends: theme, enhanceApp: ({ app }) => app.component('Mermaid', Mermaid) }
