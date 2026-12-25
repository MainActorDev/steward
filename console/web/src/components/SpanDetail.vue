<script setup lang="ts">
/** The selected span's details (sketch blocks.js:169-190, content.js:197-223): kind icon and name, the Details |
 *  Content tablist (APG: arrows, Home and End move and activate; Content only for model and tool spans; the tab lives in
 *  the URL as `?tab=content`), the error callout (a denial names its hook and reason; otherwise the code's meaning, and
 *  for a failed tool span with a stored result its first line, 13.2-6a; a budget deny with the guard's budget draws the
 *  sketch's "Denied by steward.budget" box instead, budgets.js:160-165), then the fields per kind and the times and
 *  ids. */
import { computed, nextTick } from 'vue';
import { useInfiniteQuery } from '@tanstack/vue-query';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { fetchSpanContent, keys } from '@/api/queries';
import type { ContentResponse } from '@/api/types';
import { Ban, CircleX, TriangleAlert, X } from '@lucide/vue';
import type { SpanRow } from '@/api/types';
import { errorMeaning } from '@/api/errorCodes';
import { budgetDenyBox } from '@/budget';
import { abs, bytes, dur, num, usd } from '@/format';
import { useNow } from '@/lib/now';
import { droppedLine, isOtlp, isSubRun, kindWord, otlpAttrs, spanLabel, subtreeCost, unpricedTitle } from '@/trace';
import CopyButton from './CopyButton.vue';
import CostCell from './CostCell.vue';
import IdCell from './IdCell.vue';
import KindIcon from './KindIcon.vue';
import StatusPill from './StatusPill.vue';
import ApprovalNote from './ApprovalNote.vue';
import ContentTab from './ContentTab.vue';
import { Marked } from './RedactionMarks';

const props = withDefaults(defineProps<{ span: SpanRow; spans: SpanRow[]; traceId: string; projectId: string; isAdmin: boolean; closable?: boolean }>(), { closable: true });
const emit = defineEmits<{ close: [] }>();
const now = useNow();
const a = computed(() => props.span.attrs);
const ids = computed(() => new Set(props.spans.map((s) => s.spanId)));
const word = computed(() => kindWord(props.span, isSubRun(props.span, ids.value)));
// 9.4 (contract §21.5, sketch reach.js:136-146): the Details of a span stored by the OTLP receiver
const otlp = computed(() => isOtlp(props.span));
const dropped = computed(() => droppedLine(props.span));
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const served = computed(() => (a.value['served'] ?? null) as { model?: string; provider?: string; attempts?: number } | null);
const decisions = computed(() => (Array.isArray(a.value['decisions']) ? a.value['decisions'] : []) as { hook?: string; action?: string; reason?: string }[]);
const deny = computed(() => decisions.value.find((d) => d.action === 'deny') ?? null);
// the budget guard's deny with its budget (SDK 0.16.0; contract §18.9, budgets.js:160-165) replaces the callout below
const budgetBox = computed(() => budgetDenyBox(props.span));
const callout = computed(() => (props.span.status === 'denied' && deny.value ? `Denied by ${deny.value.hook ?? 'a hook'}: ${deny.value.reason ?? 'no reason given'}` : errorMeaning(props.span.errorCode)));
const run = computed(() => (props.span.kind === 'run' ? subtreeCost(props.span, props.spans) : null));
const route = useRoute();
const router = useRouter();
const hasContent = computed(() => props.span.kind === 'model' || props.span.kind === 'tool');
const tab = computed<'details' | 'content'>(() => (hasContent.value && route.query['tab'] === 'content' ? 'content' : 'details'));
const tabs = computed(() => (hasContent.value ? (['details', 'content'] as const) : (['details'] as const)));
const tabId = (k: string): string => `tab-${k}-${props.span.spanId}`;
const panelId = computed(() => `tab-panel-${props.span.spanId}`);
async function setTab(k: 'details' | 'content'): Promise<void> {
  const query = { ...route.query };
  if (k === 'content') query['tab'] = 'content'; else delete query['tab'];
  await router.replace({ query });
  await nextTick();
  document.getElementById(tabId(k))?.focus();
}
function onTabKey(e: KeyboardEvent): void {
  const list = tabs.value as readonly ('details' | 'content')[];
  const i = list.indexOf(tab.value);
  const to = e.key === 'ArrowRight' ? list[(i + 1) % list.length] : e.key === 'ArrowLeft' ? list[(i - 1 + list.length) % list.length] : e.key === 'Home' ? list[0] : e.key === 'End' ? list[list.length - 1] : undefined;
  if (to) { e.preventDefault(); void setTab(to); }
}
// 13.2-6a: a failed tool span's stored result, read from the span content route (the Content tab's first page)
const failedTool = computed(() => props.span.kind === 'tool' && props.span.status === 'error');
const content = useInfiniteQuery({
  queryKey: computed(() => keys.content(props.projectId, props.span.spanId)),
  queryFn: ({ pageParam }) => fetchSpanContent(props.projectId, props.span.spanId, pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last: ContentResponse) => last.next,
  enabled: failedTool,
});
const resultLine = computed(() => {
  if (!failedTool.value) return null;
  const page = content.data.value?.pages[0];
  const r = page?.state === 'shown' ? page.items.find((i) => i.kind === 'tool.result') : undefined;
  return r ? (r.text.split('\n')[0] ?? '').slice(0, 200) : null;
});
</script>

<template>
  <div class="detail-head">
    <div class="detail-title"><KindIcon :kind="span.kind" :word="word" /><h2 class="trunc" :title="spanLabel(span)">{{ spanLabel(span) }}</h2></div>
    <button v-if="closable" type="button" class="btn btn-ghost btn-icon-sm" aria-label="Close details" data-action="detail-close" @click="emit('close')"><X class="ic" :size="16" aria-hidden="true" /></button>
  </div>
  <div class="tabs" role="tablist" aria-label="Span" @keydown="onTabKey">
    <button v-for="k in tabs" :id="tabId(k)" :key="k" type="button" role="tab" class="tab" :aria-selected="tab === k" :aria-controls="panelId" :tabindex="tab === k ? 0 : -1" :data-tab="k" @click="setTab(k)">{{ k === 'details' ? 'Details' : 'Content' }}</button>
  </div>
  <div v-if="tab === 'content'" :id="panelId" class="detail-body c-body" role="tabpanel" :aria-labelledby="tabId('content')" data-span-content>
    <ContentTab :project-id="projectId" :span="span" :is-admin="isAdmin" />
  </div>
  <div v-else-if="otlp" :id="panelId" class="detail-body" role="tabpanel" :aria-labelledby="tabId('details')" data-span-detail data-otlp-detail>
    <div v-if="span.errorCode" class="callout callout-danger" data-callout="error"><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong class="mono">{{ span.errorCode }}</strong><p><span class="mono">exception.type</span> only: the exception message and stack trace are not stored (they can hold secrets).</p></div></div>
    <div v-if="span.usage && !span.usage.priced" class="callout callout-warning" role="note" data-callout="unpriced"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>Cost unknown: no price for <span class="mono">{{ span.usage.model }}</span></strong><p>Calls are priced when they arrive. A price added now applies to new spans only.</p><p v-if="isAdmin"><RouterLink class="link" :to="{ path: '/admin/prices', query: { add: span.usage.model } }" data-action="add-price">Add a price for {{ span.usage.model }}</RouterLink></p></div></div>
    <dl class="kvs">
      <div class="kv"><dt>Kind</dt><dd>{{ word }}</dd></div>
      <div class="kv"><dt>Name</dt><dd><span class="mono">{{ span.name }}</span></dd></div>
      <div class="kv"><dt>Span id</dt><dd><span class="mono">{{ span.spanId }}</span></dd></div>
      <div class="kv"><dt>Duration</dt><dd><template v-if="span.endedAt">{{ dur(Date.parse(span.endedAt) - Date.parse(span.startedAt)) }}</template><span v-else class="muted">no end</span></dd></div>
      <template v-if="span.usage">
        <div class="kv"><dt>Model</dt><dd><span class="mono">{{ span.usage.model }}</span> <span v-if="span.usage.provider" class="muted">({{ span.usage.provider }})</span></dd></div>
        <div class="kv"><dt>Input tokens</dt><dd>{{ num(span.usage.inputTokens) }} uncached · {{ num(span.usage.cacheReadTokens) }} cache read</dd></div>
        <div class="kv"><dt>Output tokens</dt><dd>{{ num(span.usage.outputTokens) }}</dd></div>
        <div class="kv"><dt>Cost</dt><dd><CostCell v-if="span.usage.priced" :cost="span.usage.costUsd" /><span v-else class="muted" :title="unpricedTitle(span.usage.model)">—</span></dd></div>
      </template>
    </dl>
    <template v-if="otlpAttrs(span).length">
      <h3 class="h-sub">Attributes</h3>
      <dl class="kvs" data-otlp-attrs><div v-for="[k, v] in otlpAttrs(span)" :key="k" class="kv"><dt><span class="mono">{{ k }}</span></dt><dd><span class="mono">{{ v }}</span></dd></div></dl>
    </template>
    <p v-if="dropped" class="muted small rc-dropped" data-otlp-dropped>{{ dropped }}</p>
  </div>
  <div v-else :id="panelId" class="detail-body" role="tabpanel" :aria-labelledby="tabId('details')" data-span-detail>
    <ApprovalNote v-if="span.approval" :span="{ ...span, approval: span.approval }" :project-id="projectId" in-span />
    <div v-if="budgetBox" class="callout callout-danger bu-deny" role="status" data-callout="budget-deny"><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong>Denied by <span class="mono">{{ budgetBox.hook }}</span></strong><p class="mono small">{{ budgetBox.line }}</p></div></div>
    <div v-else-if="span.errorCode || span.status === 'error' || span.status === 'denied'" class="callout" :class="span.status === 'denied' ? 'callout-warning' : 'callout-danger'" data-callout="error">
      <Ban v-if="span.status === 'denied'" class="ic" :size="16" aria-hidden="true" /><CircleX v-else class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong class="mono">{{ span.errorCode ?? '(no code)' }}</strong><p v-if="callout">{{ callout }}</p>
        <template v-if="resultLine !== null"><p data-callout-result><Marked :text="resultLine" /></p><p class="small">First line of the stored result. <RouterLink class="link link-inline" :to="{ query: { ...route.query, tab: 'content' } }">Content</RouterLink></p></template>
      </div>
    </div>
    <dl class="kvs">
      <div class="kv"><dt>Kind</dt><dd>{{ word }}</dd></div>
      <div class="kv"><dt>Name</dt><dd><span class="mono">{{ span.name }}</span></dd></div>
      <div class="kv"><dt>Status</dt><dd><StatusPill :status="span.status" /></dd></div>
      <template v-if="span.kind === 'model'">
        <div class="kv"><dt>Requested model</dt><dd><span class="mono">{{ str(a['requestedModel']) ?? '—' }}</span></dd></div>
        <div class="kv"><dt>Served by</dt><dd><template v-if="served?.model"><span class="mono">{{ served.model }}</span> <span v-if="served.provider ?? span.usage?.provider" class="muted">({{ served.provider ?? span.usage?.provider }})</span></template><template v-else>—</template></dd></div>
        <div class="kv"><dt>Attempts</dt><dd><template v-if="(served?.attempts ?? 1) > 1">{{ served!.attempts }} <span class="muted">(retried by the router)</span></template><template v-else>1</template></dd></div>
        <div class="kv"><dt>Hop</dt><dd>{{ a['hop'] ?? '—' }}</dd></div>
        <template v-if="span.usage">
          <div class="kv"><dt>Input tokens</dt><dd>{{ num(span.usage.inputTokens) }}</dd></div>
          <div class="kv"><dt>Cache read</dt><dd>{{ num(span.usage.cacheReadTokens) }}</dd></div>
          <div class="kv"><dt>Cache write</dt><dd>{{ num(span.usage.cacheWriteTokens) }}</dd></div>
          <div class="kv"><dt>Output tokens</dt><dd>{{ num(span.usage.outputTokens) }}</dd></div>
          <div class="kv"><dt>Cost</dt><dd><template v-if="span.usage.priced && span.usage.costUsd !== null">{{ usd(span.usage.costUsd) }}</template><template v-else><span class="unpriced">unpriced</span> <span class="muted small">no price known for this model; not counted in totals</span></template></dd></div>
        </template>
        <div v-if="a['finalAnswer']" class="kv"><dt>Final answer</dt><dd>yes</dd></div>
      </template>
      <template v-if="span.kind === 'tool'">
        <div class="kv"><dt>Tool</dt><dd><span class="mono">{{ str(a['tool']) ?? '—' }}</span></dd></div>
        <div class="kv"><dt>Invocation</dt><dd><span class="mono">{{ str(a['invocationId']) ?? '—' }}</span></dd></div>
        <div class="kv"><dt>Hop</dt><dd>{{ a['hop'] ?? '—' }}</dd></div>
        <div class="kv"><dt>Arguments</dt><dd>{{ bytes(typeof a['argBytes'] === 'number' ? a['argBytes'] : null) }}</dd></div>
        <div class="kv"><dt>Result</dt><dd>{{ bytes(typeof a['resultBytes'] === 'number' ? a['resultBytes'] : null) }}</dd></div>
        <div v-if="decisions.length" class="kv"><dt>Decisions</dt><dd><span v-for="(d, i) in decisions" :key="i" class="block"><span class="mono">{{ d.hook }}</span>: {{ d.action }}<template v-if="d.reason">, “{{ d.reason }}”</template></span></dd></div>
      </template>
      <template v-if="span.kind === 'run'">
        <div class="kv"><dt>Agent</dt><dd><span class="mono">{{ span.agentId ?? '—' }}</span></dd></div>
        <div class="kv"><dt>Hops</dt><dd>{{ a['hops'] ?? '—' }}</dd></div>
        <div class="kv"><dt>Stop reason</dt><dd><span class="mono">{{ str(a['stopReason']) ?? '—' }}</span></dd></div>
        <div class="kv"><dt>Cost (incl. children)</dt><dd><CostCell :cost="run!.cost" :unpriced-calls="run!.unpriced" compact /></dd></div>
      </template>
      <div class="kv"><dt>Started</dt><dd data-abs>{{ abs(span.startedAt) }}</dd></div>
      <div class="kv"><dt>Ended</dt><dd><span v-if="span.endedAt" data-abs>{{ abs(span.endedAt) }}</span><span v-else class="muted">not yet</span></dd></div>
      <div class="kv"><dt>Duration</dt><dd><template v-if="span.endedAt">{{ dur(Date.parse(span.endedAt) - Date.parse(span.startedAt)) }}</template><template v-else-if="span.status === 'running'">{{ dur(Math.max(0, now - Date.parse(span.startedAt))) }}</template><span v-else class="muted">no end</span></dd></div>
      <div class="kv"><dt>Received</dt><dd data-abs>{{ abs(span.receivedAt) }}</dd></div>
      <div class="kv"><dt>Span id</dt><dd><IdCell :id="span.spanId" :keep="6" /> <CopyButton :text="span.spanId" label="Copy span id" /></dd></div>
      <div class="kv"><dt>Parent</dt><dd><IdCell v-if="span.parentSpanId" :id="span.parentSpanId" :keep="6" /><span v-else class="muted">none (root)</span></dd></div>
      <div class="kv"><dt>Trace id</dt><dd><IdCell :id="traceId" :keep="6" /> <CopyButton :text="traceId" label="Copy trace id" /></dd></div>
    </dl>
  </div>
</template>
