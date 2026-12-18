<script setup lang="ts">
/** A span's kind as an icon in its data-viz colour, with the kind in words in the title and for screen readers
 *  (sketch blocks.js:146: `kindDot`). */
import { computed, type Component } from 'vue';
import { Cpu, Share2, Workflow, Wrench } from '@lucide/vue';

const props = defineProps<{ kind: string; word: string }>();
const ICONS: Record<string, Component> = { model: Cpu, tool: Wrench, run: Share2, workflow: Workflow };
const icon = computed(() => ICONS[props.kind] ?? Share2);
</script>

<template>
  <span class="kind" :class="`kind-${kind}`" :title="word" data-kind><component :is="icon" class="ic" :size="14" aria-hidden="true" /><span class="sr">{{ word }}</span></span>
</template>
