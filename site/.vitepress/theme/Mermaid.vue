<script setup>
import { onMounted, ref, watch, watchPostEffect } from 'vue'
import { useData } from 'vitepress'

const props = defineProps({ code: String })
const { isDark } = useData()
// Wide diagrams would shrink until nobody can read them. Top to bottom fits the column.
const source = decodeURIComponent(props.code).replace(/^flowchart LR/, 'flowchart TB')
const svg = ref('')
const diagram = ref()
const wide = ref(false)
const enlarged = ref(false)
let count = 0

// Show the whole diagram first. Offer full size when fitting shrinks 16px labels below 13px.
watchPostEffect((cleanup) => {
  const box = diagram.value
  if (!box || !svg.value) return
  const width = box.querySelector('svg').viewBox.baseVal.width
  box.style.setProperty('--diagram-width', width + 'px')
  const observer = new ResizeObserver(([entry]) => {
    wide.value = entry.contentRect.width < width * 13 / 16
    if (!wide.value) enlarged.value = false
    if (enlarged.value) box.scrollLeft = (box.scrollWidth - box.clientWidth) / 2
  })
  observer.observe(box)
  cleanup(() => observer.disconnect())
})

async function draw() {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: 'strict',
    theme: isDark.value ? 'dark' : 'neutral',
    themeVariables: { fontSize: '16px' },
    fontFamily: 'Inter, sans-serif',
    flowchart: { nodeSpacing: 28, rankSpacing: 36 },
  })
  svg.value = (await mermaid.render('diagram-' + Math.random().toString(36).slice(2) + count++, source)).svg
}
onMounted(draw)
watch(isDark, draw)
</script>

<template>
  <div class="diagram">
    <button v-if="wide" type="button" @click="enlarged = !enlarged">
      {{ enlarged ? 'Fit diagram to width' : 'Enlarge diagram' }}
    </button>
    <div v-if="svg" ref="diagram" class="diagram-view" :class="{ enlarged }"
      :tabindex="enlarged ? 0 : undefined" role="region"
      :aria-label="enlarged ? 'Diagram, scroll horizontally' : 'Diagram'" v-html="svg" />
    <pre v-else>{{ source }}</pre>
  </div>
</template>
