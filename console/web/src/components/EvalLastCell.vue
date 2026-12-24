<script setup lang="ts">
/** E8 "Last eval" (sketch evals.js:416-431, owner extra): per suite, the newest run of this agent version on the suite
 *  gate's baseline ref (else the default branch; never PR refs) — a verdict pill and the suite name linking to the run,
 *  its ref, time and pass rate in the `title`; "no eval runs on main" when none. From the answer's `lastEvals`. */
import { RouterLink } from 'vue-router';
import type { AgentResponse } from '@/api/types';
import { evalPct, verdictPill } from '@/evals';
import { abs } from '@/format';
import StatusPill from './StatusPill.vue';

type LastEval = AgentResponse['versions'][number]['lastEvals'][number];
const props = defineProps<{ pid: string; evals: LastEval[] }>();
const href = (l: LastEval): string => `/p/${encodeURIComponent(props.pid)}/evals/${encodeURIComponent(l.suite)}/runs/${encodeURIComponent(l.runId)}`;
</script>

<template>
  <template v-if="evals.length">
    <template v-for="(l, i) in evals" :key="l.suite"><template v-if="i">{{ ' ' }}</template><RouterLink class="ev-e8" :to="href(l)" :title="`${l.suite}: last run on ${l.ref}, ${abs(l.receivedAt)}, ${evalPct(l.passRate)}`" data-e8 @click.stop><StatusPill :status="verdictPill(l.verdict).status" :label="verdictPill(l.verdict).label" /><span class="mono small trunc">{{ l.suite }}</span></RouterLink></template>
  </template>
  <span v-else class="muted small" data-e8-none>no eval runs on main</span>
</template>
