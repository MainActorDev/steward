<script setup lang="ts">
/** The runs table (sketch variant-a.js:60-68, blocks.js:90-101): the pinned "Running now (N)" group with each running
 *  run's agent and current span (not narrowed by the filters, as drawn: plan §10.7 row 9), then "Finished". A row
 *  opens the run peek drawer (click or Enter); the selected row is marked. */
import type { RunRow } from '@/api/types';
import { Clock } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import RunRowCells from './RunRowCells.vue';

const props = defineProps<{ runs: RunRow[]; running: RunRow[]; runningTotal: number; selected: string | null }>();
const emit = defineEmits<{ peek: [runId: string] }>();
const now = (r: RunRow): string => (r.current ? [r.current.name, r.current.label].filter(Boolean).join(' ') : '—');
const label = (r: RunRow): string => `Run ${r.runId} by ${r.agentId ?? 'no agent'}`;
const sel = (r: RunRow): 'true' | undefined => (props.selected === r.runId ? 'true' : undefined);
</script>

<template>
  <Table class="tbl-runs tbl-click" data-table="runs">
    <thead><tr>
      <th scope="col">Status</th><th scope="col">Started</th><th scope="col">Agent</th><th scope="col" class="ag-c-ver">Version</th><th scope="col" class="sv-c-caller">Caller</th><th scope="col" class="num">Duration</th><th scope="col" class="num">Cost</th>
      <th scope="col" class="num">Tokens</th><th scope="col" class="num" title="model calls / tool calls">Calls</th><th scope="col">Run</th><th scope="col">Session</th>
    </tr></thead>
    <template v-if="running.length">
      <tbody class="a-group" data-running>
        <tr class="a-group-row"><th colspan="11" scope="rowgroup"><Clock class="ic" :size="14" aria-hidden="true" />Running now <span class="muted">({{ runningTotal }})</span> <span class="muted small">· {{ running.map((r) => `${r.agentId ?? '—'}: ${now(r)}`).join(' · ') }}</span></th></tr>
        <tr v-for="r in running" :key="r.runId" tabindex="0" :data-run="r.runId" :aria-selected="sel(r)" :aria-label="label(r)" @click="emit('peek', r.runId)" @keydown.enter.self="emit('peek', r.runId)"><RunRowCells :run="r" /></tr>
      </tbody>
      <tbody data-finished>
        <tr class="a-group-row"><th colspan="11" scope="rowgroup">Finished</th></tr>
        <tr v-for="r in runs" :key="r.runId" tabindex="0" :data-run="r.runId" :aria-selected="sel(r)" :aria-label="label(r)" @click="emit('peek', r.runId)" @keydown.enter.self="emit('peek', r.runId)"><RunRowCells :run="r" /></tr>
      </tbody>
    </template>
    <tbody v-else data-finished>
      <tr v-for="r in runs" :key="r.runId" tabindex="0" :data-run="r.runId" :aria-selected="sel(r)" :aria-label="label(r)" @click="emit('peek', r.runId)" @keydown.enter.self="emit('peek', r.runId)"><RunRowCells :run="r" /></tr>
    </tbody>
  </Table>
</template>
