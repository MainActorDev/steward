<script setup lang="ts">
/** Budgets (owner pick B1, sketch budgets.js:123-129; contract §18.1–18.4): a project page under Control. Order: meter ·
 *  Alerts this period · Limits (· Webhook · Deliveries: next chunk). Loading and error replace the blocks under the
 *  header. Members read everything; the limits form is not rendered for them (read-only values instead). */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRoute } from 'vue-router';
import { Check, CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { problemText } from '@/api/problems';
import { fetchBudget, keys, patchBudget } from '@/api/queries';
import type { BudgetAlert, BudgetLimits, DeliveryStatus, Me } from '@/api/types';
import { budgetInvalidField, checkLimits } from '@/budget';
import { rel, usd } from '@/format';
import BudgetBar from '@/components/BudgetBar.vue';
import BudgetSplitCard from '@/components/BudgetSplitCard.vue';
import { budgetSplit } from '@/otlp';
import FormAlert from '@/components/FormAlert.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import StatusPill from '@/components/StatusPill.vue';
import WebhookSettings from '@/components/WebhookSettings.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const qc = useQueryClient();
const pid = computed(() => String(route.params['projectId']));
const isAdmin = computed(() => props.me.actor.role === 'admin');
const q = useQuery({ queryKey: computed(() => keys.budget(pid.value)), queryFn: () => fetchBudget(pid.value) });
const data = computed(() => q.data.value ?? null);
// 9.4 (contract §21.10): the two-meter card when OpenTelemetry spend is in the month
const split = computed(() => (data.value ? budgetSplit(data.value.budget) : null));

// Alerts this period, newest first (the server answers oldest first)
const alerts = computed<BudgetAlert[]>(() => [...(data.value?.alerts ?? [])].sort((a, b) => Date.parse(b.crossedAt) - Date.parse(a.crossedAt)));
const DELIVERY: Record<DeliveryStatus, { status: string; label: string }> = {
  delivered: { status: 'ok', label: 'Delivered' }, failed: { status: 'failed', label: 'Failed' }, pending: { status: 'warn', label: 'Retrying' },
  sending: { status: 'warn', label: 'Sending' }, refused: { status: 'failed', label: 'Refused (410)' },
};

// Limits (admin): text fields, empty = no limit
const soft = ref('');
const hard = ref('');
const errs = ref<{ soft?: string; hard?: string }>({});
const saved = ref(false);
const failure = ref<ApiProblem | null>(null);
const fieldText = (v: number | null): string => (v === null ? '' : String(v));
watch([pid, () => data.value?.budget.softUsd, () => data.value?.budget.hardUsd], ([, s, h], old) => {
  // a refetch with the same limits keeps what is being typed; a new project or new limits reset the fields
  if (old && old[0] === pid.value && s === old[1] && h === old[2]) return;
  soft.value = fieldText(s ?? null);
  hard.value = fieldText(h ?? null);
}, { immediate: true });
watch([soft, hard], () => { saved.value = false; });
watch(pid, () => { errs.value = {}; saved.value = false; failure.value = null; });

const save = useMutation({
  mutationFn: (l: BudgetLimits) => patchBudget(pid.value, l),
  onSuccess: async () => {
    await qc.invalidateQueries({ queryKey: keys.budget(pid.value) });
    saved.value = true;
  },
  onError: (err) => {
    const field = err instanceof ApiProblem ? budgetInvalidField(err) : null;
    if (field) errs.value = field;
    else failure.value = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' });
  },
});
const submit = (): void => {
  failure.value = null;
  const r = checkLimits(soft.value, hard.value);
  if ('errors' in r) { errs.value = r.errors; return; }
  errs.value = {};
  save.mutate(r);
};
const busy = computed(() => save.isPending.value);
</script>

<template>
  <PageHeader>
    Budgets
    <template #sub><span class="muted">Month-to-date spend from priced model calls · UTC month</span></template>
  </PageHeader>
  <MemberNote v-if="!isAdmin" />
  <div class="bu-page" data-budgets>
    <div v-if="q.isPending.value" class="bu-meter"><SkeletonBlock :lines="3" /></div>
    <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
    <template v-else-if="data">
      <BudgetSplitCard v-if="split" :split="split" />
      <BudgetBar v-else :data="data" />

      <section class="bu-sub" aria-labelledby="bu-al" data-alerts>
        <h2 id="bu-al" class="h-sub">Alerts this period</h2>
        <Table v-if="alerts.length" data-table="budget-alerts">
          <thead><tr><th scope="col">Threshold</th><th scope="col" class="num">Limit</th><th scope="col" class="num">Spend at crossing</th><th scope="col">Crossed</th><th scope="col">Webhook</th></tr></thead>
          <tbody>
            <tr v-for="a in alerts" :key="a.threshold" :data-alert="a.threshold">
              <td><StatusPill :status="a.threshold === 'hard' ? 'failed' : 'warn'" :label="a.threshold === 'hard' ? 'Hard' : 'Soft'" /></td>
              <td class="num mono">{{ usd(a.limitUsd) }}</td>
              <td class="num mono"><span :title="`${a.spentUsd} USD`">{{ usd(a.spentUsd) }}</span></td>
              <td :title="rel(a.crossedAt).title ?? undefined">{{ rel(a.crossedAt).text }}</td>
              <td>
                <StatusPill v-if="a.delivery" :status="DELIVERY[a.delivery.status].status" :label="DELIVERY[a.delivery.status].label" />
                <span v-else class="muted">no webhook</span>
              </td>
            </tr>
          </tbody>
        </Table>
        <p v-else class="muted small bu-none" data-no-alerts>No limit crossed this month. One alert per threshold per month.</p>
      </section>

      <section class="bu-sub" aria-labelledby="bu-lf" data-limits>
        <h2 id="bu-lf" class="h-sub">Limits</h2>
        <form v-if="isAdmin" class="bu-form" novalidate data-limits-form @submit.prevent="submit">
          <FormAlert v-if="failure" :message="problemText(failure).title" :fix="problemText(failure).fix" :code="failure.status ? `${failure.status} ${failure.code}` : failure.code" />
          <div class="bu-form-grid">
            <div class="field">
              <label for="bu-soft">Soft limit</label>
              <div class="input-suffix"><Input id="bu-soft" v-model="soft" inputmode="decimal" autocomplete="off" :disabled="busy" :aria-invalid="errs.soft ? 'true' : undefined" :aria-describedby="errs.soft ? 'bu-soft-m' : 'bu-soft-h'" /><span>USD</span></div>
              <p v-if="errs.soft" id="bu-soft-m" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs.soft }}</p>
              <p v-else id="bu-soft-h" class="field-hint">Sends one alert when month-to-date spend passes it.</p>
            </div>
            <div class="field">
              <label for="bu-hard">Hard limit</label>
              <div class="input-suffix"><Input id="bu-hard" v-model="hard" inputmode="decimal" autocomplete="off" :disabled="busy" :aria-invalid="errs.hard ? 'true' : undefined" :aria-describedby="errs.hard ? 'bu-hard-m' : 'bu-hard-h'" /><span>USD</span></div>
              <p v-if="errs.hard" id="bu-hard-m" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs.hard }}</p>
              <p v-else id="bu-hard-h" class="field-hint">Apps using the budget guard stop model calls above it.</p>
            </div>
          </div>
          <div class="row-gap">
            <Button type="submit" size="sm" :disabled="busy" :aria-busy="busy || undefined" data-save-limits>Save limits</Button>
            <span v-if="saved" class="t-success small" role="status" data-saved><Check class="ic" :size="12" aria-hidden="true" /> Saved</span>
            <span class="muted small">Leave a field empty for no limit. Limits are greater than $0.</span>
          </div>
        </form>
        <dl v-else class="kvs" data-limits-read>
          <div class="kv"><dt>Soft limit</dt><dd>{{ data.budget.softUsd === null ? 'not set' : usd(data.budget.softUsd) }}</dd></div>
          <div class="kv"><dt>Hard limit</dt><dd>{{ data.budget.hardUsd === null ? 'not set' : usd(data.budget.hardUsd) }}</dd></div>
        </dl>
      </section>

      <WebhookSettings :pid="pid" :is-admin="isAdmin" />
    </template>
  </div>
</template>
