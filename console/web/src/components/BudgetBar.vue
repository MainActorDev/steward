<script setup lang="ts">
/** The month-to-date meter (sketch budgets.js:65-89, budgets.css; contract §18.2): "Spent this month", the state pill, a
 *  plain-SVG bar (no chart library) with a marker per set limit and a legend row (Spent · Soft · Hard, no axis labels),
 *  the "calls stopped" line over the hard limit, the limits, the period line and the unpriced share. One scale for
 *  every state: the highest set limit sits at 80 %, so spend past the hard limit fills the bar beyond its marker. */
import { computed } from 'vue';
import { CircleX, Info } from '@lucide/vue';
import type { BudgetResponse } from '@/api/types';
import { meterPct, meterScale, monthJustStarted, periodLine, STATE_PILL } from '@/budget';
import { num, usd } from '@/format';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ data: BudgetResponse; now?: number; timeZone?: string }>();
const b = computed(() => props.data.budget);
const top = computed(() => meterScale(b.value.softUsd, b.value.hardUsd));
const over = computed(() => b.value.hardUsd !== null && b.value.spentUsd > b.value.hardUsd);
const fill = computed(() => (over.value ? 100 : meterPct(b.value.spentUsd, top.value)));
const ticks = computed(() => (['soft', 'hard'] as const)
  .map((k) => ({ k, v: k === 'soft' ? b.value.softUsd : b.value.hardUsd }))
  .filter((t): t is { k: 'soft' | 'hard'; v: number } => t.v !== null)
  .map((t) => ({ ...t, pct: meterPct(t.v, top.value) })));
// the meter's maximum is the hard limit; with only a soft limit set, the soft one
const maxLimit = computed(() => (b.value.hardUsd !== null ? { v: b.value.hardUsd, k: 'hard' } : { v: b.value.softUsd ?? 0, k: 'soft' }));
const valueText = computed(() => `${usd(b.value.spentUsd)} of the ${usd(maxLimit.value.v)} ${maxLimit.value.k} limit`);
const pill = computed(() => STATE_PILL[b.value.state]);
const period = computed(() => periodLine(b.value.periodStart, b.value.periodEnd, props.timeZone));
const justStarted = computed(() => monthJustStarted(b.value, props.data.calls, props.now));
</script>

<template>
  <div class="bu-meter" data-budget-meter :data-state="b.state">
    <div class="bu-meter-h">
      <div>
        <div class="muted small">Spent this month</div>
        <div class="bu-big mono" data-spent><span :title="`${b.spentUsd} USD`">{{ usd(b.spentUsd) }}</span></div>
      </div>
      <StatusPill :status="pill.status" :label="pill.label" />
    </div>
    <template v-if="b.state !== 'none'">
      <div class="bu-bar" role="meter" aria-label="Spend this month" aria-valuemin="0" :aria-valuemax="maxLimit.v" :aria-valuenow="b.spentUsd" :aria-valuetext="valueText" data-bar>
        <svg class="bu-svg" width="100%" height="20" aria-hidden="true" focusable="false">
          <rect class="bu-track" x="0" y="4" width="100%" height="12" rx="4" />
          <rect :class="`bu-fill-${b.state}`" x="0" y="4" :width="`${fill}%`" height="12" rx="4" data-fill />
          <g v-for="t in ticks" :key="t.k" :data-tick="t.k">
            <rect class="bu-halo" :x="`${t.pct}%`" y="-2" width="6" height="24" transform="translate(-3 0)" />
            <rect class="bu-tick" :x="`${t.pct}%`" y="0" width="2" height="20" transform="translate(-1 0)" />
          </g>
        </svg>
      </div>
      <ul class="bu-legend small" data-legend>
        <li><span class="bu-key bu-key-fill" :class="`bu-fill-${b.state}`" aria-hidden="true"></span>Spent <span class="mono">{{ usd(b.spentUsd) }}</span></li>
        <li v-if="b.softUsd !== null"><span class="bu-key bu-key-tick" aria-hidden="true"></span>Soft <span class="mono">{{ usd(b.softUsd) }}</span></li>
        <li v-if="b.hardUsd !== null"><span class="bu-key bu-key-tick" aria-hidden="true"></span>Hard <span class="mono">{{ usd(b.hardUsd) }}</span></li>
      </ul>
    </template>
    <p v-if="b.state === 'hard'" class="bu-stop" data-stopped><CircleX class="ic" :size="14" aria-hidden="true" />Model calls are stopped for apps using the budget guard, until the limit is raised or the month ends (UTC).</p>
    <p v-if="b.state === 'none'" class="muted small" data-no-limits>No limits are set. Spend is still counted; set a soft limit to get an alert, a hard limit to stop model calls.</p>
    <dl class="bu-lims">
      <div class="bu-lim"><dt>Soft limit</dt><dd><span v-if="b.softUsd === null" class="muted">not set</span><span v-else class="mono">{{ usd(b.softUsd) }}</span></dd></div>
      <div class="bu-lim"><dt>Hard limit</dt><dd><span v-if="b.hardUsd === null" class="muted">not set</span><span v-else class="mono">{{ usd(b.hardUsd) }}</span></dd></div>
    </dl>
    <p class="bu-period muted small" data-period>{{ period }}<template v-if="justStarted"> · the month just started: spend is back to $0.00</template></p>
    <div v-if="data.unpricedCalls > 0" class="callout callout-info bu-unpriced" role="status" data-unpriced>
      <Info class="ic" :size="16" aria-hidden="true" />
      <div><p>{{ num(data.unpricedCalls) }} of {{ num(data.calls) }} calls this month have no price and are not counted.</p></div>
    </div>
  </div>
</template>
