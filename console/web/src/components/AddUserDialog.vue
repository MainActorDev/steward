<script setup lang="ts">
/** Add user (sketch admin.js:116): Name, Email (409 EMAIL_TAKEN inline), Role (a native select, P14). */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { Button } from '@/components/ui/button';
import { NativeSelect } from '@/components/ui/native-select';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { Invite, User } from '@/api/types';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';
import FormField from './FormField.vue';

const open = defineModel<boolean>('open', { required: true });
const emit = defineEmits<{ created: [name: string, invite: Invite] }>();
const qc = useQueryClient();
const name = ref(''); const email = ref(''); const role = ref<'member' | 'admin'>('member');
const errs = ref<Record<string, string | null>>({});
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
watch(open, (o) => { if (o) { name.value = ''; email.value = ''; role.value = 'member'; errs.value = {}; failed.value = null; } });

async function submit(): Promise<void> {
  errs.value = { name: name.value.trim() ? null : 'Enter a name.', email: /^[^\s@]+@[^\s@]+$/.test(email.value.trim()) ? null : 'Enter an email address.' };
  if (errs.value['name'] || errs.value['email']) return;
  busy.value = true; failed.value = null;
  try {
    const r = await api<{ user: User; invite: Invite }>('/api/users', { method: 'POST', body: { name: name.value.trim(), email: email.value.trim(), role: role.value } });
    await qc.invalidateQueries({ queryKey: keys.users });
    open.value = false;
    emit('created', r.user.name, r.invite);
  } catch (e) {
    if (e instanceof ApiProblem && e.code === 'EMAIL_TAKEN') errs.value = { email: 'A user with this email exists (409 EMAIL_TAKEN).' };
    else failed.value = e instanceof ApiProblem ? e : null;
  } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Add user">
    <FormAlert v-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <form id="nu" novalidate @submit.prevent="submit">
      <FormField id="nu-n" v-model="name" label="Name" :disabled="busy" :error="errs['name']" />
      <FormField id="nu-e" v-model="email" label="Email" type="email" :disabled="busy" :error="errs['email']" />
      <div class="field">
        <label for="nu-r">Role</label>
        <NativeSelect id="nu-r" v-model="role" :disabled="busy">
          <option value="member">Member: views everything, changes nothing</option>
          <option value="admin">Admin: manages projects, keys and users</option>
        </NativeSelect>
      </div>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="nu" :disabled="busy" :aria-busy="busy || undefined">Add user</Button>
    </template>
  </AppDialog>
</template>
