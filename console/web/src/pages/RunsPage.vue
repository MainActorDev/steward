<script setup lang="ts">
/** Runs (sketch variant-a.js:60-71, blocks.js:51-116; contract §7): the live line, the filters, then the table with the
 *  pinned "Running now" group and the finished runs (top-level runs only, numbers of their subtree: D1), paged by
 *  cursor ("Newer" / "Older", newest first). A row opens the peek drawer (`?run=`). Empty project: the exporter snippet
 *  with this project's id. The live view refetches page 1 when a batch names this project (src/live/useLive.ts). */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ChevronLeft, ChevronRight, Info, KeyRound } from '@lucide/vue';
import { fetchAgents, fetchKeys, fetchRuns, keys, type RunFilters } from '@/api/queries';
import { evalRunsCount, includeEvalOf } from '@/evals';
import EvalToggle from '@/components/EvalToggle.vue';
import type { Me, RunRow } from '@/api/types';
import ConnectSnippet from '@/components/ConnectSnippet.vue';
import EmptyState from '@/components/EmptyState.vue';
import LiveLine from '@/components/LiveLine.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RunFiltersBar from '@/components/RunFilters.vue';
import RunPeek from '@/components/RunPeek.vue';
import RunsTable from '@/components/RunsTable.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
const str = (k: string): string => (typeof route.query[k] === 'string' ? (route.query[k] as string) : '');
// review S5 L4: a `serveKey` that is not a key id is never sent (the server could only answer 400, and Retry would repeat
// it): the URL drops it and a notice says so until the next filter change
const KEY_ID = /^[0-9a-f]{16}$/;
const callerOf = (v: string): string => (KEY_ID.test(v) ? v : '');
const callerDropped = ref(false);
watch(() => str('serveKey'), (v) => {
  if (v === '' || KEY_ID.test(v)) return;
  callerDropped.value = true;
  const next = { ...route.query };
  delete next['serveKey'];
  void router.replace({ query: next });
}, { immediate: true });
const filters = computed<RunFilters>(() => ({ status: str('status').split(',').filter(Boolean), agent: str('agent'), ver: str('agent') ? str('ver') : '', q: str('q'), caller: callerOf(str('serveKey')) }));
const cursor = computed(() => str('cursor') || null);
const selected = computed(() => str('run') || null);
const hasFilters = computed(() => filters.value.status.length > 0 || filters.value.agent !== '' || filters.value.q !== '' || filters.value.caller !== '');
// 8.3 (S9): eval runs hidden unless `?includeEval=1` (the URL keeps it for a shared link, paging and the live refetch)
const includeEval = computed(() => includeEvalOf(route.query));

const q = useQuery({ queryKey: computed(() => keys.runs(pid.value, filters.value, cursor.value, includeEval.value)), queryFn: () => fetchRuns(pid.value, filters.value, cursor.value, includeEval.value) });
const agents = useQuery({ queryKey: computed(() => keys.agents(pid.value)), queryFn: () => fetchAgents(pid.value) });
// steward serve S5 (contract §22.2): the caller filter lists the project's serve keys (the keys answer, member read)
const projectKeys = useQuery({ queryKey: computed(() => keys.keys(pid.value)), queryFn: () => fetchKeys(pid.value) });
const callers = computed(() => (projectKeys.data.value?.keys ?? []).filter((k) => k.scope === 'serve'));

// a row the live view moved (running → finished) or a page boundary that moved can show twice: one row per id (P6)
const finished = computed<RunRow[]>(() => { const seen = new Set<string>(); return (q.data.value?.runs ?? []).filter((r) => (seen.has(r.runId) ? false : (seen.add(r.runId), true))); });
const running = computed<RunRow[]>(() => q.data.value?.running ?? []);
const runningTotal = computed(() => q.data.value?.runningTotal ?? running.value.length);
const evalRuns = computed(() => q.data.value?.evalRuns ?? null);
const runsEmpty = computed(() => !!q.data.value && !hasFilters.value && cursor.value === null && finished.value.length === 0 && running.value.length === 0);
// a project whose only runs are eval runs is not empty: the filters stay and the empty state points at the toggle
const evalOnly = computed(() => runsEmpty.value && !includeEval.value && (evalRuns.value?.count ?? 0) > 0);
const projectEmpty = computed(() => runsEmpty.value && !evalOnly.value);
const peekRun = computed(() => (selected.value ? [...running.value, ...finished.value].find((r) => r.runId === selected.value) ?? null : null));

const setQuery = (patch: Record<string, string | null>): void => {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v !== '') next[k] = v;
  void router.push({ query: next });
};
const onFilters = (f: RunFilters): void => { callerDropped.value = false; setQuery({ status: f.status.join(','), agent: f.agent, ver: f.agent ? f.ver : '', q: f.q, serveKey: f.caller, cursor: null, run: null }); };
const page = (c: string | null): void => setQuery({ cursor: c, run: null });
// the server's cursor hashes the filter, so a toggle starts again from page 1
const setEval = (on: boolean): void => setQuery({ includeEval: on ? '1' : null, cursor: null, run: null });
const peek = (id: string): void => setQuery({ run: id });
const closePeek = (): void => setQuery({ run: null });
</script>

<template>
  <PageHeader>
    Runs
    <!-- a loaded list keeps its live line when a refresh fails (the Console gone mid-refetch: "Live updates paused…"
         with the rows kept, the sketch's runs-live-lost); only a first load that fails has nothing to show -->
    <template v-if="q.data.value !== undefined" #sub><LiveLine :updated-at="q.dataUpdatedAt.value" /></template>
  </PageHeader>
  <RunFiltersBar v-if="!projectEmpty" :filters="filters" :agents="agents.data.value?.agents ?? []" :versioned="agents.data.value?.versioned ?? []" :callers="callers" :callers-known="projectKeys.isSuccess.value" @change="onFilters">
    <EvalToggle :on="includeEval" :count="evalRuns" @change="setEval" />
  </RunFiltersBar>
  <div v-if="callerDropped" class="callout callout-info" role="status" data-runs-notice><Info class="ic" :size="16" aria-hidden="true" /><div><strong>Caller filter removed</strong><p>This link's caller filter is not a key id.</p></div></div>
  <div class="a-gap"></div>
  <SkeletonRows v-if="q.isPending.value" :head="['Status', 'Started', 'Agent', 'Version', 'Duration', 'Cost', 'Tokens', 'Calls', 'Run', 'Session']" :num="[4, 5, 6, 7]" :rows="10" />
  <ProblemBlock v-else-if="q.isError.value && q.data.value === undefined" :error="q.error.value" :retry="() => q.refetch()" />
  <EmptyState v-else-if="evalOnly" title="No runs in this range" data-runs-eval-only>
    This project has only eval runs: {{ evalRunsCount(evalRuns!) }} {{ evalRuns!.count === 1 && !evalRuns!.capped ? 'is' : 'are' }} hidden. Tick <strong>Include eval runs</strong> above to see them.
  </EmptyState>
  <EmptyState v-else-if="projectEmpty" left title="No runs yet" data-runs-empty>
    Runs appear here a second after an app built on Steward sends its events with a key for <span class="mono">{{ pid }}</span>.
    <template #extra><ConnectSnippet :project-id="pid" /></template>
    <template #actions>
      <RouterLink v-if="isAdmin" class="btn btn-primary" :to="`/admin/projects/${encodeURIComponent(pid)}`"><KeyRound class="ic" :size="14" aria-hidden="true" />Create a key</RouterLink>
      <span v-else class="muted small">Ask an admin for a project key.</span>
      <RouterLink class="btn btn-ghost" to="/admin/system">Check ingest health</RouterLink>
    </template>
  </EmptyState>
  <!-- blocks.js:97 + variant-a.js:66: filters that match no finished run draw the empty state, "No finished runs …"
       while runs are running (the running group is not filtered, so the page would never be empty otherwise); without
       filters a project whose only runs are still running shows the table -->
  <EmptyState v-else-if="!finished.length && cursor === null && (hasFilters || !running.length)" :title="running.length ? 'No finished runs match these filters' : 'No runs match these filters'" data-runs-filtered-empty>
    Try a wider filter, or clear them.
    <template #actions><button type="button" class="btn btn-secondary" data-action="filter-clear" @click="onFilters({ status: [], agent: '', ver: '', q: '', caller: '' })">Clear filters</button></template>
  </EmptyState>
  <template v-else>
    <RunsTable :runs="finished" :running="cursor === null ? running : []" :running-total="runningTotal" :selected="selected" @peek="peek" />
    <div class="pager" data-pager>
      <span class="muted small">{{ finished.length }} runs on this page · newest first</span>
      <span class="row-gap">
        <button type="button" class="btn btn-secondary btn-sm" :disabled="!q.data.value?.prev" data-action="newer" @click="page(q.data.value?.prev ?? null)"><ChevronLeft class="ic" :size="14" aria-hidden="true" />Newer</button>
        <button type="button" class="btn btn-secondary btn-sm" :disabled="!q.data.value?.next" data-action="older" @click="page(q.data.value?.next ?? null)">Older<ChevronRight class="ic" :size="14" aria-hidden="true" /></button>
      </span>
    </div>
  </template>
  <RunPeek v-if="peekRun" :key="peekRun.runId" :run="peekRun" :project-id="pid" :is-admin="props.me.actor.role === 'admin'" @close="closePeek" />
</template>
