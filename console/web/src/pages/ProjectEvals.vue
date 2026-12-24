<script setup lang="ts">
/** Evals: the suites list (owner pick E1, sketch evals.js:106-115; screen contract §20.2; plan §6.4, §11.1): the
 *  project's eval suites, last run first (the server's order), from the same query as the shell's nav check. States:
 *  loading (4-row skeleton), error (problem block + Retry), empty (what a suite is, the CI snippet, Copy command and
 *  the docs link), the member note, and the "deleted" callout after a suite delete (§20.6). A failed refetch over a
 *  loaded list keeps the rows (as Runs). */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import { Info } from '@lucide/vue';
import { Table } from '@/components/ui/table';
import { fetchEvalSuites, keys } from '@/api/queries';
import type { EvalSuiteRow, Me } from '@/api/types';
import { aboutCases, EVAL_COMMAND, EVAL_SNIPPET, EVALS_DOCS, evalPct, gateSummaryParts, gateSummaryText, lastDeleted, verdictPill } from '@/evals';
import { num, rel } from '@/format';
import { useNow } from '@/lib/now';
import CopyButton from '@/components/CopyButton.vue';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import StatusPill from '@/components/StatusPill.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
const q = useQuery({ queryKey: computed(() => keys.evals(pid.value)), queryFn: () => fetchEvalSuites(pid.value) });
const list = computed<EvalSuiteRow[]>(() => q.data.value?.suites ?? []);
const populated = computed(() => list.value.length > 0);
const suiteHref = (s: string): string => `/p/${encodeURIComponent(pid.value)}/evals/${encodeURIComponent(s)}`;
// §20.2 "deleted": the callout for the suite this tab just deleted, on its own project's list only
const deleted = computed(() => (lastDeleted.value && lastDeleted.value.pid === pid.value ? lastDeleted.value : null));
</script>

<template>
  <PageHeader>
    Evals
    <template #sub>
      <span v-if="populated" class="muted">Suites posted by CI with <span class="mono">steward-eval post</span>, last run first</span>
      <span v-else class="muted">Test-case suites run by CI, and the gates that pass or fail them</span>
    </template>
  </PageHeader>
  <MemberNote v-if="!isAdmin">Admins edit gates and delete suites.</MemberNote>
  <div v-if="deleted" class="callout callout-info" role="status" data-ev-deleted>
    <Info class="ic" :size="16" aria-hidden="true" />
    <div><strong>Suite {{ deleted.suite }} deleted</strong><p>Its {{ num(deleted.runs) }} runs are gone from every list; about {{ aboutCases(deleted.approxCases) }} case rows are removed in the background.</p></div>
  </div>

  <SkeletonRows v-if="q.isPending.value" :rows="4" :cols="6" />
  <ProblemBlock v-else-if="!q.data.value" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load eval suites" />
  <EmptyState v-else-if="!populated" class="ev-empty" title="No eval suites yet">
    A suite is a named set of test cases your CI runs against an agent. Each run posts its results here; a gate can then pass or fail the CI job.
    <template #extra><pre class="code ev-snip" tabindex="0" aria-label="CI snippet" data-ev-snippet>{{ EVAL_SNIPPET }}</pre></template>
    <template #actions>
      <CopyButton :text="EVAL_COMMAND" label="Copy command" />
      <a class="link small" :href="EVALS_DOCS" rel="noreferrer" data-docs>docs/console.md, Evals and CI gates</a>
    </template>
  </EmptyState>
  <Table v-else class="tbl-click ev-suites" data-table="eval-suites">
    <caption class="sr-only">Eval suites, last run first</caption>
    <thead><tr><th scope="col">Suite</th><th scope="col">Gate</th><th scope="col">Last verdict</th><th scope="col" class="num">Pass rate</th><th scope="col" class="num">Runs (30 d)</th><th scope="col">Last run</th></tr></thead>
    <tbody>
      <tr v-for="s in list" :key="s.suite" tabindex="0" :data-suite="s.suite" @click="router.push(suiteHref(s.suite))" @keydown.enter.self="router.push(suiteHref(s.suite))">
        <td class="c-name"><RouterLink class="link mono trunc" :to="suiteHref(s.suite)" :title="s.suite" @click.stop>{{ s.suite }}</RouterLink></td>
        <td class="ev-c-gate">
          <span class="trunc" :title="gateSummaryText(s.gate)" data-gate-summary>
            <template v-if="gateSummaryParts(s.gate)">
              <template v-for="(rule, i) in gateSummaryParts(s.gate)" :key="i"><template v-if="i"> · </template><template v-for="(p, j) in rule" :key="j"><span v-if="p.mono" class="mono">{{ p.text }}</span><template v-else>{{ p.text }}</template></template></template>
            </template>
            <span v-else class="muted">No gate — recorded only</span>
          </span>
        </td>
        <td><StatusPill v-if="s.last" :status="verdictPill(s.last.verdict).status" :label="verdictPill(s.last.verdict).label" /><span v-else class="muted">—</span></td>
        <td class="num">{{ s.last ? evalPct(s.last.passRate) : '—' }}</td>
        <td class="num">{{ num(s.runs30d) }}</td>
        <td class="ev-c-when"><span class="trunc" :title="s.lastRunAt ? rel(s.lastRunAt, local).title ?? undefined : undefined">{{ s.lastRunAt ? rel(s.lastRunAt, local).text : '—' }}</span></td>
      </tr>
    </tbody>
  </Table>
</template>
