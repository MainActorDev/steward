<script setup lang="ts">
/** The run peek drawer (sketch variant-a.js:72-93): status and run id, "Open trace" + copy, the abandoned callout,
 *  the run's numbers, its error code and, while it runs, the span it is in ("Now"), then "Spans worth a look": the
 *  first five failed spans and sub-runs of its trace (plan §10.7 row 13; read from the trace route). The "Run content"
 *  box (4.3, content.js:259) sits between the numbers and that list. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import { CircleDashed, CircleX, X } from '@lucide/vue';
import { isBudgetStop } from '@/budget';
import { fetchTrace, keys } from '@/api/queries';
import type { RunRow } from '@/api/types';
import { abs, dur, mid, tok } from '@/format';
import { useNow } from '@/lib/now';
import { isSubRun, kindWord, spanLabel, worthALook } from '@/trace';
import { gatedSpan } from '@/approvals';
import ApprovalNote from './ApprovalNote.vue';
import ContentBox from './ContentBox.vue';
import CopyButton from './CopyButton.vue';
import CostCell from './CostCell.vue';
import KindIcon from './KindIcon.vue';
import SideDrawer from './SideDrawer.vue';
import StatusPill from './StatusPill.vue';
import RunVersion from './RunVersion.vue';

const props = withDefaults(defineProps<{ run: RunRow; projectId: string; isAdmin?: boolean }>(), { isAdmin: false });
const emit = defineEmits<{ close: [] }>();
const now = useNow();
const trace = useQuery({ queryKey: computed(() => keys.trace(props.projectId, props.run.runId)), queryFn: () => fetchTrace(props.projectId, props.run.runId) });
const ids = computed(() => new Set((trace.data.value?.spans ?? []).map((s) => s.spanId)));
const top = computed(() => worthALook(trace.data.value?.spans ?? [], props.run.runId));
// 6.3: the run's gated tool call, its approval note before the content box (approvals.js:209-210)
const gated = computed(() => gatedSpan(trace.data.value?.spans ?? []));
const traceHref = computed(() => `/p/${encodeURIComponent(props.projectId)}/runs/${encodeURIComponent(props.run.runId)}`);
const t = computed(() => tok(props.run.tokens));
const returnTo = computed(() => `[data-table=runs] tr[data-run="${CSS.escape(props.run.runId)}"]`);
const current = computed(() => (props.run.current ? [props.run.current.name, props.run.current.label].filter(Boolean).join(' ') : '—'));
</script>

<template>
  <SideDrawer :label="`Run ${run.runId}`" :return-to="returnTo" data-peek @close="emit('close')">
    <div class="detail-head">
      <div class="detail-title"><StatusPill :status="run.status" /><h2 class="mono trunc" :title="run.runId">{{ mid(run.runId, 6) }}</h2></div>
      <button type="button" class="btn btn-ghost btn-icon-sm" aria-label="Close" data-action="peek-close" @click="emit('close')"><X class="ic" :size="16" aria-hidden="true" /></button>
    </div>
    <div class="detail-body">
      <div class="row-gap a-drawer-act"><RouterLink class="btn btn-primary" :to="traceHref" data-autofocus>Open trace</RouterLink><CopyButton :text="run.runId" label="Copy run id" /></div>
      <div v-if="run.status === 'abandoned'" class="callout callout-warning" data-callout="abandoned"><CircleDashed class="ic" :size="16" aria-hidden="true" /><div><strong>Abandoned</strong><p>No end was received within 24 h of this run's first event. The app may have crashed or lost its queue; the tail of this run is missing.</p></div></div>
      <dl class="kvs">
        <div class="kv"><dt>Agent</dt><dd>{{ run.agentId ?? '—' }}</dd></div>
        <div v-if="run.agentVersion" class="kv" data-peek-version><dt>Version</dt><dd><RunVersion :version="run.agentVersion" :agent-id="run.agentId" :pid="projectId" link long /></dd></div>
        <div class="kv"><dt>Session</dt><dd><RouterLink v-if="run.sessionId" class="link mono" :to="`/p/${encodeURIComponent(projectId)}/sessions/${encodeURIComponent(run.sessionId)}`" :title="run.sessionId">{{ mid(run.sessionId, 8) }}</RouterLink><template v-else>—</template></dd></div>
        <div class="kv"><dt>Started</dt><dd data-abs>{{ abs(run.startedAt) }}</dd></div>
        <div class="kv"><dt>Duration</dt><dd><template v-if="run.endedAt">{{ dur(run.durationMs) }}</template><span v-else-if="run.status === 'running'" data-elapsed>{{ dur(Math.max(0, now - Date.parse(run.startedAt))) }}</span><template v-else>no end</template></dd></div>
        <div class="kv"><dt>Model / tool calls</dt><dd>{{ run.modelCalls }} / {{ run.toolCalls }}</dd></div>
        <div class="kv"><dt>Tokens</dt><dd><span :title="t.title ?? undefined">{{ t.text }}</span></dd></div>
        <div class="kv"><dt>Cost</dt><dd><CostCell :cost="run.costUsd" :unpriced-calls="run.unpricedCalls" /></dd></div>
        <div v-if="run.errorCode" class="kv"><dt>Error</dt><dd class="mono t-danger">{{ run.errorCode }}</dd></div>
        <div v-if="run.status === 'running'" class="kv"><dt>Now</dt><dd class="mono">{{ current }}</dd></div>
      </dl>
      <div v-if="isBudgetStop(run)" class="callout callout-danger bu-runstop" role="status" data-callout="budget"><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong>Stopped by the project's hard budget</strong><p class="mono small">BUDGET_EXCEEDED · steward.budget denied the next model call</p></div></div>
      <ApprovalNote v-if="gated" :span="gated" :project-id="projectId" />
      <ContentBox scope="run" :project-id="projectId" :id="run.runId" :is-admin="isAdmin" :started-at="run.startedAt" />
      <template v-if="top.length">
        <h3 class="h-sec a-mt">Spans worth a look</h3>
        <ul class="a-peek-list" data-worth>
          <li v-for="s in top" :key="s.spanId"><RouterLink :to="`${traceHref}?span=${encodeURIComponent(s.spanId)}`"><KindIcon :kind="s.kind" :word="kindWord(s, isSubRun(s, ids))" /><span class="trunc">{{ spanLabel(s) }}</span><StatusPill v-if="s.status !== 'ok'" :status="s.status" /><span v-else class="muted small">sub-run</span></RouterLink></li>
        </ul>
      </template>
    </div>
  </SideDrawer>
</template>
