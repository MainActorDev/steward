<script setup lang="ts">
/** The selected span's details (sketch blocks.js:169-190): kind icon and name, a Details tab (the Content tab is G3,
 *  hidden until phase 4: S2), the error callout (a denial names its hook and reason; otherwise the code's meaning — no
 *  event carries an error message), then the fields per kind and the times and ids. */
import { computed } from 'vue';
import { Ban, CircleX, X } from '@lucide/vue';
import type { SpanRow } from '@/api/types';
import { errorMeaning } from '@/api/errorCodes';
import { abs, bytes, dur, num, usd } from '@/format';
import { useNow } from '@/lib/now';
import { isSubRun, kindWord, spanLabel, subtreeCost } from '@/trace';
import CopyButton from './CopyButton.vue';
import CostCell from './CostCell.vue';
import IdCell from './IdCell.vue';
import KindIcon from './KindIcon.vue';
import StatusPill from './StatusPill.vue';

const props = withDefaults(defineProps<{ span: SpanRow; spans: SpanRow[]; traceId: string; closable?: boolean }>(), { closable: true });
const emit = defineEmits<{ close: [] }>();
const now = useNow();
const a = computed(() => props.span.attrs);
const ids = computed(() => new Set(props.spans.map((s) => s.spanId)));
const word = computed(() => kindWord(props.span, isSubRun(props.span, ids.value)));
const str = (v: unknown): string | null => (typeof v === 'string' ? v : null);
const served = computed(() => (a.value['served'] ?? null) as { model?: string; provider?: string; attempts?: number } | null);
const decisions = computed(() => (Array.isArray(a.value['decisions']) ? a.value['decisions'] : []) as { hook?: string; action?: string; reason?: string }[]);
const deny = computed(() => decisions.value.find((d) => d.action === 'deny') ?? null);
const callout = computed(() => (props.span.status === 'denied' && deny.value ? `Denied by ${deny.value.hook ?? 'a hook'}: ${deny.value.reason ?? 'no reason given'}` : errorMeaning(props.span.errorCode)));
const run = computed(() => (props.span.kind === 'run' ? subtreeCost(props.span, props.spans) : null));
const tabId = computed(() => `tab-details-${props.span.spanId}`);
</script>

<template>
  <div class="detail-head">
    <div class="detail-title"><KindIcon :kind="span.kind" :word="word" /><h2 class="trunc" :title="spanLabel(span)">{{ spanLabel(span) }}</h2></div>
    <button v-if="closable" type="button" class="btn btn-ghost btn-icon-sm" aria-label="Close details" data-action="detail-close" @click="emit('close')"><X class="ic" :size="16" aria-hidden="true" /></button>
  </div>
  <div class="tabs" role="tablist" aria-label="Span details"><button :id="tabId" type="button" role="tab" aria-selected="true" class="tab" :aria-controls="`${tabId}-panel`">Details</button></div>
  <div :id="`${tabId}-panel`" class="detail-body" role="tabpanel" :aria-labelledby="tabId" data-span-detail>
    <div v-if="span.errorCode || span.status === 'error' || span.status === 'denied'" class="callout" :class="span.status === 'denied' ? 'callout-warning' : 'callout-danger'" data-callout="error">
      <Ban v-if="span.status === 'denied'" class="ic" :size="16" aria-hidden="true" /><CircleX v-else class="ic" :size="16" aria-hidden="true" />
      <div><strong class="mono">{{ span.errorCode ?? '(no code)' }}</strong><p v-if="callout">{{ callout }}</p></div>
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
