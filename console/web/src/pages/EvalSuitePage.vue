<script setup lang="ts">
/** An eval suite (owner pick E1 "trend first", sketch evals.js:144-171; screen contract §20.11, §20.8): crumbs, the
 *  header (`N runs · last … · agent <link>`, admin "Delete suite"), the member note, then one scrolling page — the Gate
 *  card (summary, who and when, admin "Edit gate" / "Add a gate", the cannot-resolve warning), "Pass rate per run" (the
 *  trend; its text table pages the filtered runs list), "By agent version" and "Runs" (keyset "Load more", the total
 *  from `total`). States: loading (3-line block + 8-row table), error ("Couldn't load this suite"), unknown suite
 *  (404 SUITE_NOT_FOUND). The gate and delete dialogs open from here (chunk D). URL: `?range=`, `?ver=`, `?tbl=1`. */
import { computed, ref, watch } from 'vue';
import { keepPreviousData, useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import { ChevronRight, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { fetchEvalRuns, fetchEvalSuite, keys, type EvalRunsFilter } from '@/api/queries';
import type { EvalRunRow, Me } from '@/api/types';
import { personName } from '@/approvals';
import { evalPct, evalRel, gateSummaryParts, NO_GATE_TEXT, score2, shortGitRef, suiteFilterOf, verdictPill } from '@/evals';
import { num, rel } from '@/format';
import { useNow } from '@/lib/now';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import StatusPill from '@/components/StatusPill.vue';
import TrendChart from '@/components/TrendChart.vue';
import DeleteSuiteDialog from '@/components/DeleteSuiteDialog.vue';
import GateDialog from '@/components/GateDialog.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
const suite = computed(() => String(route.params['suite']));
const listHref = computed(() => `/p/${encodeURIComponent(pid.value)}/evals`);
const suiteHref = computed(() => `${listHref.value}/${encodeURIComponent(suite.value)}`);
const runHref = (id: string): string => `${suiteHref.value}/runs/${encodeURIComponent(id)}`;

// the suite's agent = the agent of its newest run's version group (versions come newest first, over every run). The
// trend's version filter lives in the URL as `?agent=&ver=` (the API takes them together), so a deep link loads the
// suite once (owner ruling); a hand-written `?ver=` without `agent` gets the agent added from the first answer
const filter = computed(() => suiteFilterOf(route.query));
const q = useQuery({ queryKey: computed(() => keys.evalSuite(pid.value, suite.value, filter.value)), queryFn: () => fetchEvalSuite(pid.value, suite.value, filter.value), placeholderData: keepPreviousData });
const s = computed(() => q.data.value ?? null);
const agentId = computed(() => s.value?.versions[0]?.agentId ?? null);
watch(agentId, (a) => {
  if (a !== null && typeof route.query['ver'] === 'string' && route.query['ver'] !== '' && typeof route.query['agent'] !== 'string') setQuery({ agent: a });
});
const notFound = computed(() => !s.value && q.error.value instanceof ApiProblem && q.error.value.status === 404);
const agentVersions = computed(() => [...new Set((s.value?.versions ?? []).filter((v) => v.agentId !== null && v.agentId === agentId.value && v.agentVersion !== null).map((v) => v.agentVersion!))]
  .sort((a, b) => (Number(b) - Number(a)) || (a < b ? 1 : -1)));
const verHref = (agent: string, v: string): string => `/p/${encodeURIComponent(pid.value)}/agents/${encodeURIComponent(agent)}/versions/${encodeURIComponent(v)}`;
const agentHref = (agent: string): string => `/p/${encodeURIComponent(pid.value)}/agents/${encodeURIComponent(agent)}`;
const setQuery = (patch: Record<string, string | null>): void => {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, ...patch })) if (typeof v === 'string' && v !== '') next[k] = v;
  void router.replace({ query: next });
};

// gate card (§20.11 E1): the cannot-resolve warning when the gate has a baseline rule and the newest run had no agent id
const gate = computed(() => s.value?.gate ?? null);
const cannotResolve = computed(() => !!gate.value?.baseline && (s.value?.versions.length ?? 0) > 0 && s.value!.versions[0]!.agentId === null);
// the gate and delete dialogs
const gateOpen = ref(false);
const deleteOpen = ref(false);

// "Show as table" (owner ruling G4): the runs list under the trend's filters, 20 per page
const table = computed(() => route.query['tbl'] === '1');
const tableFilter = computed<EvalRunsFilter>(() => ({ range: filter.value.range, agent: filter.value.agent, version: filter.value.version, limit: 20 }));
const tq = useQuery({ queryKey: computed(() => keys.evalRuns(pid.value, suite.value, tableFilter.value)), queryFn: () => fetchEvalRuns(pid.value, suite.value, null, tableFilter.value), enabled: table });
const tMore = ref<EvalRunRow[]>([]);
const tNext = ref<string | null>(null);
const tLoading = ref(false);
watch(() => tq.data.value, (d) => { tMore.value = []; tNext.value = d?.next ?? null; }, { immediate: true });
async function tableMore(): Promise<void> {
  if (!tNext.value || tLoading.value) return;
  tLoading.value = true;
  try { const p = await fetchEvalRuns(pid.value, suite.value, tNext.value, tableFilter.value); tMore.value = [...tMore.value, ...p.runs]; tNext.value = p.next; } finally { tLoading.value = false; }
}
const tableRows = computed(() => [...(tq.data.value?.runs ?? []), ...tMore.value]);

// By agent version (D11): one column per score name, in first-seen order over the versions (newest first)
const noAgent = computed(() => (s.value?.versions ?? []).every((v) => v.agentId === null));
const scoreKeys = computed(() => { const out: string[] = []; for (const v of s.value?.versions ?? []) for (const k of Object.keys(v.scoreMeans)) if (!out.includes(k)) out.push(k); return out; });

// Runs: 25 per page, newest first; later pages append (a refetch of page 1 starts over)
const rq = useQuery({ queryKey: computed(() => keys.evalRuns(pid.value, suite.value)), queryFn: () => fetchEvalRuns(pid.value, suite.value), enabled: computed(() => !notFound.value) });
const more = ref<EvalRunRow[]>([]);
const next = ref<string | null>(null);
const loadingMore = ref(false);
const moreError = ref<unknown>(null);
watch(() => rq.data.value, (d) => { more.value = []; next.value = d?.next ?? null; moreError.value = null; }, { immediate: true });
async function loadMore(): Promise<void> {
  if (!next.value || loadingMore.value) return;
  loadingMore.value = true; moreError.value = null;
  try { const p = await fetchEvalRuns(pid.value, suite.value, next.value); more.value = [...more.value, ...p.runs]; next.value = p.next; } catch (err) { moreError.value = err; } finally { loadingMore.value = false; }
}
const runs = computed(() => { const seen = new Set<string>(); return [...(rq.data.value?.runs ?? []), ...more.value].filter((r) => (seen.has(r.id) ? false : (seen.add(r.id), true))); });
</script>

<template>
  <template v-if="notFound">
    <PageHeader>
      <template #crumbs><RouterLink :to="listHref">Evals</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono trunc" :title="suite">{{ suite }}</span></template>
      Not found
    </PageHeader>
    <EmptyState :title="`No suite ${suite} in this project`">
      Suite names are case-sensitive. A suite appears when CI first posts a run with that name.
      <template #actions><RouterLink class="btn btn-secondary" :to="listHref" data-back>Back to evals</RouterLink></template>
    </EmptyState>
  </template>
  <template v-else>
    <PageHeader>
      <template #crumbs><RouterLink :to="listHref">Evals</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono trunc" :title="suite">{{ suite }}</span></template>
      <span class="mono trunc" :title="suite">{{ suite }}</span>
      <template v-if="s" #sub>
        <span class="muted" data-ev-sub>{{ num(s.total) }} runs<template v-if="s.lastRunAt"> · last <span :title="rel(s.lastRunAt, local).title ?? undefined">{{ rel(s.lastRunAt, local).text }}</span></template><template v-if="agentId"> · agent <RouterLink class="link mono" :to="agentHref(agentId)">{{ agentId }}</RouterLink></template></span>
      </template>
      <template v-if="s && isAdmin" #actions><Button variant="ghost" size="sm" data-ev-delete @click="deleteOpen = true">Delete suite</Button></template>
    </PageHeader>
    <template v-if="q.isPending.value">
      <SkeletonBlock :lines="3" />
      <div class="a-gap" />
      <SkeletonRows :rows="8" :cols="6" />
    </template>
    <ProblemBlock v-else-if="!s" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load this suite" />
    <template v-else>
      <MemberNote v-if="!isAdmin">Admins edit gates and delete suites.</MemberNote>
      <section class="ev-gate" aria-labelledby="ev-h-gate" data-ev-gate>
        <div class="ev-gate-h">
          <h2 id="ev-h-gate" class="h-sec">Gate</h2>
          <div v-if="isAdmin" class="row-gap">
            <Button v-if="gate" variant="secondary" size="sm" data-ev-edit-gate @click="gateOpen = true">Edit gate</Button>
            <Button v-else size="sm" data-ev-add-gate @click="gateOpen = true">Add a gate</Button>
          </div>
        </div>
        <p class="ev-gate-s" data-gate-summary>
          <template v-if="gateSummaryParts(gate)"><template v-for="(rule, i) in gateSummaryParts(gate)" :key="i"><template v-if="i"> · </template><template v-for="(p, j) in rule" :key="j"><span v-if="p.mono" class="mono">{{ p.text }}</span><template v-else>{{ p.text }}</template></template></template></template>
          <span v-else class="muted">{{ NO_GATE_TEXT }}</span>
        </p>
        <p v-if="gate" class="small muted" data-ev-set>Set <span :title="s.gateUpdatedAt ? evalRel(s.gateUpdatedAt, local).title ?? undefined : undefined">{{ s.gateUpdatedAt ? evalRel(s.gateUpdatedAt, local).text : '—' }}</span><template v-if="s.gateUpdatedBy"> by <span :title="s.gateUpdatedBy">{{ personName(s.gateUpdatedBy) }}</span></template> · the CI step fails when a run fails the gate</p>
        <p v-else class="small muted" data-ev-set>Runs are stored and charted; nothing fails CI.</p>
        <div v-if="cannotResolve && gate?.baseline" class="callout callout-warning" role="status" data-ev-noagent>
          <TriangleAlert class="ic" :size="16" aria-hidden="true" />
          <div><strong>The gate cannot resolve its baseline</strong><p>The last run carried no agent id, so <span class="mono">{{ gate.baseline.alias }}</span> has nothing to point at. Post runs with <span class="mono">agent</span> set, or remove the baseline rule.</p></div>
        </div>
      </section>

      <section class="ev-sec" aria-labelledby="ev-h-tr">
        <h2 id="ev-h-tr" class="h-sec">Pass rate per run</h2>
        <TrendChart
          :trend="s.trend" :min-pass-rate="gate?.minPassRate ?? null" :agent-id="agentId" :versions="agentVersions" :version="filter.version"
          :table="table" :now="local" :pid="pid" :table-rows="tableRows" :table-total="tq.data.value?.total" :table-more="!!tNext" :table-loading="tq.isPending.value && table || tLoading" :table-error="tq.error.value"
          @range="(r) => setQuery({ range: r })" @version="(v) => setQuery({ ver: v, agent: v ? agentId : null })" @table="(t) => setQuery({ tbl: t ? '1' : null })" @more="tableMore" @retry="() => tq.refetch()"
        />
      </section>

      <section class="ev-sec" aria-labelledby="ev-h-v">
        <h2 id="ev-h-v" class="h-sec">By agent version</h2>
        <p v-if="noAgent" class="muted small ev-none" data-ev-noagent-versions>These runs carry no agent version (retrieval evals run no agent loop).</p>
        <Table v-else class="ev-vers" data-table="eval-versions">
          <caption class="sr-only">Pass rate by agent version</caption>
          <thead><tr><th scope="col">Version</th><th scope="col" class="num">Runs</th><th scope="col" class="num">Mean pass rate</th><th v-for="k in scoreKeys" :key="k" scope="col" class="num">{{ k }}</th><th scope="col">Last run</th></tr></thead>
          <tbody>
            <tr v-for="v in s.versions" :key="`${v.agentId}/${v.agentVersion}`" :data-version="v.agentVersion ?? ''">
              <td><RouterLink v-if="v.agentId && v.agentVersion" class="link mono" :to="verHref(v.agentId, v.agentVersion)" :title="`${v.agentId} version ${v.agentVersion}`">v{{ v.agentVersion }}</RouterLink><span v-else class="muted">—</span></td>
              <td class="num">{{ num(v.runs) }}</td>
              <td class="num">{{ evalPct(v.meanPassRate) }}</td>
              <td v-for="k in scoreKeys" :key="k" class="num">{{ v.scoreMeans[k] !== undefined ? score2(v.scoreMeans[k]!) : '—' }}</td>
              <td><span class="trunc" :title="rel(v.lastRunAt, local).title ?? undefined">{{ rel(v.lastRunAt, local).text }}</span></td>
            </tr>
          </tbody>
        </Table>
      </section>

      <section class="ev-sec" aria-labelledby="ev-h-r">
        <h2 id="ev-h-r" class="h-sec">Runs</h2>
        <SkeletonRows v-if="rq.isPending.value" :rows="8" :cols="6" />
        <ProblemBlock v-else-if="!rq.data.value" :error="rq.error.value" :retry="() => rq.refetch()" title="Couldn't load this suite" />
        <template v-else>
          <Table class="tbl-click ev-runs" data-table="eval-runs">
            <caption class="sr-only">Runs of {{ suite }}, newest first</caption>
            <thead><tr><th scope="col">Received</th><th scope="col">Git</th><th scope="col">Version</th><th scope="col">Verdict</th><th scope="col" class="num">Pass rate</th><th scope="col">Baseline</th></tr></thead>
            <tbody>
              <tr v-for="r in runs" :key="r.id" tabindex="0" :data-run="r.id" @click="router.push(runHref(r.id))" @keydown.enter.self="router.push(runHref(r.id))">
                <td class="ev-c-when"><RouterLink class="link" :to="runHref(r.id)" :title="rel(r.receivedAt, local).title ?? undefined" @click.stop>{{ rel(r.receivedAt, local).text }}</RouterLink></td>
                <td class="ev-c-git"><span class="trunc" :title="[r.gitSha, r.gitRef].filter(Boolean).join(' ')"><span class="mono">{{ r.gitSha ?? '—' }}</span><template v-if="r.gitRef">{{ ' ' }}<span class="muted mono">{{ shortGitRef(r.gitRef) }}</span></template></span></td>
                <td class="ev-c-ver"><RouterLink v-if="r.agentId && r.agentVersion" class="link mono" :to="verHref(r.agentId, r.agentVersion)" :title="`${r.agentId} version ${r.agentVersion}`" @click.stop>v{{ r.agentVersion }}</RouterLink><span v-else class="muted">—</span><template v-if="r.agentAlias">{{ ' ' }}<span class="ag-alias ag-alias-s mono">{{ r.agentAlias }}</span></template></td>
                <td><StatusPill :status="verdictPill(r.verdict).status" :label="verdictPill(r.verdict).label" /></td>
                <td class="num">{{ evalPct(r.passRate) }}</td>
                <td class="ev-c-base"><RouterLink v-if="r.baselineRunId && r.baselineReceivedAt" class="link small" :to="runHref(r.baselineRunId)" :title="rel(r.baselineReceivedAt, local).title ?? undefined" data-ev-baseline @click.stop>{{ rel(r.baselineReceivedAt, local).text }}</RouterLink><span v-else class="muted small">—</span></td>
              </tr>
            </tbody>
          </Table>
          <ProblemBlock v-if="moreError" :error="moreError" :retry="loadMore" />
          <div class="pager">
            <span class="muted small" data-ev-runs-count>{{ num(runs.length) }} of {{ num(rq.data.value.total) }} · newest first</span>
            <button v-if="next" type="button" class="btn btn-secondary btn-sm" :disabled="loadingMore" :aria-busy="loadingMore || undefined" data-ev-runs-more @click="loadMore">Load more</button>
          </div>
        </template>
      </section>
    </template>
  </template>
  <DeleteSuiteDialog v-if="isAdmin" v-model:open="deleteOpen" :pid="pid" :suite="suite" />
  <GateDialog
    v-if="isAdmin && s" v-model:open="gateOpen" :pid="pid" :suite="suite" :gate="gate" :gate-etag="s.gateEtag" :agent-id="agentId"
    :score-names="scoreKeys" :cannot-resolve="cannotResolve" :last-run="rq.data.value?.runs[0] ? { receivedAt: rq.data.value.runs[0].receivedAt, gitSha: rq.data.value.runs[0].gitSha } : null"
  />
</template>
