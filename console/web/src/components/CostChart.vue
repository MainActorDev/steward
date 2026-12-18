<script setup lang="ts">
/** The daily stacked bar chart (sketch blocks.js:243-255; S3: plain SVG, no chart library): cost per day by model, or
 *  tokens per day when nothing is priced; three y ticks (0, ½, max × 1.1), the first, ⅓, ⅔ and last day on the x axis,
 *  a `<title>` on every bar, `role="img"` with a label naming the range and the grouping, and a legend that names a model
 *  without a price as "(unpriced, not drawn)". Colours are classes on the `dataviz-cat-*` tokens (no style attribute:
 *  CSP). */
import { computed } from 'vue';
import type { UsageResponse } from '@/api/types';
import { chart, H, PAD, W } from '@/usageChart';

const props = defineProps<{ usage: UsageResponse }>();
const c = computed(() => chart(props.usage));
</script>

<template>
  <figure class="chart" data-chart>
    <figcaption><strong>{{ c.caption }}</strong><span class="muted small">{{ c.sub }}</span></figcaption>
    <svg :viewBox="`0 0 ${W} ${H}`" role="img" :aria-label="c.ariaLabel" data-chart-svg>
      <template v-for="t in c.ticks" :key="t.y">
        <text x="0" :y="(t.y + 4).toFixed(1)" class="axis-t">{{ t.label }}</text>
        <line :x1="PAD" :x2="W" :y1="t.y.toFixed(1)" :y2="t.y.toFixed(1)" class="grid-l" />
      </template>
      <rect v-for="b in c.bars" :key="`${b.day}|${b.model}`" :x="b.x.toFixed(1)" :y="b.y.toFixed(1)" :width="b.w.toFixed(1)" :height="b.h.toFixed(1)" rx="1" :class="`dv-${b.cat}`" :data-model="b.model"><title>{{ b.title }}</title></rect>
      <text v-for="x in c.xLabels" :key="x.label" :x="x.x.toFixed(1)" :y="H - 4" class="axis-t" :text-anchor="x.anchor">{{ x.label }}</text>
    </svg>
    <div class="legend" data-legend>
      <span v-for="l in c.legend" :key="l.model" class="lg"><span class="lg-sw" :class="`dv-${l.cat}`"></span><span class="mono">{{ l.model }}</span><template v-if="l.notDrawn"> <span class="muted small">(unpriced, not drawn)</span></template></span>
    </div>
  </figure>
</template>
