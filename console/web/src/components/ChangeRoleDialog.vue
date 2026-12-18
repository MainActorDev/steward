<script setup lang="ts">
/** Change role (sketch admin.js:127): Admin / Member radios; 409 LAST_ADMIN shown above them. */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { Role, User } from '@/api/types';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ user: User }>();
const qc = useQueryClient();
const role = ref<Role>(props.user.role);
const error = ref<{ message: string; fix?: string | null; code: string } | null>(null);
const busy = ref(false);
watch([open, () => props.user], ([o]) => { if (o) { role.value = props.user.role; error.value = null; } });

async function save(): Promise<void> {
  busy.value = true; error.value = null;
  try {
    await api(`/api/users/${encodeURIComponent(props.user.id)}`, { method: 'PATCH', body: { role: role.value } });
    await qc.invalidateQueries({ queryKey: keys.users });
    void qc.invalidateQueries({ queryKey: keys.me });
    open.value = false;
    toast('Role changed');
  } catch (e) {
    if (e instanceof ApiProblem) error.value = e.code === 'LAST_ADMIN' ? { message: 'You are the last enabled admin.', fix: 'Make someone else an admin first.', code: '409 LAST_ADMIN' } : { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` };
  } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Change role">
    <FormAlert v-if="error" :message="error.message" :fix="error.fix" :code="error.code" />
    <fieldset class="radios">
      <legend>Role for {{ user.name }}</legend>
      <label><input v-model="role" type="radio" name="role" value="admin"> Admin</label>
      <label><input v-model="role" type="radio" name="role" value="member"> Member</label>
    </fieldset>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="button" :disabled="busy" :aria-busy="busy || undefined" data-action="role-ok" @click="save">Save role</Button>
    </template>
  </AppDialog>
</template>
