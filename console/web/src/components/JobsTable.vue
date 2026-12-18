<script setup lang="ts">
/** The Jobs table (sketch admin.js:86-88): job and schedule, the last run's result, start and duration, the last
 *  success, the next run from the scheduler's own rule (P24, so a failing backup reads "in 52 min", not tomorrow), and
 *  the details: a one-line summary, or a failed run's error that expands to its stored details. */
import { Table } from '@/components/ui/table';
import type { SystemResponse } from '@/api/types';
import { dur } from '@/format';
import { jobSummary, scheduleShort } from '@/system';
import { vScrollFocus } from '@/lib/scrollFocus';
import RelTime from './RelTime.vue';
import StatusPill from './StatusPill.vue';

defineProps<{ jobs: SystemResponse['jobs'] }>();
const err = (j: SystemResponse['jobs'][number]): string | null => (typeof j.last?.details['error'] === 'string' ? (j.last.details['error'] as string) : null);
</script>

<template>
  <Table data-table="jobs">
    <thead><tr>
      <th scope="col">Job</th><th scope="col">Last run</th><th scope="col">Started</th><th scope="col" class="num">Took</th>
      <th scope="col">Last success</th><th scope="col">Next</th><th scope="col">Details</th>
    </tr></thead>
    <tbody>
      <tr v-for="j in jobs" :key="j.job" :data-job="j.job">
        <td><span class="mono">{{ j.job }}</span><span class="muted small block" :title="j.schedule">{{ scheduleShort(j.schedule) }}</span></td>
        <td><StatusPill v-if="j.last" :status="j.last.result" /><span v-else class="muted">—</span></td>
        <td><RelTime :iso="j.last?.startedAt ?? null" /></td>
        <td class="num">{{ j.last?.durationMs !== null && j.last?.durationMs !== undefined ? dur(j.last.durationMs) : '—' }}</td>
        <td><RelTime :iso="j.lastOkAt" /></td>
        <td><RelTime :iso="j.nextAt" /></td>
        <td class="c-detail">
          <details v-if="err(j)">
            <summary><span class="trunc t-danger">{{ err(j) }}</span></summary>
            <pre v-scroll-focus class="code small">{{ JSON.stringify(j.last!.details, null, 2) }}</pre>
          </details>
          <span v-else-if="j.last" class="muted small trunc">{{ jobSummary(j) }}</span>
          <span v-else class="muted">—</span>
        </td>
      </tr>
    </tbody>
  </Table>
</template>
