<script setup lang="ts">
/** Change own password (sketch admin.js:135; contract §6): current + new (12 or more), other sessions signed out. */
import { ref, watch } from 'vue';
import { toast } from 'vue-sonner';
import { CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiProblem, api } from '@/api/client';
import { problemText } from '@/api/problems';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';

const open = defineModel<boolean>('open', { required: true });
const current = ref('');
const next = ref('');
const busy = ref(false);
const wrongCurrent = ref(false);
const tooShort = ref(false);
const failed = ref<ApiProblem | null>(null);
watch(open, (o) => { if (o) { current.value = ''; next.value = ''; wrongCurrent.value = false; tooShort.value = false; failed.value = null; } });

async function submit(): Promise<void> {
  tooShort.value = next.value.length < 12;
  if (tooShort.value) return;
  busy.value = true; wrongCurrent.value = false; failed.value = null;
  try {
    await api('/api/auth/password', { method: 'POST', body: { currentPassword: current.value, newPassword: next.value } });
    open.value = false;
    toast('Password changed. Other sessions were signed out.');
  } catch (err) {
    if (err instanceof ApiProblem && err.status === 400 && /current password/.test(err.detail ?? '')) wrongCurrent.value = true;
    else if (err instanceof ApiProblem) failed.value = err;
  } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Change password">
    <FormAlert v-if="failed" :message="problemText(failed).title" :fix="problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <form id="cp" novalidate @submit.prevent="submit">
      <div class="field">
        <label for="cp-c">Current password</label>
        <Input id="cp-c" v-model="current" type="password" autocomplete="current-password" :aria-invalid="wrongCurrent || undefined" :aria-describedby="wrongCurrent ? 'cp-c-e' : undefined" :disabled="busy" />
        <p v-if="wrongCurrent" id="cp-c-e" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />The current password is wrong.</p>
      </div>
      <div class="field">
        <label for="cp-n">New password</label>
        <Input id="cp-n" v-model="next" type="password" autocomplete="new-password" aria-describedby="cp-h" :aria-invalid="tooShort || undefined" :disabled="busy" />
        <p v-if="tooShort" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />Use 12 characters or more.</p>
        <p id="cp-h" class="field-hint"><span class="mono">12</span> characters or more. Your other sessions are signed out.</p>
      </div>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="cp" :disabled="busy" :aria-busy="busy || undefined">Change password</Button>
    </template>
  </AppDialog>
</template>
