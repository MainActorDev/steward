<script setup lang="ts">
/** The waterfall's time axis (sketch blocks.js:153): 0, ¼, ½, ¾ and the run's whole span; below 760 px only the ends. */
import { computed } from 'vue';
import { axisTicks } from '@/trace';

const props = defineProps<{ total: number }>();
const ticks = computed(() => axisTicks(props.total));
</script>

<template>
  <div class="wf-axis" aria-hidden="true" data-wf-axis><span v-for="t in ticks" :key="t.at" :style="{ left: `${t.at}%` }">{{ t.label }}</span></div>
</template>
