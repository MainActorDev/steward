<script setup lang="ts">
/** Sessions (sketch variant-a.js:121-129, blocks.js:211-222; contract §9): one row per session, newest activity first —
 *  Session, Last run, Runs, Agents, Errors, Tokens, Cost — and the count of runs that have no session. A row opens the
 *  session drawer (`/p/:projectId/sessions/:sessionId`). A session counts its sub-runs too, so it can show more runs
 *  than the Runs list (plan L11). Pages by cursor; the pager shows only when there is another page. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { ChevronLeft, ChevronRight } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import { fetchSessions, keys } from '@/api/queries';
import type { Me, SessionRow } from '@/api/types';
import { num, tok } from '@/format';
import CostCell from '@/components/CostCell.vue';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import SessionDrawer from '@/components/SessionDrawer.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const pid = computed(() => String(route.params['projectId']));
const sid = computed(() => (typeof route.params['sessionId'] === 'string' ? route.params['sessionId'] : null));
const cursor = computed(() => (typeof route.query['cursor'] === 'string' ? route.query['cursor'] : null));
const q = useQuery({ queryKey: computed(() => keys.sessions(pid.value, cursor.value)), queryFn: () => fetchSessions(pid.value, cursor.value) });
const rows = computed<SessionRow[]>(() => { const seen = new Set<string>(); return (q.data.value?.sessions ?? []).filter((s) => (seen.has(s.sessionId) ? false : (seen.add(s.sessionId), true))); });
const base = computed(() => `/p/${encodeURIComponent(pid.value)}/sessions`);
const keepQuery = computed(() => (cursor.value ? { cursor: cursor.value } : {}));
const open = (s: SessionRow): void => { void router.push({ path: `${base.value}/${encodeURIComponent(s.sessionId)}`, query: keepQuery.value }); };
const close = (): void => { void router.push({ path: base.value, query: keepQuery.value }); };
const page = (c: string | null): void => { void router.push({ path: base.value, query: c ? { cursor: c } : {} }); };
</script>

<template>
  <PageHeader>
    Sessions
    <template #sub><span class="muted">Conversations and workflow runs, newest activity first</span></template>
  </PageHeader>
  <SkeletonRows v-if="q.isPending.value" :head="['Session', 'Last run', 'Runs', 'Agents', 'Errors', 'Tokens', 'Cost']" :num="[2, 4, 5, 6]" :rows="8" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <EmptyState v-else-if="!rows.length && cursor === null" title="No sessions yet">A run belongs to a session when the app passes <span class="mono">sessionId</span> (a conversation or a workflow run).</EmptyState>
  <template v-else>
    <Table class="tbl-click" data-table="sessions">
      <thead><tr>
        <th scope="col">Session</th><th scope="col">Last run</th><th scope="col" class="num">Runs</th><th scope="col">Agents</th>
        <th scope="col" class="num">Errors</th><th scope="col" class="num">Tokens</th><th scope="col" class="num">Cost</th>
      </tr></thead>
      <tbody>
        <tr v-for="s in rows" :key="s.sessionId" tabindex="0" :data-session="s.sessionId" :aria-selected="sid === s.sessionId ? 'true' : undefined" @click="open(s)" @keydown.enter.self="open(s)">
          <td class="c-sess-wide"><span class="mono trunc" :title="s.sessionId">{{ s.sessionId }}</span></td>
          <td><RelTime :iso="s.lastStartedAt" /></td>
          <td class="num">{{ num(s.runs) }}</td>
          <td><span class="trunc" :title="s.agents.join(', ')">{{ s.agents.join(', ') || '—' }}</span></td>
          <td class="num"><span v-if="s.errors" class="t-danger">{{ num(s.errors) }}</span><template v-else>0</template></td>
          <td class="num"><span :title="tok(s.tokens).title ?? undefined">{{ tok(s.tokens).text }}</span></td>
          <td class="num"><CostCell :cost="s.costUsd" :unpriced-calls="s.unpricedCalls" /></td>
        </tr>
      </tbody>
    </Table>
    <p v-if="q.data.value?.runsWithoutSession !== null && q.data.value?.runsWithoutSession !== undefined" class="muted small foot-note" data-no-session>{{ num(q.data.value.runsWithoutSession) }} runs have no session and are not listed.</p>
    <div v-if="q.data.value?.next || q.data.value?.prev" class="pager" data-pager>
      <span class="muted small">{{ rows.length }} sessions on this page · newest activity first</span>
      <span class="row-gap">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="!q.data.value?.prev" data-action="newer" @click="page(q.data.value?.prev ?? null)"><ChevronLeft class="ic" :size="14" aria-hidden="true" />Newer</button>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="!q.data.value?.next" data-action="older" @click="page(q.data.value?.next ?? null)">Older<ChevronRight class="ic" :size="14" aria-hidden="true" /></button>
      </span>
    </div>
  </template>
  <SessionDrawer v-if="sid" :key="sid" :project-id="pid" :session-id="sid" :is-admin="props.me.actor.role === 'admin'" @close="close" />
</template>
