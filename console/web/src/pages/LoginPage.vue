<script setup lang="ts">
/** Sign in (sketch blocks.js:23-29, :42; contract §3): 401 "Wrong email or password.", 429 with the minutes from
 *  `Retry-After` and the form locked, "You were signed out" after an expired session, "Forgot your password?" with the
 *  CLI line, the logins-off card. */
import { computed, onMounted, ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Info } from '@lucide/vue';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { ApiProblem, api, safeNext } from '@/api/client';
import { fetchMe, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import AuthCard from '@/components/AuthCard.vue';
import FormAlert from '@/components/FormAlert.vue';
import FormField from '@/components/FormField.vue';
import LoginsOffCard from '@/components/LoginsOffCard.vue';

const route = useRoute();
const router = useRouter();
const qc = useQueryClient();
const checked = ref(false);
const loginsOff = ref(false);
const email = ref(typeof route.query['email'] === 'string' ? route.query['email'] : '');
const password = ref('');
const busy = ref(false);
const failed = ref<ApiProblem | null>(null);
const expired = computed(() => route.query['expired'] === '1' && !failed.value);
const limited = computed(() => failed.value?.status === 429);
const minutes = computed(() => Math.max(1, Math.ceil((failed.value?.retryAfter ?? 900) / 60)));

onMounted(async () => {
  try {
    const me = await fetchMe();
    loginsOff.value = !me.logins;
  } catch { /* 401: signed out, the form shows */ }
  checked.value = true;
});

async function submit(): Promise<void> {
  if (busy.value || limited.value) return;
  busy.value = true;
  failed.value = null;
  try {
    await api('/api/auth/login', { method: 'POST', body: { email: email.value.trim(), password: password.value }, sessionExpected: false });
    qc.clear();
    await qc.fetchQuery({ queryKey: keys.me, queryFn: fetchMe });
    toast('Signed in');
    await router.replace(safeNext(route.query['next']));
  } catch (err) {
    failed.value = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: "The Console did not answer." });
  } finally { busy.value = false; }
}
</script>

<template>
  <LoginsOffCard v-if="checked && loginsOff" />
  <AuthCard v-else-if="checked" title="Sign in" form @submit="submit">
    <Alert v-if="expired" variant="info" role="status" data-expired><Info class="ic" :size="16" aria-hidden="true" /><div><strong>You were signed out.</strong><p>Your session expired. Sign in to go back to the page you were on.</p></div></Alert>
    <FormAlert v-if="failed?.status === 401" message="Wrong email or password." code="401 UNAUTHENTICATED" />
    <FormAlert v-else-if="limited" message="Too many failed sign-ins." :fix="`Try again in ${minutes} min.`" code="429 RATE_LIMITED" />
    <FormAlert v-else-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <FormField id="email" v-model="email" label="Email" type="email" autocomplete="username" :disabled="busy || limited" />
    <FormField id="password" v-model="password" label="Password" type="password" autocomplete="current-password" :disabled="busy || limited" :error="failed?.status === 401 ? 'Check the password and try again.' : null" />
    <Button class="btn-block" type="submit" :disabled="busy || limited" :aria-busy="busy || undefined">{{ busy ? 'Working' : 'Sign in' }}</Button>
    <details class="help"><summary>Forgot your password?</summary><p class="muted">The Console sends no email. An admin creates a one-hour reset link on the server: <span class="mono">steward-console admin reset &lt;email&gt;</span>.</p></details>
  </AuthCard>
  <div v-else class="auth-wrap" aria-busy="true" />
</template>
