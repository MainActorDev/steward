<script setup lang="ts">
/** Claim the first admin (sketch blocks.js:17-22; contract §2): token, name, email, password + confirm. 409
 *  ALREADY_CLAIMED → "Setup is done"; 410 → the token alert. The server creates the account without a session, so the
 *  page signs in with the same credentials and opens Projects. */
import { onMounted, ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { RouterLink, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import { ApiProblem, api } from '@/api/client';
import { fetchMe, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import AuthCard from '@/components/AuthCard.vue';
import FormAlert from '@/components/FormAlert.vue';
import FormField from '@/components/FormField.vue';
import LoginsOffCard from '@/components/LoginsOffCard.vue';

const router = useRouter();
const qc = useQueryClient();
const checked = ref(false);
const loginsOff = ref(false);
const done = ref(false);
const f = ref({ token: '', name: '', email: '', password: '', password2: '' });
const err = ref<Record<string, string | null>>({});
const busy = ref(false);
const failed = ref<ApiProblem | null>(null);

onMounted(async () => {
  try { loginsOff.value = !(await fetchMe()).logins; } catch { /* 401 = logins on */ }
  checked.value = true;
});

function validate(): boolean {
  const e: Record<string, string | null> = {};
  if (!f.value.token.trim()) e['token'] = 'Paste the claim token.';
  if (!f.value.name.trim()) e['name'] = 'Enter your name.';
  if (!/^[^\s@]+@[^\s@]+$/.test(f.value.email.trim())) e['email'] = 'Enter an email address.';
  if (f.value.password.length < 12) e['password'] = 'Use 12 characters or more.';
  else if (f.value.password !== f.value.password2) e['password2'] = 'The passwords differ.';
  err.value = e;
  const first = Object.keys(e)[0];
  if (first) document.getElementById(first)?.focus();
  return !first;
}

async function submit(): Promise<void> {
  if (busy.value || !validate()) return;
  busy.value = true;
  failed.value = null;
  const email = f.value.email.trim();
  try {
    await api('/api/auth/setup', { method: 'POST', body: { token: f.value.token.trim(), name: f.value.name.trim(), email, password: f.value.password }, sessionExpected: false });
    await api('/api/auth/login', { method: 'POST', body: { email, password: f.value.password }, sessionExpected: false });
    qc.clear();
    await qc.fetchQuery({ queryKey: keys.me, queryFn: fetchMe });
    toast('Admin account created');
    await router.replace('/admin/projects');
  } catch (e) {
    const p = e instanceof ApiProblem ? e : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer.' });
    if (p.code === 'ALREADY_CLAIMED') done.value = true;
    else failed.value = p;
  } finally { busy.value = false; }
}
</script>

<template>
  <LoginsOffCard v-if="checked && loginsOff" />
  <AuthCard v-else-if="done" title="Setup is done">
    <p class="muted">This Console already has an admin (<span class="mono">409 ALREADY_CLAIMED</span>). Sign in, or ask an admin for an invite.</p>
    <div class="row-gap"><RouterLink class="btn btn-primary" to="/login">Sign in</RouterLink></div>
  </AuthCard>
  <AuthCard v-else-if="checked" title="Create the first admin" form @submit="submit">
    <p class="muted">Paste the claim token from the server log: <span class="mono">docker compose logs console | grep 'CLAIM TOKEN'</span>. It works once.</p>
    <FormAlert v-if="failed?.code === 'TOKEN_USED_OR_EXPIRED'" message="This claim token was already used or is unknown." fix="Sign in instead, or restart the Console to print a new token if no admin exists." code="410 TOKEN_USED_OR_EXPIRED" />
    <FormAlert v-else-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <FormField id="token" v-model="f.token" label="Claim token" autocomplete="off" :disabled="busy" :error="err['token']" />
    <FormField id="name" v-model="f.name" label="Your name" autocomplete="name" :disabled="busy" :error="err['name']" />
    <FormField id="email" v-model="f.email" label="Email" type="email" autocomplete="email" :disabled="busy" :error="err['email']" />
    <FormField id="password" v-model="f.password" label="Password" type="password" autocomplete="new-password" :disabled="busy" :error="err['password']"><template #hint><span class="mono">12</span> characters or more</template></FormField>
    <FormField id="password2" v-model="f.password2" label="Confirm password" type="password" autocomplete="new-password" :disabled="busy" :error="err['password2']" />
    <Button class="btn-block" type="submit" :disabled="busy" :aria-busy="busy || undefined">{{ busy ? 'Working' : 'Create admin account' }}</Button>
  </AuthCard>
  <div v-else class="auth-wrap" aria-busy="true" />
</template>
