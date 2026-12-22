<script setup lang="ts">
/** The project's budget banner on every project page (sketch budgets.js:144-150; contract §18.8, plan §8b): hard
 *  (danger, `role=alert`, never dismissible; admins get "Change limits") wins over soft (warning, `role=status`, "Open
 *  Budgets" off the Budgets page, "Dismiss for this month" stored per browser for the current UTC period). */
import { computed, ref, watch } from 'vue';
import { RouterLink } from 'vue-router';
import { CircleX, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import type { BudgetResponse } from '@/api/types';
import { bannerKind, periodKey, readDismissed, writeDismissed } from '@/budget';
import { usd } from '@/format';

const props = defineProps<{ pid: string; data: BudgetResponse | null; isAdmin: boolean; onBudgets: boolean }>();
const dismissed = ref<string | null>(readDismissed(props.pid));
watch(() => props.pid, (p) => { dismissed.value = readDismissed(p); });
const kind = computed(() => bannerKind(props.data, dismissed.value));
const href = computed(() => `/p/${encodeURIComponent(props.pid)}/budgets`);
function dismiss(): void {
  if (!props.data) return;
  const p = periodKey(props.data.budget.periodStart);
  writeDismissed(props.pid, p);
  dismissed.value = p;
}
</script>

<template>
  <div v-if="kind === 'hard'" class="callout callout-danger bu-banner" role="alert" data-budget-banner="hard">
    <CircleX class="ic" :size="16" aria-hidden="true" />
    <div><strong>Model calls are stopped: spend passed the hard limit.</strong><p>Apps using the budget guard refuse new model calls until the limit is raised or the month ends (UTC).</p><p v-if="isAdmin"><RouterLink class="link" :to="href">Change limits</RouterLink></p></div>
  </div>
  <div v-else-if="kind === 'soft' && data" class="callout callout-warning bu-banner" role="status" data-budget-banner="soft">
    <TriangleAlert class="ic" :size="16" aria-hidden="true" />
    <div class="bu-banner-t"><strong>Spend this month passed the soft limit ({{ usd(data.budget.spentUsd) }} of {{ usd(data.budget.softUsd) }}).</strong><p v-if="!onBudgets"><RouterLink class="link" :to="href">Open Budgets</RouterLink></p></div>
    <Button variant="ghost" size="sm" data-dismiss @click="dismiss">Dismiss for this month</Button>
  </div>
</template>
