<script setup lang="ts">
/** Approvals (owner pick A1, sketch approvals.js:115-162; plan §11.1 rows 2–3a, §6.4): the project's tool calls waiting
 *  for a person, soonest expiry first; a row opens the call in the right drawer (`?ap=<id>`, the run peek's grammar).
 *  Times count on the server's clock (its `now` in the answer, Done-when 5). States: loading (skeleton rows), error
 *  (problem + Retry), empty (how apps gate tools), "500 of N" past the list cap, the 503 "database busy" callout over
 *  the last list, and the member view (no actions, "Admins decide"). The decision dialogs, races and History follow in
 *  the next chunks. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { TriangleAlert } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { fetchApprovals, keys } from '@/api/queries';
import type { ApprovalRow, Me } from '@/api/types';
import { argNote, isSoon, mmss, serverNow, timeLeft, waitingCount } from '@/approvals';
import { abs, dur, mid, rel } from '@/format';
import { useNow } from '@/lib/now';
import ApprovalDrawer from '@/components/ApprovalDrawer.vue';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import StatusPill from '@/components/StatusPill.vue';

/** where the empty state sends people: the Approvals section of the Console docs */
const DOCS = 'https://github.com/MainActorDev/steward/blob/main/docs/console.md#approvals';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
// the shell's nav badge reads the same key (extra E1)
const q = useQuery({ queryKey: computed(() => keys.approvals(pid.value, 'pending')), queryFn: () => fetchApprovals(pid.value, 'pending') });
const data = computed(() => q.data.value ?? null);
const list = computed<ApprovalRow[]>(() => data.value?.approvals ?? []);
// the server's clock: its `now` at the answer + the time since the answer arrived (never the browser's own date)
const nowServer = computed(() => (data.value ? serverNow(data.value.now, q.dataUpdatedAt.value, local.value) : local.value));
const left = (a: ApprovalRow): number => timeLeft(a, nowServer.value);
// a failed refetch keeps the last list: a 503 shows the "database busy" callout above it (§11.1 row 2)
const busy = computed(() => (data.value && q.isError.value && q.error.value instanceof ApiProblem && q.error.value.status === 503 ? q.error.value : null));

const selectedId = computed(() => (typeof route.query['ap'] === 'string' ? route.query['ap'] : null));
const selected = computed(() => (selectedId.value ? list.value.find((a) => a.id === selectedId.value) ?? null : null));
const setAp = (id: string | null): void => {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, ap: id })) if (typeof v === 'string' && v !== '') next[k] = v;
  void router.push({ query: next });
};
</script>

<template>
  <PageHeader>
    Approvals
    <template #sub><span class="muted">Tool calls waiting for a person · live</span></template>
  </PageHeader>
  <MemberNote v-if="!isAdmin">Members can view the queue. Admins decide.</MemberNote>
  <div v-if="busy" class="callout callout-warning" role="status" data-ap-busy>
    <TriangleAlert class="ic" :size="16" aria-hidden="true" />
    <div><strong>The database is busy ({{ busy.status }} {{ busy.code }})</strong><p>Showing the list from {{ rel(new Date(q.dataUpdatedAt.value).toISOString(), Math.max(local, q.dataUpdatedAt.value)).text }}. The Console retries by itself; decisions may fail until it recovers.</p></div>
  </div>

  <section class="ap-sec" aria-labelledby="ap-h-wait" data-waiting>
    <h2 id="ap-h-wait" class="h-sec">Waiting <span v-if="data" class="muted" data-ap-count>({{ waitingCount(data) }})</span> <span class="muted small">· soonest expiry first</span></h2>
    <SkeletonRows v-if="q.isPending.value" :rows="4" :cols="5" />
    <ProblemBlock v-else-if="!data" :error="q.error.value" :retry="() => q.refetch()" />
    <EmptyState v-else-if="!list.length" title="No tool calls are waiting">
      An app asks here when its model calls a tool listed in <span class="mono">approvals.tools</span>. <a class="link" :href="DOCS">See docs/console.md, Approvals</a>.
    </EmptyState>
    <Table v-else class="tbl-click ap-tbl" data-table="approvals">
      <caption class="sr-only">Tool calls waiting for a decision, soonest expiry first</caption>
      <thead><tr><th scope="col">Tool</th><th scope="col" class="num">Time left</th><th scope="col">Waiting</th><th scope="col">Run</th><th scope="col">Arguments</th></tr></thead>
      <tbody>
        <tr v-for="a in list" :key="a.id" tabindex="0" :data-ap="a.id" :aria-selected="selectedId === a.id ? 'true' : undefined" :aria-label="`${a.tool}, ${mmss(left(a))} left`" @click="setAp(a.id)" @keydown.enter.self="setAp(a.id)">
          <td class="c-name"><span class="mono trunc" :title="a.tool">{{ a.tool }}</span><StatusPill v-if="a.appGone" status="app-gone" /></td>
          <td class="num"><span class="mono" :class="{ 'ap-soon': isSoon(left(a)) }" :title="`expires ${abs(a.expiresAt)} (server clock)`" data-ap-left>{{ mmss(left(a)) }}</span><span v-if="isSoon(left(a))" class="sr-only"> (under a minute)</span></td>
          <td>{{ dur(Math.max(0, nowServer - Date.parse(a.createdAt))) }}</td>
          <td><span class="mono" :title="a.runId">{{ mid(a.runId, 4) }}</span></td>
          <td class="muted small">{{ argNote(a) }}</td>
        </tr>
      </tbody>
    </Table>
  </section>

  <ApprovalDrawer v-if="selected" :key="selected.id" :approval="selected" :project-id="pid" :is-admin="isAdmin" :now-server="nowServer" @close="setAp(null)" />
</template>
