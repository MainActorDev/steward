<script setup lang="ts">
/** A cost (sketch core.js:37-41): "unpriced" when no priced row exists (never $0.00), else the amount plus how many
 *  model calls had no price. */
import { computed } from 'vue';
import { costCell } from '@/format';

const props = withDefaults(defineProps<{ cost: number | null; unpricedCalls?: number; compact?: boolean }>(), { unpricedCalls: 0, compact: false });
const c = computed(() => costCell(props.cost, props.unpricedCalls, props.compact));
</script>

<template>
  <span v-if="c.kind === 'unpriced'" class="unpriced" title="No price is known for these model calls; they are not counted in totals">unpriced</span>
  <span v-else><span :title="c.title">{{ c.text }}</span><span v-if="c.plus && c.plusSr" class="unpriced-plus unpriced-plus-c" :title="c.plusTitle ?? undefined"><span aria-hidden="true">{{ c.plus }}</span><span class="sr-only">{{ c.plusSr }}</span></span><span v-else-if="c.plus" class="unpriced-plus" :title="c.plusTitle ?? undefined">{{ c.plus }}</span></span>
</template>
