<script setup lang="ts">
/** A case's history (owner pick E1, sketch evals.js:236-245; screen contract §20.3): crumbs (`Evals › suite › case id`),
 *  the case id as title (truncating, full id in `title`), "Last 30 runs of <suite> · 26 passed" ("Seen in one run so
 *  far" for one run), the strip (30 cells, oldest left; a fail cell danger with a lighter lower third; `role="img"`
 *  with the counts) and its legend row, then the runs table (Run · Version · Git · Result; rows → run page). The case id
 *  is only ever the `?id=` query parameter (plan p9: emoji, `/` and 128 characters). States: loading, error. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import { ChevronRight } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { fetchEvalCase, keys } from '@/api/queries';
import type { Me } from '@/api/types';
import { shortGitRef } from '@/evals';
import { abs, num, rel } from '@/format';
import { useNow } from '@/lib/now';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import StatusPill from '@/components/StatusPill.vue';

// the shell hands every page the viewer; this page reads the same for members and admins
defineProps<{ me?: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const pid = computed(() => String(route.params['projectId']));
const suite = computed(() => String(route.params['suite']));
const caseId = computed(() => (typeof route.query['id'] === 'string' ? route.query['id'] : ''));
const listHref = computed(() => `/p/${encodeURIComponent(pid.value)}/evals`);
const suiteHref = computed(() => `${listHref.value}/${encodeURIComponent(suite.value)}`);
const runHref = (id: string): string => `${suiteHref.value}/runs/${encodeURIComponent(id)}`;
const verHref = (agent: string, v: string): string => `/p/${encodeURIComponent(pid.value)}/agents/${encodeURIComponent(agent)}/versions/${encodeURIComponent(v)}`;

const q = useQuery({ queryKey: computed(() => keys.evalCase(pid.value, suite.value, caseId.value)), queryFn: () => fetchEvalCase(pid.value, suite.value, caseId.value), enabled: computed(() => caseId.value !== '') });
const h = computed(() => q.data.value ?? null);
const suiteMissing = computed(() => !h.value && q.error.value instanceof ApiProblem && q.error.value.status === 404);
const passed = computed(() => (h.value?.runs ?? []).filter((r) => r.pass).length);
const failedN = computed(() => (h.value?.runs.length ?? 0) - passed.value);
const strip = computed(() => [...(h.value?.runs ?? [])].reverse()); // oldest left, newest right
</script>

<template>
  <PageHeader>
    <template #crumbs><RouterLink :to="listHref">Evals</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><RouterLink class="mono trunc" :to="suiteHref">{{ suite }}</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono trunc" :title="caseId">{{ caseId }}</span></template>
    <template v-if="suiteMissing">Not found</template>
    <span v-else-if="h" class="mono trunc ev-case-t" :title="caseId" data-ev-case-title>{{ caseId }}</span>
    <template v-else>Case</template>
    <template v-if="h" #sub>
      <span class="muted" data-ev-case-sub>{{ h.runs.length === 1 ? 'Seen in one run so far' : `Last ${num(h.runs.length)} runs of ${suite}` }} · {{ num(passed) }} passed</span>
    </template>
  </PageHeader>
  <EmptyState v-if="suiteMissing" :title="`No suite ${suite} in this project`">
    Suite names are case-sensitive. A suite appears when CI first posts a run with that name.
    <template #actions><RouterLink class="btn btn-secondary" :to="listHref" data-back>Back to evals</RouterLink></template>
  </EmptyState>
  <SkeletonBlock v-else-if="q.isPending.value && caseId !== ''" :lines="2" />
  <ProblemBlock v-else-if="!h" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load this case" />
  <template v-else>
    <div class="ev-strip" role="img" :aria-label="`Last ${h.runs.length} runs: ${passed} passed, ${failedN} failed; oldest left`" data-ev-strip>
      <span v-for="r in strip" :key="r.runId" class="ev-cell" :class="r.pass ? 'is-pass' : 'is-fail'" :title="`${abs(r.receivedAt)} · ${r.pass ? 'pass' : 'fail'}`" />
    </div>
    <div class="ev-legend small" data-ev-strip-legend><span><span class="ev-k ev-k-pass ev-k-sq" />pass</span><span><span class="ev-k ev-k-fail ev-k-sq" />fail</span><span class="muted">oldest left · newest right</span></div>
    <div class="a-gap" />
    <Table class="tbl-click ev-chist" data-table="eval-case-history">
      <caption class="sr-only">Runs of this case, newest first</caption>
      <thead><tr><th scope="col">Run</th><th scope="col">Version</th><th scope="col">Git</th><th scope="col">Result</th></tr></thead>
      <tbody>
        <tr v-for="r in h.runs" :key="r.runId" tabindex="0" :data-run="r.runId" @click="router.push(runHref(r.runId))" @keydown.enter.self="router.push(runHref(r.runId))">
          <td class="ev-c-when"><RouterLink class="link" :to="runHref(r.runId)" :title="rel(r.receivedAt, local).title ?? undefined" @click.stop>{{ rel(r.receivedAt, local).text }}</RouterLink></td>
          <td><RouterLink v-if="r.agentId && r.agentVersion" class="link mono" :to="verHref(r.agentId, r.agentVersion)" :title="`${r.agentId} version ${r.agentVersion}`" @click.stop>v{{ r.agentVersion }}</RouterLink><span v-else class="muted">—</span></td>
          <td class="ev-c-git"><span class="trunc" :title="[r.gitSha, r.gitRef].filter(Boolean).join(' ')"><span class="mono">{{ r.gitSha ?? '—' }}</span><template v-if="r.gitRef">{{ ' ' }}<span class="muted mono">{{ shortGitRef(r.gitRef) }}</span></template></span></td>
          <td><StatusPill :status="r.pass ? 'ok' : 'error'" :label="r.pass ? 'Pass' : 'Fail'" /></td>
        </tr>
      </tbody>
    </Table>
  </template>
</template>
