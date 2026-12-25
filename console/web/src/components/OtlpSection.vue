<script setup lang="ts">
/** S1 "Send traces with OpenTelemetry" (screen contract §21.2; sketch reach.js:150-187, reach.css `rc-*`): heading,
 *  callouts, three KPI cards (or the "no span yet" line), Endpoint / Key / Content, the env snippet, and the line on
 *  what OpenTelemetry apps do not get. The endpoint off: only its callout. Admins get "Create key"; members read.
 *  Its own read (`GET /api/projects/:id/otlp`): while it loads, a 3-line skeleton in place of the cards; when it fails,
 *  the problem block "OpenTelemetry status is not available" with Retry (both keep the last line, as drawn). */
import { computed } from 'vue';
import { ApiProblem } from '@/api/client';
import { Info, TriangleAlert } from '@lucide/vue';
import type { BudgetResponse, ProjectOtlp } from '@/api/types';
import { num, usd } from '@/format';
import { vScrollFocus } from '@/lib/scrollFocus';
import { CONTENT_OFF, CONTENT_ON, EMPTY_TEXT, NOT_GET, envSnippet, otlpCallouts, otlpView, rejectedReasons, rejectedTitle, rejectedTotal } from '@/otlp';
import CopyButton from './CopyButton.vue';
import ProblemBlock from './ProblemBlock.vue';
import SkeletonBlock from './SkeletonBlock.vue';

const props = defineProps<{ otlp: ProjectOtlp | null; contentEnabled: boolean; isAdmin: boolean; budget?: BudgetResponse['budget'] | null; error?: unknown; retry?: (() => void) | null }>();
const emit = defineEmits<{ createKey: [] }>();
const view = computed(() => (props.error ? 'error' : props.otlp ? otlpView(props.otlp) : 'loading'));
const callouts = computed(() => (props.otlp && !props.error ? otlpCallouts(props.otlp, props.budget) : []));
const origin = window.location.origin;
const endpoint = computed(() => props.otlp?.endpoint ?? `${origin}/otlp`);
const reasons = computed(() => (props.otlp ? rejectedReasons(props.otlp) : ''));
const errText = computed(() => ({ title: 'OpenTelemetry status is not available', detail: props.error instanceof ApiProblem ? props.error.detail ?? '' : 'The Console did not answer. Check the connection.', fix: 'The endpoint keeps accepting spans while this page cannot read them.' }));
</script>

<template>
  <section class="a-sec rc-sec" aria-labelledby="rc-h" data-otlp-section :data-otlp-view="view">
    <div class="rc-h"><h2 id="rc-h" class="h-sec">Send traces with OpenTelemetry</h2></div>
    <div v-for="c in callouts" :key="c.key" :class="['callout', `callout-${c.tone}`]" role="status" :data-otlp-callout="c.key">
      <Info v-if="c.tone === 'info'" class="ic" :size="16" aria-hidden="true" /><TriangleAlert v-else class="ic" :size="16" aria-hidden="true" />
      <div><strong>{{ c.title }}</strong><p>{{ c.body }}</p></div>
    </div>
    <div v-if="view === 'off'" class="callout callout-info rc-off" role="status" data-otlp-callout="off">
      <Info class="ic" :size="16" aria-hidden="true" />
      <div><strong>The OpenTelemetry endpoint is off on this Console.</strong><p><span class="mono">STEWARD_CONSOLE_OTLP=off</span>: <span class="mono">{{ origin }}/otlp</span> answers 404. An admin turns it on in console.env and restarts.</p></div>
    </div>
    <template v-else-if="view === 'loading' || view === 'error'">
      <SkeletonBlock v-if="view === 'loading'" :lines="3" />
      <ProblemBlock v-else :error="error" :text="errText" :retry="retry ?? null" />
      <p class="muted small rc-not">{{ NOT_GET }}</p>
    </template>
    <template v-else-if="otlp">
      <p v-if="view === 'empty'" class="muted" data-otlp-empty>{{ EMPTY_TEXT }}</p>
      <div v-else class="kpis rc-kpis" data-otlp-kpis>
        <div class="kpi"><span class="kpi-label">Spans today</span><span class="kpi-value">{{ num(otlp.spansToday) }}</span><span class="kpi-sub muted small">of {{ num(otlp.caps.spansPerDay) }} a day · UTC</span></div>
        <div class="kpi"><span class="kpi-label">Rejected today</span><span class="kpi-value">{{ num(rejectedTotal(otlp)) }}</span><span class="kpi-sub muted small rc-reasons" :title="rejectedTitle(otlp) || undefined" data-otlp-reasons>{{ reasons }}</span></div>
        <div class="kpi"><span class="kpi-label">Waiting for a root</span><span class="kpi-value">{{ num(otlp.waitingForRoot.spans) }}</span><span class="kpi-sub muted small">cost waiting: <span :title="`${otlp.waitingForRoot.costUsd} USD`">{{ usd(otlp.waitingForRoot.costUsd) }}</span> in {{ num(otlp.waitingForRoot.spans) }} spans</span></div>
      </div>
      <dl class="kvs rc-kvs">
        <div class="kv"><dt>Endpoint</dt><dd><span class="mono" data-otlp-endpoint>{{ endpoint }}</span><CopyButton :text="endpoint" label="Copy endpoint" /></dd></div>
        <div class="kv"><dt>Key</dt><dd>
          <span v-if="isAdmin">Use a key of scope <span class="mono">ingest</span>: <button type="button" class="link rc-linkbtn" data-action="otlp-new-key" @click="emit('createKey')">Create key</button></span>
          <span v-else>Use a key of scope <span class="mono">ingest</span>; an admin creates keys.</span>
        </dd></div>
        <div class="kv"><dt>Content</dt><dd data-otlp-content>{{ contentEnabled ? CONTENT_ON : CONTENT_OFF }}</dd></div>
      </dl>
      <pre v-scroll-focus class="code" data-otlp-snippet><code>{{ envSnippet(endpoint) }}</code></pre>
      <p class="muted small rc-not">{{ NOT_GET }}</p>
    </template>
  </section>
</template>
