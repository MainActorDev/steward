<script setup lang="ts">
/** One run's trace (sketch variant-a.js:94-120, blocks.js:118-209; contract §8): breadcrumb, the agent as title with
 *  run and trace ids, "Next error", the running / abandoned banner, the header numbers (the run's subtree: D1), then
 *  the span treegrid with its waterfall and the selected span's details — a fixed panel from 1440 px, a drawer below
 *  while `?span=` is set. Spans of an open run grow live (the live view refetches this trace when a batch names one
 *  of its runs). A run that is not here (never sent, or deleted by retention) is a 404 with the retention days. */
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { useMinWidth } from '@/lib/media';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ChevronRight, ChevronsRight, CircleDashed, CircleX, Clock, Info, TriangleAlert } from '@lucide/vue';
import { isBudgetStop } from '@/budget';
import { ApiProblem } from '@/api/client';
import { fetchProjects, fetchTrace, keys } from '@/api/queries';
import type { Me } from '@/api/types';
import { abs, dur, mid, num, tok } from '@/format';
import { useNow } from '@/lib/now';
import { ancestors, flatten, nextError, openEnd, selectedSpan } from '@/trace';
import { gatedSpan } from '@/approvals';
import ApprovalNote from '@/components/ApprovalNote.vue';
import CopyButton from '@/components/CopyButton.vue';
import CostCell from '@/components/CostCell.vue';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import SpanDetail from '@/components/SpanDetail.vue';
import SpanTreegrid from '@/components/SpanTreegrid.vue';
import StatusPill from '@/components/StatusPill.vue';
import RunVersion from '@/components/RunVersion.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const now = useNow();
const pid = computed(() => String(route.params['projectId']));
const runId = computed(() => String(route.params['runId']));
// the fixed panel shows from 1440 px (variant-a.css:93); below it the detail exists only while it is open (a hidden
// panel would keep a second copy of the span's words in the DOM)
const wide = useMinWidth(1440);
const spanParam = computed(() => (typeof route.query['span'] === 'string' ? route.query['span'] : null));
const q = useQuery({ queryKey: computed(() => keys.trace(pid.value, runId.value)), queryFn: () => fetchTrace(pid.value, runId.value) });
// 6.3: the run's gated tool call (waiting first) for the approval note above the tree (approvals.js:211-212)
const gated = computed(() => gatedSpan(q.data.value?.spans ?? []));
const projects = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const collapsed = ref<Set<string>>(new Set());
const grid = ref<InstanceType<typeof SpanTreegrid> | null>(null);

const run = computed(() => q.data.value?.run ?? null);
const spans = computed(() => q.data.value?.spans ?? []);
const end = computed(() => openEnd(spans.value, run.value?.status ?? 'ok', now.value));
const tree = computed(() => flatten(spans.value, collapsed.value, end.value));
const sel = computed(() => selectedSpan(tree.value.all, spanParam.value));
const notFound = computed(() => q.error.value instanceof ApiProblem && q.error.value.status === 404);
const retentionDays = computed(() => projects.data.value?.projects.find((p) => p.id === pid.value)?.retentionSpansDays ?? null);
const notFoundText = computed(() => ({
  title: 'This run is not here',
  detail: `This run doesn't exist in this project, or retention deleted its spans${retentionDays.value !== null ? ` (this project keeps run details ${num(retentionDays.value)} days)` : ''}.`,
  fix: 'Cost rows are kept longer: the run may still count in Usage.',
}));
const t = computed(() => tok(run.value?.tokens ?? 0));
// 9.4 (contract §21.5): a run whose root came through `/otlp` — Source / Spans in the header, the OpenTelemetry note, the
// span-cap callout with the trace's total
const otlp = computed(() => run.value?.source === 'otlp');
const elapsed = computed(() => (run.value ? dur(Math.max(0, now.value - Date.parse(run.value.startedAt))) : ''));

const setSpan = (id: string | null): void => {
  const query = { ...route.query };
  if (id) query['span'] = id; else delete query['span'];
  void router.replace({ query });
};
function toggle(id: string): void {
  const next = new Set(collapsed.value);
  if (next.has(id)) next.delete(id); else next.add(id);
  collapsed.value = next;
}
function select(id: string): void { setSpan(id); }
// Esc closes the span detail (sketch variant-a.js:190), unless a menu or dialog above it takes the key
function onEsc(e: KeyboardEvent): void {
  if (e.key === 'Escape' && spanParam.value && !e.defaultPrevented && !document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"]')) setSpan(null);
}
onMounted(() => document.addEventListener('keydown', onEsc));
onBeforeUnmount(() => document.removeEventListener('keydown', onEsc));
function goNextError(): void {
  const n = nextError(tree.value.all, spanParam.value);
  if (!n) return;
  const open = ancestors(spans.value, n.spanId);
  if (open.some((a) => collapsed.value.has(a))) collapsed.value = new Set([...collapsed.value].filter((c) => !open.includes(c)));
  setSpan(n.spanId);
  grid.value?.focusRow(n.spanId);
}
</script>

<template>
  <nav class="a-crumbs" aria-label="Breadcrumb"><RouterLink :to="`/p/${encodeURIComponent(pid)}/runs`">Runs</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono" :title="runId">{{ mid(runId, 6) }}</span></nav>
  <template v-if="q.isPending.value">
    <PageHeader>Run</PageHeader>
    <SkeletonBlock :lines="2" />
    <div class="a-gap"></div>
    <SkeletonRows :rows="12" :cols="6" />
  </template>
  <template v-else-if="q.isError.value">
    <PageHeader>Run</PageHeader>
    <ProblemBlock :error="q.error.value" :text="notFound ? notFoundText : null" :retry="() => q.refetch()" />
  </template>
  <template v-else-if="run && !spans.length">
    <PageHeader>Run</PageHeader>
    <EmptyState title="No spans received for this run yet">The run is listed because its start event arrived; spans appear as their events arrive.</EmptyState>
  </template>
  <template v-else-if="run">
    <PageHeader>
      <span class="trunc" :title="run.agentId ?? run.name">{{ run.agentId ?? run.name }}</span>
      <!-- steward serve S5 (contract §22.3): the serve key the run was started with -->
      <template #line><span class="sv-callerline small">Caller: <strong v-if="run.serveKey" :title="`serve key ${run.serveKey.id}`">{{ run.serveKey.label }}</strong><span v-else class="muted">none (the app ran it itself)</span></span></template>
      <template #sub>
        <span class="mono muted" :title="run.runId">run {{ mid(run.runId, 6) }}</span> <CopyButton :text="run.runId" label="Copy run id" />
        <span class="mono muted" :title="run.traceId">trace {{ mid(run.traceId, 6) }}</span> <CopyButton :text="run.traceId" label="Copy trace id" />
      </template>
      <template #actions><button type="button" class="btn btn-secondary btn-sm" data-action="next-error" @click="goNextError"><ChevronsRight class="ic" :size="14" aria-hidden="true" />Next error</button></template>
    </PageHeader>
    <ApprovalNote v-if="gated" :span="gated" :project-id="pid" />
    <template v-if="otlp">
      <div class="callout callout-info rc-note" role="note" data-callout="otlp"><Info class="ic" :size="16" aria-hidden="true" /><div><strong>Sent with OpenTelemetry</strong><p v-if="run.serviceName">From <span class="mono">{{ run.serviceName }}</span>, an app without the Steward SDK: no live view, budget stop or approvals for this run.</p><p v-else>From an app without the Steward SDK: no live view, budget stop or approvals for this run.</p></div></div>
      <div v-if="q.data.value?.truncated" class="callout callout-warning" role="status" data-callout="truncated"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>This trace has {{ num(q.data.value.spanTotal) }} spans; the first 5,000 are shown.</strong><p>Spans are listed in start order; later spans, their tokens and cost are not in the tree. The run's cost in the runs list counts all of them.</p></div></div>
    </template>
    <template v-else>
    <div v-if="isBudgetStop(run)" class="callout callout-danger" role="status" data-callout="budget"><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong>Stopped by the project's hard budget</strong><p>Run status <span class="mono">error</span>, code <span class="mono">BUDGET_EXCEEDED</span>: the budget guard refused the model call below. <RouterLink class="link" :to="`/p/${encodeURIComponent(pid)}/budgets`">See the budget</RouterLink></p></div></div>
    <div v-if="run.status === 'abandoned'" class="callout callout-warning" data-callout="abandoned"><CircleDashed class="ic" :size="16" aria-hidden="true" /><div><strong>Abandoned run</strong><p>No end was received within 24 h of this run's first event. The app may have crashed or lost its queue; the tail of this run is missing.</p></div></div>
    <div v-else-if="run.status === 'running' && gated?.approval.state !== 'pending'" class="callout callout-info" data-callout="running"><Clock class="ic" :size="16" aria-hidden="true" /><div><strong>Still running</strong><p>Open spans grow as events arrive (live).</p></div></div>
    <div v-if="q.data.value?.truncated" class="callout callout-info" data-callout="truncated"><Info class="ic" :size="16" aria-hidden="true" /><div><strong>This run has more than 5,000 spans</strong><p>The first 5,000 by start time are shown; the header numbers count every span.</p></div></div>
    </template>
    <dl class="a-stats" data-stats>
      <div class="a-stat"><dt>Status</dt><dd><StatusPill :status="run.status" /></dd></div>
      <div v-if="otlp" class="a-stat" data-stat-source><dt>Source</dt><dd><span class="trunc" title="service.name">{{ run.serviceName ?? '—' }}</span></dd></div>
      <div v-else class="a-stat"><dt>Agent</dt><dd><span class="trunc" :title="run.agentId ?? undefined">{{ run.agentId ?? '—' }}</span></dd></div>
      <div v-if="run.agentVersion" class="a-stat" data-stat-version><dt>Version</dt><dd><RunVersion :version="run.agentVersion" :agent-id="run.agentId" :pid="pid" link long /></dd></div>
      <div class="a-stat"><dt>Started</dt><dd><span title="app clock (ts)" data-abs>{{ abs(run.startedAt) }}</span></dd></div>
      <div class="a-stat"><dt>Duration</dt><dd><template v-if="run.endedAt">{{ dur(run.durationMs) }}</template><span v-else-if="run.status === 'running'" data-elapsed>{{ elapsed }}</span><span v-else class="muted">no end</span></dd></div>
      <div v-if="otlp" class="a-stat" data-stat-spans><dt>Spans</dt><dd>{{ num(q.data.value?.spanTotal ?? spans.length) }}</dd></div>
      <div v-else class="a-stat"><dt>Hops</dt><dd>{{ run.hops ?? '—' }}</dd></div>
      <div class="a-stat"><dt>Model / tool calls</dt><dd>{{ run.modelCalls }} / {{ run.toolCalls }}</dd></div>
      <div class="a-stat"><dt>Tokens</dt><dd><span :title="t.title ?? undefined">{{ t.text }}</span></dd></div>
      <div class="a-stat"><dt>Cost</dt><dd><CostCell :cost="run.costUsd" :unpriced-calls="run.unpricedCalls" /></dd></div>
    </dl>
    <div class="a-trace" :class="{ 'has-detail': !!spanParam }">
      <SpanTreegrid ref="grid" :tree="tree" :spans="spans" :selected="sel?.spanId ?? null" :end="end" @select="select" @toggle="toggle" />
      <aside class="a-detail" aria-label="Span details" data-detail><SpanDetail v-if="sel && (wide || spanParam)" :span="sel" :spans="spans" :trace-id="run.traceId" :project-id="pid" :is-admin="props.me.actor.role === 'admin'" @close="setSpan(null)" /></aside>
    </div>
  </template>
</template>
