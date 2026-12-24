<script setup lang="ts">
/** An eval run (owner pick E1 "verdict banner + case table", sketch evals.js:182-226; screen contract §20.12, §20.8):
 *  crumbs (`Evals › suite › run id`), the header (suite · UTC time; SHA · ref · agent version link · duration), the
 *  verdict banner (fail / pass / no gate: reasons or "Every rule held.", score means, the baseline line from the run's
 *  gate snapshot), then Cases: All / Failing (`?failing=1`), failing first, 50 per page with "Load more"; a row opens
 *  the case's history. States: loading, error ("Couldn't load this run"), unknown run (404 EVAL_RUN_NOT_FOUND). */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import { ChevronRight, CircleCheck, CircleX, Info } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { fetchEvalCases, fetchEvalRun, keys } from '@/api/queries';
import type { EvalCaseRow, Me } from '@/api/types';
import { baselineLine, evalPct, runTitleTime, score2, shortRunId, traceCell, verdictBanner } from '@/evals';
import { abs, dur, num } from '@/format';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import StatusPill from '@/components/StatusPill.vue';

// the shell hands every page the viewer; this page reads the same for members and admins
defineProps<{ me?: Me }>();
const route = useRoute();
const router = useRouter();
const pid = computed(() => String(route.params['projectId']));
const suite = computed(() => String(route.params['suite']));
const runId = computed(() => String(route.params['runId']));
const failing = computed(() => route.query['failing'] === '1');
const listHref = computed(() => `/p/${encodeURIComponent(pid.value)}/evals`);
const suiteHref = computed(() => `${listHref.value}/${encodeURIComponent(suite.value)}`);
const runHref = (id: string): string => `${suiteHref.value}/runs/${encodeURIComponent(id)}`;
const caseHref = (id: string): string => `${suiteHref.value}/cases?${new URLSearchParams({ id }).toString()}`;
const verHref = (agent: string, v: string): string => `/p/${encodeURIComponent(pid.value)}/agents/${encodeURIComponent(agent)}/versions/${encodeURIComponent(v)}`;

const q = useQuery({ queryKey: computed(() => keys.evalRun(pid.value, suite.value, runId.value)), queryFn: () => fetchEvalRun(pid.value, suite.value, runId.value) });
const run = computed(() => q.data.value?.run ?? null);
const notFound = computed(() => !run.value && q.error.value instanceof ApiProblem && q.error.value.status === 404);
const banner = computed(() => (run.value ? verdictBanner(run.value) : null));
const base = computed(() => (run.value ? baselineLine(run.value) : null));
const runDur = computed(() => (run.value?.startedAt && run.value.endedAt ? dur(Date.parse(run.value.endedAt) - Date.parse(run.value.startedAt)) : null));

// Cases: failing first, then by case id; 50 per page; later pages append (a refetch of page 1 starts over)
const cq = useQuery({ queryKey: computed(() => keys.evalCases(pid.value, suite.value, runId.value, failing.value)), queryFn: () => fetchEvalCases(pid.value, suite.value, runId.value, failing.value), enabled: computed(() => !notFound.value) });
const more = ref<EvalCaseRow[]>([]);
const next = ref<string | null>(null);
const loadingMore = ref(false);
const moreError = ref<unknown>(null);
watch(() => cq.data.value, (d) => { more.value = []; next.value = d?.next ?? null; moreError.value = null; }, { immediate: true });
async function loadMore(): Promise<void> {
  if (!next.value || loadingMore.value) return;
  loadingMore.value = true; moreError.value = null;
  try { const p = await fetchEvalCases(pid.value, suite.value, runId.value, failing.value, next.value); more.value = [...more.value, ...p.cases]; next.value = p.next; } catch (err) { moreError.value = err; } finally { loadingMore.value = false; }
}
const cases = computed(() => [...(cq.data.value?.cases ?? []), ...more.value]);
const setFailing = (f: boolean): void => { void router.replace({ query: { ...route.query, failing: f ? '1' : undefined } }); };
const trace = (c: EvalCaseRow) => traceCell(c, pid.value, cq.data.value?.traceProject ?? null);
</script>

<template>
  <PageHeader>
    <template #crumbs><RouterLink :to="listHref">Evals</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><RouterLink class="mono trunc" :to="suiteHref">{{ suite }}</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono trunc" :title="runId">{{ notFound ? runId : shortRunId(runId) }}</span></template>
    <template v-if="notFound">Not found</template>
    <template v-else-if="run"><span class="mono trunc">{{ suite }}</span> <span class="muted">· {{ runTitleTime(run.receivedAt) }}</span></template>
    <template v-else>Eval run</template>
    <template v-if="run" #sub>
      <span data-ev-run-sub><span class="mono">{{ run.gitSha ?? '—' }}</span><template v-if="run.gitRef">{{ ' ' }}<span class="muted mono">{{ run.gitRef }}</span></template> · <template v-if="run.agentId">{{ run.agentId }} <RouterLink v-if="run.agentVersion" class="link mono" :to="verHref(run.agentId, run.agentVersion)" :title="`${run.agentId} version ${run.agentVersion}`">v{{ run.agentVersion }}</RouterLink></template><span v-else class="muted">no agent</span><template v-if="runDur"> · <span class="muted whitespace-nowrap" data-ev-run-dur>{{ runDur }}</span></template></span>
    </template>
  </PageHeader>
  <EmptyState v-if="notFound" :title="`No run ${runId} in ${suite}`">
    The link may point at a run that was deleted with its suite, or at another project.
    <template #actions><RouterLink class="btn btn-secondary" :to="suiteHref" data-back>Back to {{ suite }}</RouterLink></template>
  </EmptyState>
  <template v-else-if="q.isPending.value">
    <SkeletonBlock :lines="3" />
    <SkeletonRows :rows="10" :cols="5" />
  </template>
  <ProblemBlock v-else-if="!run" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load this run" />
  <template v-else>
    <div class="callout ev-verdict" :class="`callout-${banner!.tone}`" role="status" data-ev-verdict>
      <CircleCheck v-if="banner!.tone === 'success'" class="ic" :size="16" aria-hidden="true" />
      <CircleX v-else-if="banner!.tone === 'danger'" class="ic" :size="16" aria-hidden="true" />
      <Info v-else class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong>{{ banner!.title }}</strong>
        <ul v-if="run.reasons.length" class="ev-reasons" data-ev-reasons><li v-for="(r, i) in run.reasons" :key="i">{{ r }}</li></ul>
        <p v-else-if="run.verdict === 'pass'">Every rule held.</p>
        <p v-if="Object.keys(run.scoreMeans).length" class="ev-means" data-ev-means>Score means: <template v-for="([k, v], i) in Object.entries(run.scoreMeans)" :key="k"><template v-if="i"> · </template>{{ k }} <strong>{{ score2(v) }}</strong></template></p>
        <p v-if="base!.kind === 'norule'" class="small muted ev-base" data-ev-base>No baseline rule on this gate.</p>
        <p v-else-if="base!.kind === 'none'" class="small muted ev-base" data-ev-base>No baseline: no passing run of <span class="mono">{{ base!.agentId ?? '—' }}</span> v{{ base!.version ?? '—' }} ({{ base!.alias }}) on <span class="mono">{{ base!.ref }}</span> yet.</p>
        <p v-else class="small ev-base" data-ev-base>vs <span class="mono">{{ base!.alias }}</span> (v{{ base!.version }}) on <span class="mono">{{ base!.ref }}</span>, run <RouterLink class="link whitespace-nowrap" :to="runHref(base!.runId)">{{ abs(base!.receivedAt) }}</RouterLink> · {{ evalPct(base!.passRate) }}</p>
      </div>
    </div>

    <section class="ev-sec" aria-labelledby="ev-h-c">
      <h2 id="ev-h-c" class="h-sec">Cases</h2>
      <div class="row-gap ev-case-f">
        <span class="seg" role="group" aria-label="Cases" data-ev-cases-f><button type="button" :aria-pressed="!failing" @click="setFailing(false)">All {{ num(run.cases) }}</button><button type="button" :aria-pressed="failing" @click="setFailing(true)">Failing {{ num(run.failing) }}</button></span>
        <span class="muted small">failing first, then by case id</span>
      </div>
      <SkeletonRows v-if="cq.isPending.value" :rows="10" :cols="5" />
      <ProblemBlock v-else-if="!cq.data.value" :error="cq.error.value" :retry="() => cq.refetch()" title="Couldn't load this run" />
      <template v-else>
        <Table class="tbl-click ev-cases" data-table="eval-cases">
          <caption class="sr-only">Cases, failing first</caption>
          <thead><tr><th scope="col">Case</th><th scope="col">Result</th><th scope="col" class="num">Scores</th><th scope="col">Detail</th><th scope="col">Trace</th></tr></thead>
          <tbody>
            <tr v-for="c in cases" :key="c.id" tabindex="0" :data-case="c.id" @click="router.push(caseHref(c.id))" @keydown.enter.self="router.push(caseHref(c.id))">
              <td class="ev-c-case"><span class="trunc mono" :title="c.id">{{ c.id }}</span><template v-if="c.newlyFailing">{{ ' ' }}<span class="pill pill-warning ev-new" data-ev-new>newly failing</span></template></td>
              <td><StatusPill :status="c.pass ? 'ok' : 'error'" :label="c.pass ? 'Pass' : 'Fail'" /></td>
              <td class="ev-c-sc num"><template v-if="Object.keys(c.scores).length"><template v-for="([k, v], i) in Object.entries(c.scores)" :key="k"><template v-if="i"> · </template><span :title="k">{{ score2(v) }}</span></template></template><span v-else class="muted">—</span></td>
              <td class="ev-c-det">
                <span v-if="c.pass" class="muted">—</span>
                <span v-else-if="c.detailDeleted" class="muted small">detail deleted after {{ cq.data.value.detailRetentionDays }} days</span>
                <span v-else class="trunc" :title="c.detail ?? undefined"><span v-if="c.metric" class="mono small muted">{{ c.metric }}</span>{{ c.metric && c.detail ? ' ' : '' }}{{ c.detail ?? '' }}</span>
              </td>
              <td class="ev-c-tr" data-ev-trace>
                <RouterLink v-if="trace(c).kind === 'open'" class="link small" :to="(trace(c) as { href: string }).href" @click.stop>Open run</RouterLink>
                <RouterLink v-else-if="trace(c).kind === 'xproj'" class="link small" :to="(trace(c) as { href: string }).href" :title="`The case ran in project ${(trace(c) as { project: string }).project}`" @click.stop>run in another project</RouterLink>
                <span v-else-if="trace(c).kind === 'notstored'" class="muted small" title="Retention removed the run, or the exporter dropped it">run not stored</span>
                <span v-else class="muted small">no trace</span>
              </td>
            </tr>
          </tbody>
        </Table>
        <ProblemBlock v-if="moreError" :error="moreError" :retry="loadMore" />
        <div class="pager">
          <span class="muted small" data-ev-cases-count>{{ num(cases.length) }} of {{ num(cq.data.value.total) }} cases</span>
          <button v-if="next" type="button" class="btn btn-secondary btn-sm" :disabled="loadingMore" :aria-busy="loadingMore || undefined" data-ev-cases-more @click="loadMore">Load more</button>
        </div>
      </template>
    </section>
  </template>
</template>
