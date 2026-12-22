<script setup lang="ts">
/** The project's webhook and its delivery log (sketch budgets.js:105-122, 167-179; contract §18.5–18.7). States: none
 *  (admin "Add webhook", member "No webhook."), set (host only, Enabled, last delivery, signing), disabled by the
 *  receiver's 410, and "secret key not set" (Add disabled, the admin hint names STEWARD_CONSOLE_SECRET_KEY; no log).
 *  Admin actions: Change URL · Rotate secret · Send test webhook (owner extra) · Remove. Members get no controls, and
 *  only admins ever receive a secret (PUT / rotate answers), held in `secret` until the one-time dialog closes. */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { CircleX, Plus, TriangleAlert } from '@lucide/vue';
import { toast } from 'vue-sonner';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiProblem } from '@/api/client';
import { problemText } from '@/api/problems';
import { deleteWebhook, fetchWebhook, keys, putWebhook, rotateWebhookSecret, testWebhook } from '@/api/queries';
import { DELIVERY_PILL, KEY_UNKNOWN, refusedReason, testProblemText } from '@/budget';
import { rel } from '@/format';
import AppDialog from './AppDialog.vue';
import ConfirmDialog from './ConfirmDialog.vue';
import DeliveryLog from './DeliveryLog.vue';
import FormAlert from './FormAlert.vue';
import ProblemBlock from './ProblemBlock.vue';
import SecretOnceDialog from './SecretOnceDialog.vue';
import SkeletonBlock from './SkeletonBlock.vue';
import StatusPill from './StatusPill.vue';
import WebhookEvents from './WebhookEvents.vue';

const props = defineProps<{ pid: string; isAdmin: boolean }>();
const qc = useQueryClient();
const q = useQuery({ queryKey: computed(() => keys.webhook(props.pid)), queryFn: () => fetchWebhook(props.pid) });
const w = computed(() => q.data.value?.webhook ?? null);
const keyMissing = computed(() => q.data.value?.secretKey === 'missing');
const refresh = async (): Promise<void> => {
  await Promise.all([qc.invalidateQueries({ queryKey: keys.webhook(props.pid) }), qc.invalidateQueries({ queryKey: keys.deliveries(props.pid) })]);
};
const asProblem = (err: unknown): ApiProblem => (err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' }));
const formError = (p: ApiProblem): { message: string; fix: string | null; code: string } => ({ message: problemText(p).title, fix: problemText(p).fix, code: p.status ? `${p.status} ${p.code}` : p.code });

// the one-time secret: only here and in the dialog's DOM, cleared the moment the dialog closes
const secret = ref<string | null>(null);
const secretTitle = ref('Webhook saved');
const secretOpen = ref(false);
watch(secretOpen, (o) => { if (!o) secret.value = null; });
const showSecret = (title: string, value: string): void => { secretTitle.value = title; secret.value = value; secretOpen.value = true; };

// Add / Change URL
const urlOpen = ref(false);
const url = ref('');
const urlReason = ref<string | null>(null);
const urlError = ref<{ message: string; fix: string | null; code: string } | null>(null);
const openUrl = (): void => { url.value = ''; urlReason.value = null; urlError.value = null; urlOpen.value = true; };
// The secret never enters the mutation's result: TanStack keeps a successful mutation's `data` on the observer and in
// the MutationCache (gcTime) after the dialog closes. `mutationFn` hands it straight to `showSecret` and returns the
// answer without it.
const save = useMutation({
  mutationFn: async (u: string) => { const { secret: s, ...rest } = await putWebhook(props.pid, u); showSecret('Webhook saved', s); return rest; },
  onSuccess: async () => { url.value = ''; urlOpen.value = false; await refresh(); },
  onError: (err) => {
    const p = asProblem(err);
    const reason = refusedReason(p);
    if (reason) urlReason.value = reason;
    else urlError.value = formError(p);
  },
});
const submitUrl = (): void => { urlReason.value = null; urlError.value = null; save.mutate(url.value.trim()); };

// Rotate
const rotateOpen = ref(false);
const rotateError = ref<{ message: string; fix: string | null; code: string } | null>(null);
const rotate = useMutation({
  mutationFn: async () => { const { secret: s, ...rest } = await rotateWebhookSecret(props.pid); showSecret('New signing secret', s); return rest; },
  onSuccess: async () => { rotateOpen.value = false; await refresh(); },
  onError: (err) => {
    const p = asProblem(err);
    rotateError.value = p.code === 'WEBHOOK_KEY_UNKNOWN' ? { ...KEY_UNKNOWN, code: `${p.status} ${p.code}` } : formError(p);
  },
});
const openRotate = (): void => { rotateError.value = null; rotateOpen.value = true; };

// Remove
const removeOpen = ref(false);
const removeError = ref<{ message: string; fix: string | null; code: string } | null>(null);
const remove = useMutation({
  mutationFn: () => deleteWebhook(props.pid),
  onSuccess: async () => { removeOpen.value = false; await refresh(); },
  onError: (err) => { removeError.value = formError(asProblem(err)); },
});
const openRemove = (): void => { removeError.value = null; removeOpen.value = true; };

// Send test webhook (owner extra; R16): 202 queued, 429 one per 10 s, 409 disabled / key missing
const test = useMutation({
  mutationFn: () => testWebhook(props.pid),
  onSuccess: async () => { toast('Test webhook queued (budget.test); see Deliveries'); await qc.invalidateQueries({ queryKey: keys.deliveries(props.pid) }); },
  onError: (err) => { toast(testProblemText(asProblem(err))); },
});
</script>

<template>
  <section class="bu-sub" aria-labelledby="bu-wh" data-webhook :data-state="q.isPending.value ? 'loading' : keyMissing ? 'key-missing' : !w ? 'none' : w.enabled ? 'set' : 'disabled'">
    <h2 id="bu-wh" class="h-sub">Webhook</h2>
    <SkeletonBlock v-if="q.isPending.value" :lines="2" />
    <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
    <template v-else-if="keyMissing">
      <Alert variant="warning" role="status" data-key-missing>
        <TriangleAlert class="ic" :size="16" aria-hidden="true" />
        <div><strong>Webhooks are off on this Console.</strong><p v-if="isAdmin">Set STEWARD_CONSOLE_SECRET_KEY in console.env and restart to add a webhook. Budgets and the hard stop work without it.</p><p v-else>An admin has to set the Console's secret key first. Budgets and the hard stop work without it.</p></div>
      </Alert>
      <Button v-if="isAdmin" variant="secondary" size="sm" disabled data-add-webhook><Plus class="ic" :size="14" aria-hidden="true" />Add webhook</Button>
    </template>
    <template v-else-if="!w">
      <p class="muted small bu-none" data-no-webhook>{{ isAdmin ? 'No webhook. Add one to get a signed POST when a limit is crossed.' : 'No webhook.' }}</p>
      <Button v-if="isAdmin" variant="secondary" size="sm" data-add-webhook @click="openUrl"><Plus class="ic" :size="14" aria-hidden="true" />Add webhook</Button>
    </template>
    <template v-else>
      <Alert v-if="!w.enabled" variant="danger" role="status" data-disabled>
        <CircleX class="ic" :size="16" aria-hidden="true" />
        <div><strong>Webhook disabled</strong><p>The receiver answered 410 Gone <span :title="rel(w.updatedAt).title ?? undefined">{{ rel(w.updatedAt).text }}</span>, so deliveries stopped.<template v-if="isAdmin"> Use Change URL (the same URL is fine) to turn deliveries back on.</template></p></div>
      </Alert>
      <div class="bu-wh">
        <dl class="kvs">
          <div class="kv"><dt>Receiver</dt><dd><span class="mono" data-receiver>https://{{ w.host }}/…</span> <StatusPill :status="w.enabled ? 'ok' : 'failed'" :label="w.enabled ? 'Enabled' : 'Disabled'" /></dd></div>
          <div class="kv"><dt>Last delivery</dt><dd data-last-delivery><template v-if="w.lastDelivery"><StatusPill :status="DELIVERY_PILL[w.lastDelivery.status].status" :label="DELIVERY_PILL[w.lastDelivery.status].label" /> <span :title="rel(w.lastDelivery.createdAt).title ?? undefined">{{ rel(w.lastDelivery.createdAt).text }}</span></template><span v-else class="muted">—</span></dd></div>
          <div class="kv"><dt>Signing</dt><dd>Standard Webhooks (<span class="mono">webhook-signature</span>)</dd></div>
        </dl>
        <div v-if="isAdmin" class="row-gap bu-wh-act" data-webhook-actions>
          <Button variant="secondary" size="sm" data-change-url @click="openUrl">Change URL</Button>
          <Button variant="secondary" size="sm" data-rotate @click="openRotate">Rotate secret</Button>
          <Button variant="secondary" size="sm" :disabled="test.isPending.value" :aria-busy="test.isPending.value || undefined" data-send-test @click="test.mutate()">Send test webhook</Button>
          <Button variant="ghost" size="sm" class="t-danger-btn" data-remove @click="openRemove">Remove</Button>
        </div>
      </div>
    </template>
    <WebhookEvents v-if="q.isSuccess.value" :pid="pid" :is-admin="isAdmin" :webhook="w" />
  </section>

  <DeliveryLog v-if="q.isSuccess.value && !keyMissing && w" :pid="pid" />

  <AppDialog v-if="isAdmin" v-model:open="urlOpen" :title="w ? 'Change webhook URL' : 'Add webhook'">
    <form id="bu-url-form" novalidate data-url-form @submit.prevent="submitUrl">
      <FormAlert v-if="urlError" :message="urlError.message" :fix="urlError.fix" :code="urlError.code" />
      <div class="field">
        <label for="bu-url">Receiver URL</label>
        <Input id="bu-url" v-model="url" type="url" autocomplete="off" :disabled="save.isPending.value" :aria-invalid="urlReason ? 'true' : undefined" :aria-describedby="urlReason ? 'bu-url-m' : 'bu-url-h'" />
        <p v-if="urlReason" id="bu-url-m" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />Use an https URL on a public address. Private, loopback and link-local addresses are refused (WEBHOOK_URL_REFUSED). Reason: <span class="mono" data-reason>{{ urlReason }}</span></p>
        <p v-else id="bu-url-h" class="field-hint">https only. The Console shows the host only after saving; a new signing secret is shown once.</p>
      </div>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="urlOpen = false">Cancel</Button>
      <Button type="submit" form="bu-url-form" :disabled="save.isPending.value" :aria-busy="save.isPending.value || undefined" data-save-url>{{ save.isPending.value ? 'Saving…' : 'Save' }}</Button>
    </template>
  </AppDialog>

  <ConfirmDialog v-if="isAdmin" v-model:open="rotateOpen" title="Rotate signing secret?" confirm-label="Rotate secret" :busy="rotate.isPending.value" :error="rotateError" @confirm="rotate.mutate()">
    <p>A new secret replaces the current one at once. Receivers using the old secret will fail until updated.</p>
  </ConfirmDialog>
  <ConfirmDialog v-if="isAdmin" v-model:open="removeOpen" title="Remove webhook?" confirm-label="Remove" :busy="remove.isPending.value" :error="removeError" @confirm="remove.mutate()">
    <p>No alerts are sent until a webhook is added again. The delivery log is kept for 30 days.</p>
  </ConfirmDialog>
  <SecretOnceDialog v-if="isAdmin" v-model:open="secretOpen" :title="secretTitle" :secret="secret" />
</template>
