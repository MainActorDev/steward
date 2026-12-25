<script setup lang="ts">
/** S9 (contract §21.10, OQ6 c; sketch reach.js:322-335 variant A): "Spent this month" with all spend, the state pill,
 *  the "All spend" meter against the soft limit, the "Stoppable spend (Steward apps)" meter against the hard limit (or
 *  "no Steward app"), and the note on what OpenTelemetry apps spent; over the hard limit the note starts with the
 *  released card's stop sentence (owner ruling, D22). A missing limit drops its marker and "of … limit". */
import { STOP_SENTENCE, type BudgetSplit, type SplitMeter } from '@/otlp';
import { usd } from '@/format';
import StatusPill from './StatusPill.vue';

defineProps<{ split: BudgetSplit }>();
const kind = (m: SplitMeter): string => (m.limitWord === 'soft limit' ? 'all' : 'stop');
</script>

<template>
  <div class="bu-meter rc-bcard" data-budget-split>
    <div class="bu-meter-h">
      <div>
        <div class="muted small">Spent this month</div>
        <div class="bu-big mono" data-spent>{{ usd(split.all) }}</div>
      </div>
      <StatusPill v-if="split.pill" :status="split.pill.status" :label="split.pill.label" />
    </div>
    <div v-for="m in split.stopMeter ? [split.allMeter, split.stopMeter] : [split.allMeter]" :key="m.label" class="rc-mrow" :data-meter-row="kind(m)">
      <div class="rc-mrow-h"><span>{{ m.label }}</span><span class="mono"><strong>{{ usd(m.value) }}</strong><template v-if="m.limit !== null">{{ ' ' }}<span class="muted">of {{ m.limitWord }} {{ usd(m.limit) }}</span></template></span></div>
      <div class="rc-track" role="meter" :aria-label="m.label" aria-valuemin="0" :aria-valuemax="m.limit ?? m.value" :aria-valuenow="m.value" :aria-valuetext="m.valueText">
        <span class="rc-fill" :class="`rc-fill-${kind(m)}`" :style="{ width: `${m.pct}%` }" data-fill></span>
        <span v-if="m.markPct !== null" class="rc-mk" :class="m.limitWord === 'hard limit' ? 'rc-mk-hard' : 'rc-mk-soft'" :style="{ left: `${m.markPct}%` }" aria-hidden="true" :title="m.limitWord" data-mark></span>
      </div>
    </div>
    <div v-if="!split.stopMeter" class="rc-mrow" data-meter-row="none"><div class="rc-mrow-h"><span>Stoppable spend (Steward apps)</span><span class="mono muted">no Steward app</span></div></div>
    <p v-if="split.otlpOnly" class="small rc-b-note" data-note><template v-if="split.stopped"><span data-stop-sentence>{{ STOP_SENTENCE }}</span>{{ ' ' }}</template><strong>Hard limit: no effect</strong> — no Steward app in this project to stop. OpenTelemetry apps spent {{ usd(split.otlpUsd) }}: counted for alerts.</p>
    <p v-else class="small rc-b-note" data-note><template v-if="split.stopped"><span data-stop-sentence>{{ STOP_SENTENCE }}</span>{{ ' ' }}</template>OpenTelemetry apps spent {{ usd(split.otlpUsd) }}: counted for alerts, but the Console cannot stop them.</p>
  </div>
</template>
