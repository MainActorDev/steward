<script setup lang="ts">
/** The webhook's events (owner pick A1's Budgets addition, sketch approvals.js:245-257; plan §11.1 row 12, Done-when
 *  11): "Budget alerts" and "Approval requests" under the webhook. A saved webhook shows its own selection (an existing
 *  one has budget only: "Approval requests" off until ticked); with no webhook both are disabled with "Add a webhook
 *  first."; members see them read-only. Unticking both disables Save with the sketch's line (the server refuses an
 *  empty set, W1). "Save events" sends `{ events }` only — never a URL — so the signing secret is never rotated and no
 *  secret is ever shown here. */
import { computed, ref, watch } from 'vue';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { Check, CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem } from '@/api/client';
import { problemText } from '@/api/problems';
import { keys, putWebhookEvents } from '@/api/queries';
import type { Webhook, WebhookEvent } from '@/api/types';
import FormAlert from './FormAlert.vue';

const props = defineProps<{ pid: string; isAdmin: boolean; webhook: Webhook | null }>();
const qc = useQueryClient();
const budget = ref(true);
const approval = ref(false);
const saved = ref(false);
const failure = ref<{ message: string; fix: string | null; code: string } | null>(null);
// the saved selection; a refetch with the same selection keeps what is being ticked
watch(() => (props.webhook ? props.webhook.events.join(',') : null), (ev) => {
  const set = new Set(ev ? ev.split(',') : ['budget']);
  budget.value = set.has('budget');
  approval.value = set.has('approval');
}, { immediate: true });
watch([budget, approval], () => { saved.value = false; failure.value = null; });

const chosen = computed<WebhookEvent[]>(() => [...(budget.value ? ['budget' as const] : []), ...(approval.value ? ['approval' as const] : [])]);
const none = computed(() => props.webhook !== null && chosen.value.length === 0);
const save = useMutation({
  mutationFn: (events: WebhookEvent[]) => putWebhookEvents(props.pid, events),
  onSuccess: async () => { saved.value = true; await qc.invalidateQueries({ queryKey: keys.webhook(props.pid) }); },
  onError: (err) => {
    const p = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' });
    failure.value = { message: problemText(p).title, fix: problemText(p).fix, code: p.status ? `${p.status} ${p.code}` : p.code };
  },
});
const saving = computed(() => save.isPending.value);
const disabled = computed(() => props.webhook === null || !props.isAdmin || saving.value);
const submit = (): void => { if (none.value || saving.value) return; save.mutate(chosen.value); };
</script>

<template>
  <fieldset class="ap-ev" :aria-describedby="webhook ? undefined : 'ap-ev-off'" data-webhook-events>
    <legend class="h-sub">Events</legend>
    <label class="ap-ev-row" for="ap-ev-b"><input id="ap-ev-b" v-model="budget" type="checkbox" :disabled="disabled" data-event="budget"><span><span>Budget alerts</span><span class="block muted small">Soft and hard limit crossings (budget.alert)</span></span></label>
    <label class="ap-ev-row" for="ap-ev-a"><input id="ap-ev-a" v-model="approval" type="checkbox" :disabled="disabled" data-event="approval"><span><span>Approval requests</span><span class="block muted small">A tool call starts waiting (approval.requested). Tool, run and expiry only, never arguments</span></span></label>
    <p v-if="!webhook" id="ap-ev-off" class="muted small">Add a webhook first.</p>
    <p v-else-if="none" class="field-msg" role="status" data-events-none><CircleX class="ic" :size="12" aria-hidden="true" />Pick at least one event, or remove the webhook.</p>
    <FormAlert v-if="failure" :message="failure.message" :fix="failure.fix" :code="failure.code" />
    <div v-if="isAdmin && webhook" class="row-gap">
      <Button size="sm" type="button" :disabled="none || saving" :aria-busy="saving || undefined" data-save-events @click="submit">{{ saving ? 'Saving…' : 'Save events' }}</Button>
      <span v-if="saved" class="t-success small" role="status" data-events-saved><Check class="ic" :size="12" aria-hidden="true" /> Saved</span>
    </div>
    <p class="muted small ap-ev-help">Receivers must ignore event types they do not know. Send test always sends.</p>
  </fieldset>
</template>
