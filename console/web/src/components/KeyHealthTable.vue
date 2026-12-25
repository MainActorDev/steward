<script setup lang="ts">
/** Ingest health per active key (sketch admin.js:89-90): project, key label and id, last use, events the app dropped
 *  (instances seen in the last 30 days), rejected items, clock skew and SDK. Skew is a warning pill when |skew| > 5 min
 *  and it was seen in the last 24 h, either sign (P23, plan §10.7 row 31); an older large skew reads muted "last seen
 *  <date>". */
import { Table } from '@/components/ui/table';
import type { SystemKey } from '@/api/types';
import { dur, num } from '@/format';
import RelTime from './RelTime.vue';
import StatusPill from './StatusPill.vue';

/** `contentOn`: project id → its content switch (the "Content refused (24 h)" column says "off" for a project that is off) */
/** stage 9.4 (contract §21.7): one row per key of every scope; a `serve` row shows its label, id and the tag serve,
 *  "Last used" = its last check, and "—" in every health cell (its health fields are null, never 0) */
withDefaults(defineProps<{ keys: SystemKey[]; contentOn?: Record<string, boolean> }>(), { contentOn: () => ({}) });
type K = Extract<SystemKey, { scope: 'ingest' | 'evals' }>;
const refused = (k: K): number => Object.values(k.contentRefused24h).reduce((a, n) => a + n, 0);
const big = (k: K): boolean => k.skewMs !== null && Math.abs(k.skewMs) > 300_000;
</script>

<template>
  <!-- F18 (7.3): the three long headers on two lines, so the nine columns fit at 1280 with room for Linux's wider fonts -->
  <Table data-table="key-health">
    <thead><tr>
      <th scope="col">Project</th><th scope="col">Key</th><th scope="col">Last used</th><th scope="col" class="num">Dropped <br />by app</th>
      <th scope="col" class="num">Rejected</th><th scope="col">Clock skew</th><th scope="col">SDK</th>
      <th scope="col" class="num" title="content items refused in the last 24 h">Content refused <br />(24 h)</th>
      <th scope="col" title="when an app using this key last asked for its budget (GET /v1/budget)">Last budget <br />check</th>
    </tr></thead>
    <tbody>
      <template v-for="k in keys" :key="k.keyId">
      <tr v-if="k.scope === 'serve'" :data-key="k.keyId" data-scope="serve" class="rc-serve">
        <td><span class="mono">{{ k.projectId }}</span></td>
        <td>{{ k.label }} <span class="mono muted small">{{ k.keyId.slice(0, 6) }}</span><span class="rc-tag" title="scope serve: sends no data" data-serve-tag>serve</span></td>
        <td><RelTime :iso="k.lastCheckedAt" empty="never" /></td>
        <td v-for="c in 6" :key="c" :class="{ num: c <= 2 || c === 5 }"><span class="muted">—</span></td>
      </tr>
      <tr v-else :data-key="k.keyId">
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
        <td class="num" data-content-refused>
          <span v-if="contentOn[k.projectId] === false" class="muted" title="content is off for this project">off</span>
          <span v-else-if="refused(k)" class="t-warning">{{ num(refused(k)) }}</span>
          <template v-else>0</template>
        </td>
        <td data-budget-check><RelTime :iso="k.lastBudgetCheckAt" empty="never" /></td>
      </tr>
      </template>
    </tbody>
  </Table>
</template>
