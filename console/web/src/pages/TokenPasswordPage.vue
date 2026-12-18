<script setup lang="ts">
/** Accept an invite / reset a password (sketch blocks.js:30-41; contract §4, §5): the token comes from the URL
 *  fragment (never sent in a request line) and is removed from the address bar once read; password + confirm; 410 or
 *  no token → the link alert and "Go to sign in". */
import { computed, onMounted, ref } from 'vue';
import { RouterLink, useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import { ApiProblem, api } from '@/api/client';
import { fetchMe } from '@/api/queries';
import { problemText } from '@/api/problems';
import AuthCard from '@/components/AuthCard.vue';
import FormAlert from '@/components/FormAlert.vue';
import FormField from '@/components/FormField.vue';
import LoginsOffCard from '@/components/LoginsOffCard.vue';

const props = defineProps<{ kind: 'invite' | 'reset' }>();
const router = useRouter();
const inv = computed(() => props.kind === 'invite');
const title = computed(() => (inv.value ? 'Set a password to join' : 'Choose a new password'));
const checked = ref(false);
const loginsOff = ref(false);
const token = ref<string | null>(null);
const gone = ref(false);
const password = ref('');
const password2 = ref('');
const err = ref<Record<string, string | null>>({});
const busy = ref(false);
const failed = ref<ApiProblem | null>(null);

onMounted(async () => {
  const t = new URLSearchParams(window.location.hash.replace(/^#/, '')).get('token');
  token.value = t && t.length > 0 ? t : null;
  if (token.value) history.replaceState(history.state, '', window.location.pathname);
  try { loginsOff.value = !(await fetchMe()).logins; } catch { /* 401 = logins on */ }
  checked.value = true;
});

async function submit(): Promise<void> {
  if (busy.value || !token.value) return;
  const e: Record<string, string | null> = {};
  if (password.value.length < 12) e['password'] = 'Use 12 characters or more.';
  else if (password.value !== password2.value) e['password2'] = 'The passwords differ.';
  err.value = e;
  if (Object.keys(e).length) return;
  busy.value = true;
  failed.value = null;
  try {
    await api(inv.value ? '/api/auth/accept-invite' : '/api/auth/reset', { method: 'POST', body: { token: token.value, password: password.value }, sessionExpected: false });
    toast(inv.value ? 'Password set. Sign in with your email.' : 'Password changed. Other sessions were signed out.');
    await router.replace('/login');
  } catch (x) {
    const p = x instanceof ApiProblem ? x : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer.' });
    if (p.code === 'TOKEN_USED_OR_EXPIRED') gone.value = true;
    else failed.value = p;
  } finally { busy.value = false; }
}
</script>

<template>
  <LoginsOffCard v-if="checked && loginsOff" />
  <AuthCard v-else-if="checked && (!token || gone)" :title="title">
    <FormAlert :message="!token ? 'This link has no token.' : inv ? 'This invite link was used or is older than 24 hours.' : 'This reset link was used or is older than 1 hour.'" :fix="inv ? 'Ask an admin for a new invite link.' : 'Ask an admin to run steward-console admin reset <email> again.'" code="410 TOKEN_USED_OR_EXPIRED" />
    <div class="row-gap"><RouterLink class="btn btn-secondary" to="/login">Go to sign in</RouterLink></div>
  </AuthCard>
  <AuthCard v-else-if="checked" :title="title" form @submit="submit">
    <p class="muted">{{ inv ? 'You were invited to this Steward Console. Choose a password; you sign in with it and your email.' : 'This link resets your password. Every other session of your account is signed out afterwards.' }}</p>
    <FormAlert v-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <FormField id="password" v-model="password" label="New password" type="password" autocomplete="new-password" :disabled="busy" :error="err['password']"><template #hint><span class="mono">12</span> characters or more</template></FormField>
    <FormField id="password2" v-model="password2" label="Confirm new password" type="password" autocomplete="new-password" :disabled="busy" :error="err['password2']" />
    <Button class="btn-block" type="submit" :disabled="busy" :aria-busy="busy || undefined">{{ busy ? 'Working' : inv ? 'Set password and continue' : 'Set new password' }}</Button>
  </AuthCard>
  <div v-else class="auth-wrap" aria-busy="true" />
</template>
