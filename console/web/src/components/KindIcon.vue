<script setup lang="ts">
/** A span's kind as an icon in its data-viz colour, with the kind in words in the title and for screen readers
 *  (sketch blocks.js:146: `kindDot`). */
import { computed, type Component } from 'vue';
import { Cpu, Share2, Workflow, Wrench } from '@lucide/vue';

const props = defineProps<{ kind: string; word: string }>();
const ICONS: Record<string, Component> = { model: Cpu, tool: Wrench, run: Share2, workflow: Workflow };
const icon = computed(() => ICONS[props.kind] ?? Share2);
// 9.4 (sketch reach.js:117): an OTLP generic span is a grey bar icon (`dataviz-cat-6`)
</script>

<template>
  <span class="kind" :class="`kind-${kind}`" :title="word" data-kind><svg v-if="kind === 'span'" class="ic lucide" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="9" width="16" height="6" rx="1.5" /></svg><component :is="icon" v-else class="ic" :size="14" aria-hidden="true" /><span class="sr">{{ word }}</span></span>
</template>
