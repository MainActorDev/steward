<script setup lang="ts">
/** The session drawer (sketch variant-a.js:121-127): the session id, Runs, first → last start, Tokens, Cost, then every
 *  run of the session oldest first (the "Run content" box, 4.3, content.js:270, sits above that list) (a sub-run indented under its parent, plan §9.5), each row opening its trace. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { Layers, X } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import { fetchSession, keys } from '@/api/queries';
import type { RunRow } from '@/api/types';
import { abs, tok } from '@/format';
import ContentBox from './ContentBox.vue';
import CostCell from './CostCell.vue';
import ProblemBlock from './ProblemBlock.vue';
import RelTime from './RelTime.vue';
import SideDrawer from './SideDrawer.vue';
import SkeletonBlock from './SkeletonBlock.vue';
import StatusPill from './StatusPill.vue';

const props = withDefaults(defineProps<{ projectId: string; sessionId: string; isAdmin?: boolean }>(), { isAdmin: false });
const emit = defineEmits<{ close: [] }>();
const router = useRouter();
const q = useQuery({ queryKey: computed(() => keys.session(props.projectId, props.sessionId)), queryFn: () => fetchSession(props.projectId, props.sessionId) });
const s = computed(() => q.data.value?.session ?? null);
const t = computed(() => tok(s.value?.tokens ?? 0));
/** depth of each run under its parent within this session (the drawer's indent) */
const depth = computed(() => {
  const runs = q.data.value?.runs ?? [];
  const by = new Map(runs.map((r) => [r.runId, r]));
  const d = (r: RunRow, n = 0): number => (r.parentRunId && by.has(r.parentRunId) && n < 20 ? d(by.get(r.parentRunId)!, n + 1) : n);
  return new Map(runs.map((r) => [r.runId, d(r)]));
});
const returnTo = computed(() => `[data-table=sessions] tr[data-session="${CSS.escape(props.sessionId)}"]`);
const href = (r: RunRow): string => `/p/${encodeURIComponent(props.projectId)}/runs/${encodeURIComponent(r.runId)}`;
</script>

<template>
  <SideDrawer label="Session" wide :return-to="returnTo" data-session-drawer @close="emit('close')">
    <div class="detail-head">
      <div class="detail-title"><Layers class="ic" :size="16" aria-hidden="true" /><h2 class="mono trunc" :title="sessionId">{{ sessionId }}</h2></div>
      <button type="button" class="btn btn-ghost btn-icon-sm" aria-label="Close" data-action="session-close" data-autofocus @click="emit('close')"><X class="ic" :size="16" aria-hidden="true" /></button>
    </div>
    <div class="detail-body">
      <SkeletonBlock v-if="q.isPending.value" :lines="4" />
      <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
      <template v-else-if="s">
        <dl class="kvs">
          <div class="kv"><dt>Runs</dt><dd>{{ s.runs }}</dd></div>
          <div class="kv"><dt>Span</dt><dd data-abs>{{ abs(s.firstStartedAt) }} → {{ abs(s.lastStartedAt) }}</dd></div>
          <div class="kv"><dt>Tokens</dt><dd><span :title="t.title ?? undefined">{{ t.text }}</span></dd></div>
          <div class="kv"><dt>Cost</dt><dd><CostCell :cost="s.costUsd" :unpriced-calls="s.unpricedCalls" /></dd></div>
        </dl>
        <ContentBox scope="session" :project-id="projectId" :id="sessionId" :is-admin="isAdmin" />
        <h3 class="h-sec a-mt">Runs in this session</h3>
        <Table class="tbl-click" data-table="session-runs">
          <thead><tr><th scope="col">Status</th><th scope="col">Started</th><th scope="col">Agent</th><th scope="col" class="num">Cost</th></tr></thead>
          <tbody>
            <tr v-for="r in q.data.value!.runs" :key="r.runId" tabindex="0" :data-run="r.runId" @click="router.push(href(r))" @keydown.enter.self="router.push(href(r))">
              <td><StatusPill :status="r.status" /></td>
              <td><RelTime :iso="r.startedAt" /></td>
              <td><span class="trunc" :title="r.agentId ?? undefined" :style="{ paddingLeft: `calc(${depth.get(r.runId) ?? 0} * var(--spacing-6))` }">{{ r.agentId ?? '—' }}</span></td>
              <td class="num"><CostCell :cost="r.costUsd" :unpriced-calls="r.unpricedCalls" /></td>
            </tr>
          </tbody>
        </Table>
        <p v-if="q.data.value?.truncated" class="muted small foot-note">The first 500 runs of this session are listed.</p>
      </template>
    </div>
  </SideDrawer>
</template>
