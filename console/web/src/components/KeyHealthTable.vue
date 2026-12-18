<script setup lang="ts">
/** Ingest health per active key (sketch admin.js:89-90): project, key label and id, last use, events the app dropped
 *  (instances seen in the last 30 days), rejected items, clock skew and SDK. Skew is a warning pill when |skew| > 5 min
 *  and it was seen in the last 24 h, either sign (P23, plan §10.7 row 31); an older large skew reads muted "last seen
 *  <date>". */
import { Table } from '@/components/ui/table';
import type { SystemResponse } from '@/api/types';
import { dur, num } from '@/format';
import RelTime from './RelTime.vue';
import StatusPill from './StatusPill.vue';

defineProps<{ keys: SystemResponse['keys'] }>();
type K = SystemResponse['keys'][number];
const big = (k: K): boolean => k.skewMs !== null && Math.abs(k.skewMs) > 300_000;
</script>

<template>
  <Table data-table="key-health">
    <thead><tr>
      <th scope="col">Project</th><th scope="col">Key</th><th scope="col">Last used</th><th scope="col" class="num">Dropped by app</th>
      <th scope="col" class="num">Rejected</th><th scope="col">Clock skew</th><th scope="col">SDK</th>
    </tr></thead>
    <tbody>
      <tr v-for="k in keys" :key="k.keyId" :data-key="k.keyId">
        <td><span class="mono">{{ k.projectId }}</span></td>
        <td>{{ k.label }} <span class="mono muted small">{{ k.keyId.slice(0, 6) }}</span></td>
        <td><RelTime :iso="k.lastUsedAt" empty="never" /></td>
        <td class="num"><span v-if="k.dropped" class="t-warning">{{ num(k.dropped) }}</span><template v-else>0</template></td>
        <td class="num">{{ num(k.rejected) }}</td>
        <td data-skew>
          <span v-if="k.skewMs === null" class="muted">—</span>
          <StatusPill v-else-if="k.skewFlagged" status="warn" :label="`${Math.round(Math.abs(k.skewMs) / 60000)} min off`" />
          <span v-else-if="big(k) && k.skewSeenAt" class="muted small">{{ Math.round(Math.abs(k.skewMs) / 60000) }} min, last seen {{ k.skewSeenAt.slice(0, 10) }}</span>
          <span v-else class="muted">{{ dur(Math.abs(k.skewMs)) }}</span>
        </td>
        <td class="mono">{{ k.sdkVersion ?? '—' }}</td>
      </tr>
    </tbody>
  </Table>
</template>
