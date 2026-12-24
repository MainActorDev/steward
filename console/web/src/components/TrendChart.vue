<script setup lang="ts">
/** "Pass rate per run" (owner pick E1, sketch evals.js:117-143; contract §20.11): the range switch (`?range=`), the
 *  agent-version filter (`?ver=`), "Show as table" (`?tbl=1`) and the plain-SVG chart — points coloured AND shaped by
 *  verdict (pass circle, fail diamond, no-gate hollow circle), a thin line through them, the gate's minimum as a
 *  dashed line, HTML axis labels outside the SVG (legible at 375 px) and the legend row under it; one run gets its
 *  note; more than 500 runs in the range draw the daily min–max band and mean (D29). The text table pages the runs list
 *  under the same filters, 20 at a time (owner ruling G4; the page fetches it). The page owns the URL; this emits. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { ChevronDown } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import type { EvalRunRow, EvalSuiteResponse } from '@/api/types';
import { evalPct, verdictPill } from '@/evals';
import { axisFloor, dailyPaths, H, runMarks, W, yOf, yTicks } from '@/evalTrend';
import { abs, num } from '@/format';
import SkeletonRows from '@/components/SkeletonRows.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import StatusPill from '@/components/StatusPill.vue';

const props = defineProps<{
  trend: EvalSuiteResponse['trend'];
  /** the gate's minimum pass rate (the dashed line and its legend item); null without one */
  minPassRate: number | null;
  /** the suite's agent (the version filter is shown only with one) and its versions, newest first */
  agentId: string | null;
  versions: string[];
  version: string | null;
  table: boolean;
  now: number;
  /** the project, for the version links of the text table */
  pid: string;
  /** the text table's rows: the runs list under the same filters, 20 per page (owner ruling G4), newest first */
  tableRows?: EvalRunRow[];
  tableTotal?: number;
  tableMore?: boolean;
  tableLoading?: boolean;
  /** the table's first page failed: the problem block (a later page keeps the rows, as the runs table) */
  tableError?: unknown;
}>();
const emit = defineEmits<{ range: ['30' | '90' | '365']; version: [string | null]; table: [boolean]; more: []; retry: [] }>();
const RANGES: ['30' | '90' | '365', string][] = [['30', '30 days'], ['90', '90 days'], ['365', '365 days']];
const days = computed(() => props.trend.range);
const dense = computed(() => props.trend.mode === 'daily');
const lo = computed(() => axisFloor([
  ...props.trend.points.map((p) => p.passRate), ...props.trend.buckets.map((b) => b.minPassRate), ...(props.minPassRate !== null ? [props.minPassRate] : []),
]));
const runs = computed(() => runMarks(props.trend.points, props.now, days.value, lo.value));
const band = computed(() => (dense.value ? dailyPaths(props.trend.buckets, props.now, days.value, lo.value) : null));
const minY = computed(() => (props.minPassRate !== null ? Math.round(yOf(props.minPassRate, lo.value) * 10) / 10 : null));
const verHref = (v: string): string => `/p/${encodeURIComponent(props.pid)}/agents/${encodeURIComponent(props.agentId ?? '')}/versions/${encodeURIComponent(v)}`;
const markTitle = (m: { at: string; passRate: number; verdict: string }): string => `${abs(m.at)} · ${evalPct(m.passRate)} · ${m.verdict}`;
</script>

<template>
  <div class="row-gap ev-tr-f">
    <span class="seg" role="group" aria-label="Range" data-ev-range><button v-for="[v, l] in RANGES" :key="v" type="button" :aria-pressed="String(days) === v" :data-val="v" @click="emit('range', v)">{{ l }}</button></span>
    <label v-if="agentId" class="select-wrap"><span class="sr">Agent version</span><select aria-label="Agent and version" :value="version ?? ''" data-ev-ver @change="emit('version', ($event.target as HTMLSelectElement).value || null)"><option value="">{{ agentId }} · all versions</option><option v-for="v in versions" :key="v" :value="v">{{ agentId }} v{{ v }}</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></label>
    <Button variant="ghost" size="sm" :aria-pressed="table" data-ev-table @click="emit('table', !table)">{{ table ? 'Show chart' : 'Show as table' }}</Button>
  </div>
  <template v-if="table">
    <SkeletonRows v-if="tableLoading && !tableRows?.length" :rows="8" :cols="4" />
    <ProblemBlock v-else-if="tableError && !tableRows?.length" :error="tableError" :retry="() => emit('retry')" title="Couldn't load this suite" />
    <Table v-else class="ev-trend-t" data-table="eval-trend">
      <caption class="sr-only">Pass rate per run</caption>
      <thead><tr><th scope="col">Run</th><th scope="col">Version</th><th scope="col">Verdict</th><th scope="col" class="num">Pass rate</th></tr></thead>
      <tbody>
        <tr v-for="p in tableRows ?? []" :key="p.id" :data-run="p.id">
          <td>{{ abs(p.receivedAt) }}</td>
          <td><RouterLink v-if="agentId && p.agentVersion" class="link mono" :to="verHref(p.agentVersion)" :title="`${agentId} version ${p.agentVersion}`">v{{ p.agentVersion }}</RouterLink><span v-else class="muted">—</span></td>
          <td><StatusPill :status="verdictPill(p.verdict).status" :label="verdictPill(p.verdict).label" /></td>
          <td class="num">{{ evalPct(p.passRate) }}</td>
        </tr>
      </tbody>
    </Table>
    <div v-if="!(tableError && !tableRows?.length)" class="pager">
      <span class="muted small" data-ev-table-count>{{ num((tableRows ?? []).length) }} of {{ num(tableTotal ?? trend.runs) }} runs · newest first</span>
      <button v-if="tableMore" type="button" class="btn btn-secondary btn-sm" :disabled="tableLoading" :aria-busy="tableLoading || undefined" data-ev-table-more @click="emit('more')">Load more</button>
    </div>
  </template>
  <template v-else>
    <p v-if="dense" class="small muted ev-dense" data-ev-dense>{{ num(trend.runs) }} runs in {{ days }} days: showing the daily mean and range. Use the table for single runs.</p>
    <figure class="ev-chart" data-chart>
      <div class="ev-plot">
        <span v-for="t in yTicks(lo)" :key="t.v" class="ev-yl" :style="{ top: `${t.topPct}%` }">{{ evalPct(t.v) }}</span>
        <svg :viewBox="`0 0 ${W} ${H}`" preserveAspectRatio="none" role="img" :aria-label="`Pass rate per run over ${days} days; ${trend.runs} runs`" data-chart-svg>
          <line v-if="minY !== null" class="ev-min" x1="0" :x2="W" :y1="minY" :y2="minY" data-ev-min />
          <template v-if="band"><path class="ev-band" :d="band.band" data-ev-band /><path class="ev-line" :d="band.mean" data-ev-mean /></template>
          <template v-else>
            <path v-if="runs.line" class="ev-line" :d="runs.line" />
            <template v-for="m in runs.marks" :key="m.runId">
              <rect v-if="m.verdict === 'fail'" class="ev-pt ev-pt-fail" :x="m.cx - 5" :y="m.cy - 5" width="10" height="10" :transform="`rotate(45 ${m.cx} ${m.cy})`" :data-pt="m.runId"><title>{{ markTitle(m) }}</title></rect>
              <circle v-else class="ev-pt" :class="m.verdict === 'pass' ? 'ev-pt-pass' : 'ev-pt-none'" :cx="m.cx" :cy="m.cy" r="5" :data-pt="m.runId"><title>{{ markTitle(m) }}</title></circle>
            </template>
          </template>
        </svg>
      </div>
      <div class="ev-xl small muted"><span>{{ days }} days ago</span><span>now</span></div>
      <div class="ev-legend small" :aria-hidden="dense" data-ev-legend>
        <template v-if="dense"><span><span class="ev-k ev-k-band" />daily min–max</span><span><span class="ev-k ev-k-line" />daily mean</span></template>
        <template v-else><span><span class="ev-k ev-k-pass" />pass</span><span><span class="ev-k ev-k-fail" />fail</span><span><span class="ev-k ev-k-none" />no gate</span></template>
        <span v-if="minPassRate !== null"><span class="ev-k ev-k-min" />min pass rate {{ evalPct(minPassRate) }}</span>
      </div>
    </figure>
    <p v-if="trend.runs === 1" class="small muted" data-ev-one>One run so far; the trend fills in as CI posts more.</p>
  </template>
</template>
