<script setup lang="ts">
/** Edit limits (steward serve S5; screen contract §22.4; sketch serve.js editDialog, sheets dlg-sv-edit*): a serve
 *  key's monthly soft/hard spend limits and its rate (runs per minute, runs at once), admin only. Saves with
 *  `PATCH /api/projects/:id/keys/:keyId` (all four fields; empty = no limit) → closes, toast, the keys refresh. The
 *  server is the one check: a `400 VALIDATION` answer names each bad field with a rule (`fields`), shown under that
 *  field; `409 KEY_REVOKED` (revoked while the dialog was open) disables the fields and leaves Close, which refreshes the
 *  keys; anything else is the released form alert. While saving, the fields are read-only and nothing closes the dialog
 *  (Escape, the backdrop, the ×, Cancel: review S5 M2), so the answer always lands here. */
import { computed, nextTick, ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { CircleX, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { KeyRow, ServeBusyCode, ServeRateCode } from '@/api/types';
import { LIMIT_FIELDS, limitsBody, limitText, ruleMessage, type LimitField } from '@/serveKeys';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';

const open = defineModel<boolean>('open', { required: true });
// `fallbackFocus`: where focus goes after the 409 Close when the row's Edit limits is no longer usable (review S5 L1)
const props = withDefaults(defineProps<{ projectId: string; keyrow: KeyRow; fallbackFocus?: HTMLElement | null }>(), { fallbackFocus: null });
const qc = useQueryClient();

// the codes steward serve answers (typed by the SDK: a renamed code fails vue-tsc; review S5 L2)
const RATE: ServeRateCode = 'RATE_LIMITED';
const BUSY: ServeBusyCode = 'SERVE_BUSY';
const GROUPS = [
  { legend: 'Monthly spend (UTC)', fields: [
    { id: 'sv-soft', k: 'budgetSoftUsd', label: 'Soft limit', unit: 'USD', hint: 'One alert when this key\u2019s spend passes it.' },
    { id: 'sv-hard', k: 'budgetHardUsd', label: 'Hard limit', unit: 'USD', hint: 'New runs with this key are refused above it until the month ends.' },
  ] },
  { legend: 'Rate', fields: [
    { id: 'sv-rpm', k: 'runsPerMinute', label: 'Runs per minute', unit: 'runs / min', hint: `More new runs get 429 ${RATE}.` },
    { id: 'sv-conc', k: 'concurrentRuns', label: 'Runs at once', unit: 'runs', hint: `More concurrent runs get 429 ${BUSY}.` },
  ] },
] as const satisfies readonly { legend: string; fields: readonly { id: string; k: LimitField; label: string; unit: string; hint: string }[] }[];

const vals = ref<Record<LimitField, string>>({ budgetSoftUsd: '', budgetHardUsd: '', runsPerMinute: '', concurrentRuns: '' });
const errs = ref<Partial<Record<LimitField, string>>>({});
const invalid = ref(false);
const revoked = ref(false);
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
const locked = computed(() => busy.value || revoked.value);

watch(open, (o) => {
  if (!o) return;
  const k = props.keyrow;
  vals.value = Object.fromEntries(LIMIT_FIELDS.map((f) => [f, limitText(k[f])])) as Record<LimitField, string>;
  errs.value = {}; invalid.value = false; revoked.value = false; failed.value = null;
}, { immediate: true });

async function submit(): Promise<void> {
  if (locked.value) return;
  errs.value = {}; invalid.value = false; failed.value = null;
  busy.value = true;
  try {
    await api(`/api/projects/${encodeURIComponent(props.projectId)}/keys/${encodeURIComponent(props.keyrow.id)}`, { method: 'PATCH', body: limitsBody(vals.value) });
    void qc.invalidateQueries({ queryKey: keys.keys(props.projectId) });
    open.value = false;
    toast('Limits saved. steward serve picks them up within 60 s.');
  } catch (x) {
    if (x instanceof ApiProblem && x.status === 400 && x.code === 'VALIDATION') {
      const fields = (x.body['fields'] ?? {}) as Record<string, string>;
      errs.value = Object.fromEntries(LIMIT_FIELDS.filter((f) => typeof fields[f] === 'string').map((f) => [f, ruleMessage(f, fields[f]!)]));
      invalid.value = true;
    } else if (x instanceof ApiProblem && x.status === 409 && x.code === 'KEY_REVOKED') revoked.value = true;
    else failed.value = x instanceof ApiProblem ? x : new ApiProblem({ status: 0, code: 'NETWORK', detail: String(x) });
  } finally { busy.value = false; }
}

// closing after the race returns focus to the fallback (the Keys heading: the row's Edit limits is about to turn disabled
// and a disabled opener drops focus to <body>), refreshes the table, then moves focus back to the row's Edit limits if it
// is still usable (review S5 L1)
watch(open, async (o) => {
  if (o || !revoked.value) return;
  await qc.invalidateQueries({ queryKey: keys.keys(props.projectId) });
  await nextTick();
  const btn = document.querySelector<HTMLButtonElement>(`tr[data-key="${props.keyrow.id}"] [data-action="edit-limits"]`);
  if (btn && !btn.disabled) btn.focus(); // else focus stays on the fallback, where AppDialog's returnFocus put it
});
</script>

<template>
  <AppDialog v-model:open="open" :title="`Edit limits: ${keyrow.label}`" wide :locked="busy" :return-focus="revoked ? fallbackFocus : null">
    <div v-if="invalid" class="callout callout-danger" role="alert" data-code="400 VALIDATION"><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong>Check the highlighted fields.</strong><p>Nothing was saved. <span class="mono small">400 VALIDATION</span></p></div></div>
    <div v-else-if="revoked" class="callout callout-warning" role="alert" data-code="409 KEY_REVOKED"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>This key was revoked while the dialog was open.</strong><p>Nothing was saved: a revoked key's limits can't be changed. Its spend stays counted for this month. <span class="mono small">409 KEY_REVOKED</span></p></div></div>
    <FormAlert v-else-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <p class="muted" data-sv-intro>Applies to runs started with <strong>{{ keyrow.label }}</strong> <span class="mono small">{{ keyrow.id }}</span>. The project's own budget still applies. Leave a field empty for no limit.</p>
    <form id="sv-f" class="sv-form" novalidate @submit.prevent="submit">
      <fieldset v-for="g in GROUPS" :key="g.legend" class="sv-fs" :disabled="locked">
        <legend class="h-sub">{{ g.legend }}</legend>
        <div class="sv-grid">
          <div v-for="f in g.fields" :key="f.id" class="field" :class="{ 'field-err': !!errs[f.k] }" :data-limit-field="f.k">
            <label :for="f.id">{{ f.label }}</label>
            <div class="input-suffix"><Input :id="f.id" v-model="vals[f.k]" class="num" inputmode="decimal" autocomplete="off" :aria-invalid="errs[f.k] ? 'true' : undefined" :aria-describedby="errs[f.k] ? `${f.id}-m` : `${f.id}-h`" /><span>{{ f.unit }}</span></div>
            <p v-if="errs[f.k]" :id="`${f.id}-m`" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs[f.k] }}</p>
            <p v-else :id="`${f.id}-h`" class="field-hint">{{ f.hint }}</p>
          </div>
        </div>
      </fieldset>
    </form>
    <p class="muted small" data-sv-note>steward serve picks up a change within 60 s. Every change is in the audit log.</p>
    <template #actions>
      <Button v-if="revoked" type="button" @click="open = false">Close</Button>
      <template v-else>
        <Button variant="ghost" type="button" :disabled="busy" @click="open = false">Cancel</Button>
        <Button type="submit" form="sv-f" :disabled="busy" :aria-busy="busy || undefined" data-save>{{ busy ? 'Saving…' : 'Save limits' }}</Button>
      </template>
    </template>
  </AppDialog>
</template>
