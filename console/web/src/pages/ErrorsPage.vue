<script setup lang="ts">
/** Errors (sketch variant-a.js:162, blocks.js:224-233; contract §10): failures of the last 24 h grouped by kind, name
 *  and code, each counted once at the span that failed (D7); abandoned runs are a derived group. A row shows the code
 *  and its plain meaning ("unknown code" for one the UI does not know, contract §10), where it failed, the counts, first
 *  and last seen, and "Newest run" opening that run's trace at the failing span. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { Table } from '@/components/ui/table';
import { errorMeaning, UNKNOWN_TITLE } from '@/api/errorCodes';
import { fetchErrors, keys } from '@/api/queries';
import type { ErrorGroup, Me } from '@/api/types';
import { includeEvalOf } from '@/evals';
import { num } from '@/format';
import EvalToggle from '@/components/EvalToggle.vue';
import EmptyState from '@/components/EmptyState.vue';
import KindIcon from '@/components/KindIcon.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

defineProps<{ me: Me }>();
const route = useRoute();
const pid = computed(() => String(route.params['projectId']));
// 8.3 (S9): spans of eval runs are left out unless `?includeEval=1` (the URL keeps it)
const router = useRouter();
const includeEval = computed(() => includeEvalOf(route.query));
const q = useQuery({ queryKey: computed(() => keys.errors(pid.value, includeEval.value)), queryFn: () => fetchErrors(pid.value, includeEval.value) });
const setEval = (on: boolean): void => {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, includeEval: on ? '1' : null })) if (typeof v === 'string' && v !== '') next[k] = v;
  void router.push({ query: next });
};
const word = (g: ErrorGroup): string => ({ model: 'model call', tool: 'tool call', run: 'run', workflow: 'workflow' } as Record<string, string>)[g.kind] ?? g.kind;
// 9.4 (contract §21.9): a group of spans sent through `/otlp` carries the app's own `error.type`
const OTLP_MEANING = 'error.type sent by an OpenTelemetry app';
const meaning = (g: ErrorGroup): string => (g.source === 'otlp' ? OTLP_MEANING : errorMeaning(g.errorCode) ?? 'unknown code');
const meaningTitle = (g: ErrorGroup): string => (g.source === 'otlp' ? OTLP_MEANING : errorMeaning(g.errorCode) ?? UNKNOWN_TITLE);
const href = (g: ErrorGroup): string => `/p/${encodeURIComponent(pid.value)}/runs/${encodeURIComponent(g.sampleRunId)}${g.sampleSpanId && g.sampleSpanId !== g.sampleRunId ? `?span=${encodeURIComponent(g.sampleSpanId)}` : ''}`;
</script>

<template>
  <PageHeader>
    Errors
    <template #sub><span class="muted">Failed spans grouped by error code · last 24 h</span></template>
  </PageHeader>
  <div v-if="q.data.value" class="row-gap ev-err-f" data-ev-err-f><EvalToggle :on="includeEval" :count="q.data.value.evalRuns" @change="setEval" /></div>
  <SkeletonRows v-if="q.isPending.value" :head="['Error', 'Where', 'Count', 'Runs', 'First seen', 'Last seen', '']" :num="[2, 3]" :rows="6" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <EmptyState v-else-if="!q.data.value?.groups.length" title="No errors in the last 24 h">Failed model calls, failed or denied tool calls and abandoned runs show up here, grouped by error code.</EmptyState>
  <template v-else>
    <Table data-table="errors">
      <thead><tr>
        <th scope="col">Error</th><th scope="col">Where</th><th scope="col" class="num">Count</th><th scope="col" class="num">Runs</th>
        <th scope="col">First seen</th><th scope="col">Last seen</th><th scope="col"><span class="sr">Example</span></th>
      </tr></thead>
      <tbody>
        <tr v-for="g in q.data.value.groups" :key="`${g.kind}|${g.name}|${g.errorCode}|${g.derived}|${g.source}`" :data-error="g.errorCode ?? '(no code)'">
          <td class="c-err"><span class="mono code">{{ g.errorCode ?? '(no code)' }}</span><span class="muted small trunc" :title="meaningTitle(g)">{{ meaning(g) }}</span></td>
          <td class="c-where"><KindIcon :kind="g.kind" :word="word(g)" /><span class="mono trunc" :title="g.name">{{ g.name }}</span><template v-if="g.derived"> <span class="muted small">(derived)</span></template></td>
          <td class="num">{{ num(g.count) }}</td>
          <td class="num">{{ num(g.runs) }}</td>
          <td><RelTime :iso="g.firstSeen" /></td>
          <td><RelTime :iso="g.lastSeen" /></td>
          <td><RouterLink class="link" :to="href(g)">Newest run</RouterLink></td>
        </tr>
      </tbody>
    </Table>
    <p v-if="q.data.value.truncated" class="muted small foot-note">The 100 largest groups are listed.</p>
  </template>
</template>
