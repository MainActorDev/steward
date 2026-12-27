<script setup lang="ts">
/** Usage (sketch variant-a.js:130-133, blocks.js:236-266; contract §11): cost and tokens from model calls over 7, 30
 *  (default) or 90 whole UTC days (`?range=`), the KPIs against the previous period, the daily chart (empty days
 *  included: the server sends every day), then tables by model and by agent. Unpriced calls are never $0.00: totals
 *  exclude them and say so; a range where nothing is priced shows tokens instead of cost. steward serve S5 (contract
 *  §22.5): "By caller" after them, runs and cost per serve key then "No caller" (`usage?by=serve_key`, same range). */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { Table } from '@/components/ui/table';
import { fetchUsage, fetchUsageByCaller, keys, type UsageRange } from '@/api/queries';
import type { Me } from '@/api/types';
import { num, tok } from '@/format';
import CostCell from '@/components/CostCell.vue';
import CostChart from '@/components/CostChart.vue';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import UsageKpis from '@/components/UsageKpis.vue';

defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const RANGES: UsageRange[] = ['7d', '30d', '90d'];
const pid = computed(() => String(route.params['projectId']));
const range = computed<UsageRange>(() => (RANGES as string[]).includes(String(route.query['range'])) ? (route.query['range'] as UsageRange) : '30d');
const q = useQuery({ queryKey: computed(() => keys.usage(pid.value, range.value)), queryFn: () => fetchUsage(pid.value, range.value) });
const u = computed(() => q.data.value ?? null);
const qc = useQuery({ queryKey: computed(() => keys.usageByCaller(pid.value, range.value)), queryFn: () => fetchUsageByCaller(pid.value, range.value) });
const callerRows = computed(() => qc.data.value?.byServeKey ?? []);
const allUnpriced = computed(() => !!u.value && u.value.totals.calls > 0 && u.value.totals.costUsd === null);
const setRange = (r: UsageRange): void => { void router.push({ query: { ...route.query, range: r === '30d' ? undefined : r } }); };
const t = (n: number) => tok(n);
</script>

<template>
  <PageHeader>
    Usage
    <template #sub><span class="muted">Cost and tokens from model calls · UTC days</span></template>
    <template #actions>
      <span class="seg" role="group" aria-label="Range" data-range><button v-for="r in RANGES" :key="r" type="button" :aria-pressed="range === r" :data-val="r" @click="setRange(r)">{{ r }}</button></span>
    </template>
  </PageHeader>
  <SkeletonBlock v-if="q.isPending.value" :lines="4" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <EmptyState v-else-if="!u || u.totals.calls === 0" title="No model calls in this range">Cost and tokens come from model calls; pick a longer range or check that the app sends events.</EmptyState>
  <template v-else>
    <UsageKpis :usage="u" />
    <CostChart :usage="u" />
    <div class="a-two">
      <section aria-labelledby="usage-by-model">
        <h2 id="usage-by-model" class="h-sec">By model</h2>
        <Table data-table="usage-models">
          <thead><tr>
            <th scope="col">Model</th><th scope="col">Provider</th><th scope="col" class="num">Calls</th><th scope="col" class="num">Input</th>
            <th scope="col" class="num">Cache read</th><th scope="col" class="num">Cache write</th><th scope="col" class="num">Output</th><th scope="col" class="num">Cost</th>
          </tr></thead>
          <tbody>
            <tr v-for="m in u.byModel" :key="`${m.model}|${m.provider}`" :data-model="m.model">
              <td><span class="mono">{{ m.model }}</span></td>
              <td class="muted">{{ m.provider ?? '—' }}</td>
              <td class="num">{{ num(m.calls) }}</td>
              <td class="num"><span :title="t(m.inputTokens).title ?? undefined">{{ t(m.inputTokens).text }}</span></td>
              <td class="num"><span :title="t(m.cacheReadTokens).title ?? undefined">{{ t(m.cacheReadTokens).text }}</span></td>
              <td class="num"><span :title="t(m.cacheWriteTokens).title ?? undefined">{{ t(m.cacheWriteTokens).text }}</span></td>
              <td class="num"><span :title="t(m.outputTokens).title ?? undefined">{{ t(m.outputTokens).text }}</span></td>
              <td class="num"><CostCell :cost="allUnpriced ? null : m.costUsd" :unpriced-calls="0" /></td>
            </tr>
          </tbody>
        </Table>
      </section>
      <section aria-labelledby="usage-by-agent">
        <h2 id="usage-by-agent" class="h-sec">By agent</h2>
        <Table data-table="usage-agents">
          <thead><tr><th scope="col">Agent</th><th scope="col" class="num">Model calls</th><th scope="col" class="num">Tokens</th><th scope="col" class="num">Cost</th></tr></thead>
          <tbody>
            <tr v-for="a in u.byAgent" :key="a.agentId ?? ''" :data-agent="a.agentId ?? ''">
              <td><span class="trunc" :title="a.agentId ?? undefined">{{ a.agentId ?? '—' }}</span></td>
              <td class="num">{{ num(a.calls) }}</td>
              <td class="num"><span :title="t(a.tokens).title ?? undefined">{{ t(a.tokens).text }}</span></td>
              <td class="num"><CostCell :cost="allUnpriced ? null : a.costUsd" :unpriced-calls="a.costUsd !== null && !allUnpriced ? a.unpricedCalls : 0" /></td>
            </tr>
          </tbody>
        </Table>
      </section>
    </div>
    <section v-if="qc.isError.value || callerRows.length" class="sv-usage" aria-labelledby="usage-by-caller">
      <h2 id="usage-by-caller" class="h-sec">By caller</h2>
      <ProblemBlock v-if="qc.isError.value" :error="qc.error.value" :retry="() => qc.refetch()" />
      <Table v-else data-table="usage-callers">
        <thead><tr><th scope="col">Caller</th><th scope="col" class="num">Runs</th><th scope="col" class="num">Cost</th></tr></thead>
        <tbody>
          <tr v-for="c in callerRows" :key="c.serveKey?.id ?? ''" :data-caller="c.serveKey?.id ?? ''">
            <td v-if="c.serveKey"><span class="trunc" :title="c.serveKey.label">{{ c.serveKey.label }}</span><template v-if="c.serveKey.revoked">{{ ' ' }}<span class="muted small">revoked</span></template></td>
            <td v-else class="muted">No caller</td>
            <td class="num">{{ num(c.runs) }}</td>
            <td class="num"><CostCell :cost="allUnpriced ? null : c.costUsd" :unpriced-calls="c.costUsd !== null && !allUnpriced ? c.unpricedCalls : 0" /></td>
          </tr>
        </tbody>
      </Table>
    </section>
  </template>
</template>
