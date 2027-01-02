<script setup>
import { onMounted, ref, watch } from 'vue'
import { useData } from 'vitepress'

const props = defineProps({ code: String })
const { isDark } = useData()
// Wide diagrams would shrink until nobody can read them. Top to bottom fits the column.
const source = decodeURIComponent(props.code).replace(/^flowchart LR/, 'flowchart TB')
const svg = ref('')
let count = 0

async function draw() {
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({ startOnLoad: false, securityLevel: 'strict', theme: isDark.value ? 'dark' : 'neutral', fontFamily: 'Inter, sans-serif' })
  svg.value = (await mermaid.render('diagram-' + Math.random().toString(36).slice(2) + count++, source)).svg
}
onMounted(draw)
watch(isDark, draw)
</script>

<template>
  <div v-if="svg" class="diagram" v-html="svg" />
  <pre v-else class="diagram">{{ source }}</pre>
</template>
