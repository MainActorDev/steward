<script setup lang="ts">
/** One span's bar on the trace's shared time axis (sketch blocks.js:148-152): left and width in percent (minimum
 *  0.4 %), coloured by kind, by a failure, or striped while open (running) or never ended (abandoned). Positions are
 *  set through the CSSOM (`:style`), which the strict CSP allows (no `style` attribute in the HTML). */
import { computed } from 'vue';
import { dur } from '@/format';

const props = defineProps<{ kind: string; status: string; left: number; width: number; open: boolean; fromMs: number; toMs: number | null }>();
const cls = computed(() => [`wf-${props.kind}`, props.status !== 'ok' ? `wf-${props.status}` : '', props.open ? 'wf-open' : '']);
const title = computed(() => `${dur(props.fromMs)} → ${props.toMs === null ? 'still open' : dur(props.toMs)}`);
</script>

<template>
  <span class="wf-bar" :class="cls" :style="{ left: `${left.toFixed(2)}%`, width: `${width.toFixed(2)}%` }" :title="title" data-wf-bar></span>
</template>
