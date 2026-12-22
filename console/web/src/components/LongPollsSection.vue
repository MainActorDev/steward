<script setup lang="ts">
/** System's "Approval long-polls" section (sketch approvals.js:234-243; plan §11.1 row 10, Done-when 8): the open polls
 *  against the instance cap and the per-project cap, a warning per project at its cap, and the projects with parked
 *  polls (busiest first, as the server sends them). Read from `/api/system` `longPolls` — never the SSE stream count. */
import { computed } from 'vue';
import { TriangleAlert } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import type { SystemResponse } from '@/api/types';

const props = defineProps<{ longPolls: SystemResponse['longPolls'] }>();
const rows = computed(() => props.longPolls.byProject.filter((p) => p.open > 0));
const full = computed(() => rows.value.filter((p) => p.open >= props.longPolls.perProjectCap));
</script>

<template>
  <section class="sys-sec" aria-labelledby="sys-ap" data-long-polls>
    <h2 id="sys-ap" class="h-sec">Approval long-polls</h2>
    <div v-for="p in full" :key="p.projectId" class="callout callout-warning" role="status" data-polls-full>
      <TriangleAlert class="ic" :size="16" aria-hidden="true" />
      <div><strong>{{ p.projectId }} is at its cap of {{ longPolls.perProjectCap }} waiting polls.</strong><p>Its apps get 503 APPROVAL_WAITS_FULL and retry until each call expires. Raise <code class="mono ap-brk">STEWARD_CONSOLE_APPROVAL_WAITS_PER_PROJECT</code> if this is normal load.</p></div>
    </div>
    <p class="muted small ap-sys-lead" data-polls-lead>{{ longPolls.open }} of {{ longPolls.cap }} open on this instance · at most {{ longPolls.perProjectCap }} per project. A waiting poll holds no database connection.</p>
    <Table v-if="rows.length" class="ap-sys" data-table="long-polls">
      <thead><tr><th scope="col">Project</th><th scope="col" class="num">Open polls</th><th scope="col" class="num">Project cap</th></tr></thead>
      <tbody>
        <tr v-for="p in rows" :key="p.projectId" :data-project="p.projectId">
          <td class="mono">{{ p.projectId }}</td>
          <td class="num" :class="{ 't-warning': p.open >= longPolls.perProjectCap }">{{ p.open }}</td>
          <td class="num">{{ longPolls.perProjectCap }}</td>
        </tr>
      </tbody>
    </Table>
    <p v-else class="muted" data-polls-none>No app is waiting for an approval.</p>
  </section>
</template>
