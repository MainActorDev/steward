<script setup lang="ts">
/** The eleven cells of a run row (sketch blocks.js:75-89; 7.3 adds Version after Agent, agents.js:130; steward serve S5
 *  adds Caller after Version, serve.js `?v10=a`): status (+ code), started, agent, version, duration (counting while
 *  running, "no end" when abandoned), cost, tokens, model / tool calls, run id, session. Numbers are the run's subtree
 *  (D1, P2). */
import { computed } from 'vue';
import type { RunRow } from '@/api/types';
import { dur, mid, tok } from '@/format';
import { unpricedTitle } from '@/trace';
import { useNow } from '@/lib/now';
import CostCell from './CostCell.vue';
import IdCell from './IdCell.vue';
import RelTime from './RelTime.vue';
import RunVersion from './RunVersion.vue';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ run: RunRow }>();
const now = useNow();
const t = computed(() => tok(props.run.tokens));
const elapsed = computed(() => dur(Math.max(0, now.value - Date.parse(props.run.startedAt))));
</script>

<template>
  <!-- D33: the error code on its own line under the pill (all ten columns fit at 1280 on Mac and Linux) -->
  <td class="c-status" :class="{ 'c-status-2': run.errorCode }"><StatusPill :status="run.status" /><span v-if="run.errorCode" class="mono code-sm code-under" title="error code">{{ run.errorCode }}</span></td>
  <td class="c-time"><RelTime :iso="run.startedAt" /></td>
  <!-- 9.4 (contract §21.4): an OTLP run shows its service.name and the OTLP tag; the tag never wraps, the name gives way -->
  <td v-if="run.source === 'otlp'" class="c-agent"><span class="rc-src"><span class="trunc" :title="`service.name: ${run.serviceName ?? '—'}`">{{ run.serviceName ?? '—' }}</span><span class="rc-tag" title="Sent with OpenTelemetry (OTLP)" data-otlp-tag>OTLP</span></span></td>
  <td v-else class="c-agent"><span class="trunc" :title="run.agentId ?? undefined">{{ run.agentId ?? '—' }}</span></td>
  <td class="ag-c-ver"><RunVersion :version="run.agentVersion" :agent-id="run.agentId" pid="" /></td>
  <!-- steward serve S5 (contract §22.2): the serve key the run was started with, or "—" (OTLP runs never have one) -->
  <td class="sv-c-caller"><span v-if="run.serveKey" class="trunc" :title="`serve key ${run.serveKey.label} (${run.serveKey.id})`">{{ run.serveKey.label }}</span><span v-else class="muted" title="no serve key: the app ran it itself">—</span></td>
  <td class="num c-dur">
    <span v-if="run.status === 'running'" data-elapsed>{{ elapsed }}</span>
    <span v-else-if="run.status === 'abandoned'" class="muted" title="no end event received">no end</span>
    <template v-else>{{ dur(run.durationMs) }}</template>
  </td>
  <td v-if="run.source === 'otlp' && run.costUsd === null" class="num c-cost"><span class="muted" :title="unpricedTitle(run.unpricedModel)" data-cost-unknown>—</span></td>
  <td v-else class="num c-cost"><CostCell :cost="run.costUsd" :unpriced-calls="run.unpricedCalls" :plus-title="run.source === 'otlp' && run.unpricedCalls ? `${unpricedTitle(run.unpricedModel)} (${run.unpricedCalls} call${run.unpricedCalls > 1 ? 's' : ''} not included)` : null" compact /></td>
  <td class="num"><span :title="t.title ?? undefined">{{ t.text }}</span></td>
  <td class="num"><span :title="`${run.modelCalls} model calls, ${run.toolCalls} tool calls`">{{ run.modelCalls }} / {{ run.toolCalls }}</span></td>
  <td class="c-id"><IdCell :id="run.runId" /></td>
  <td class="c-sess"><span v-if="run.sessionId" class="mono trunc" :title="run.sessionId">{{ mid(run.sessionId, 6) }}</span><span v-else class="muted">—</span></td>
</template>
