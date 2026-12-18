<script setup lang="ts">
/** The Usage KPIs (sketch blocks.js:236-242): cost (or "unpriced" when nothing in the range has a price), tokens,
 *  model calls and unpriced calls, each against the previous period of the same length (plan §10.7 row 28); the cost
 *  says how many calls and tokens it excludes. */
import { computed } from 'vue';
import type { UsageResponse } from '@/api/types';
import { delta, num, tok, usd } from '@/format';

const props = defineProps<{ usage: UsageResponse }>();
const days = computed(() => Number(props.usage.range.replace('d', '')));
const tot = computed(() => props.usage.totals);
const prev = computed(() => props.usage.previous);
const allUnpriced = computed(() => tot.value.calls > 0 && tot.value.costUsd === null);
const d = (cur: number, p: number | null) => (p === null ? null : delta(cur, p, days.value));
const tokens = computed(() => tok(tot.value.tokens));
const unpTok = computed(() => tok(tot.value.unpricedTokens));
const kpis = computed(() => [
  { id: 'cost', delta: allUnpriced.value ? null : d(tot.value.costUsd ?? 0, prev.value.costUsd) },
  { id: 'tokens', delta: d(tot.value.tokens, prev.value.tokens) },
  { id: 'calls', delta: d(tot.value.calls, prev.value.calls) },
  { id: 'unpriced', delta: d(tot.value.unpricedCalls, prev.value.unpricedCalls) },
]);
</script>

<template>
  <div class="kpis" data-kpis>
    <div class="kpi" data-kpi="cost">
      <span class="kpi-label">Cost</span>
      <span class="kpi-value"><span v-if="allUnpriced" class="unpriced">unpriced</span><template v-else>{{ usd(tot.costUsd ?? 0) }}</template></span>
      <span class="kpi-sub"><template v-if="allUnpriced">no model in this range has a price</template><template v-else><span v-if="kpis[0]!.delta" class="delta" :class="`delta-${kpis[0]!.delta.tone}`" title="previous period">{{ kpis[0]!.delta.text }}</span><span class="muted small"> · excludes {{ num(tot.unpricedCalls) }} unpriced calls (<span :title="unpTok.title ?? undefined">{{ unpTok.text }}</span> tokens)</span></template></span>
    </div>
    <div class="kpi" data-kpi="tokens">
      <span class="kpi-label">Tokens</span>
      <span class="kpi-value"><span :title="tokens.title ?? undefined">{{ tokens.text }}</span></span>
      <span class="kpi-sub"><span v-if="kpis[1]!.delta" class="delta" :class="`delta-${kpis[1]!.delta.tone}`" title="previous period">{{ kpis[1]!.delta.text }}</span></span>
    </div>
    <div class="kpi" data-kpi="calls">
      <span class="kpi-label">Model calls</span>
      <span class="kpi-value">{{ num(tot.calls) }}</span>
      <span class="kpi-sub"><span v-if="kpis[2]!.delta" class="delta" :class="`delta-${kpis[2]!.delta.tone}`" title="previous period">{{ kpis[2]!.delta.text }}</span></span>
    </div>
    <div class="kpi" data-kpi="unpriced">
      <span class="kpi-label">Unpriced calls</span>
      <span class="kpi-value">{{ num(allUnpriced ? tot.calls : tot.unpricedCalls) }}</span>
      <span class="kpi-sub"><span v-if="kpis[3]!.delta" class="delta" :class="`delta-${kpis[3]!.delta.tone}`" title="previous period">{{ kpis[3]!.delta.text }}</span></span>
    </div>
  </div>
</template>
