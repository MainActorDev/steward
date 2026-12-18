<script setup lang="ts">
/** Create project (sketch admin.js:106): Name, Id (409 PROJECT_EXISTS inline; the id rule), Keep run details. */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';
import FormField from './FormField.vue';

const open = defineModel<boolean>('open', { required: true });
const qc = useQueryClient();
const name = ref('');
const id = ref('');
const days = ref('365');
const idError = ref<string | null>(null);
const nameError = ref<string | null>(null);
const daysError = ref<string | null>(null);
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
watch(open, (o) => { if (o) { name.value = ''; id.value = ''; days.value = '365'; idError.value = null; nameError.value = null; daysError.value = null; failed.value = null; } });

async function submit(): Promise<void> {
  nameError.value = name.value.trim() ? null : 'Enter a name.';
  idError.value = /^[a-z0-9][a-z0-9_-]{0,63}$/.test(id.value) ? null : 'Use lower-case letters, digits, _ or -, up to 64, starting with a letter or digit.';
  const d = Number(days.value);
  daysError.value = Number.isInteger(d) && d >= 1 && d <= 36_500 ? null : 'Use a whole number of days from 1 to 36,500.';
  if (nameError.value || idError.value || daysError.value) return;
  busy.value = true; failed.value = null;
  try {
    await api('/api/projects', { method: 'POST', body: { id: id.value, name: name.value.trim(), retentionSpansDays: d } });
    await qc.invalidateQueries({ queryKey: keys.projects });
    open.value = false;
    toast('Project created');
  } catch (e) {
    if (e instanceof ApiProblem && e.code === 'PROJECT_EXISTS') idError.value = 'A project with this id exists (409 PROJECT_EXISTS). Pick another id.';
    else failed.value = e instanceof ApiProblem ? e : null;
  } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Create project">
    <FormAlert v-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <form id="np" novalidate @submit.prevent="submit">
      <FormField id="np-name" v-model="name" label="Name" :disabled="busy" :error="nameError" />
      <FormField id="np-id" v-model="id" label="Id" mono autocomplete="off" :disabled="busy" :error="idError">
        <template #hint>Lower-case letters, digits, <span class="mono">_</span> or <span class="mono">-</span>, up to 64. Apps send it as <span class="mono">projectId</span>; it can't change later.</template>
      </FormField>
      <p v-if="idError" class="field-hint np-id-rule">Lower-case letters, digits, <span class="mono">_</span> or <span class="mono">-</span>, up to 64. Apps send it as <span class="mono">projectId</span>; it can't change later.</p>
      <div class="field">
        <label for="np-rs">Keep run details</label>
        <div class="input-suffix"><Input id="np-rs" v-model="days" type="number" min="1" max="36500" :disabled="busy" :aria-invalid="daysError ? 'true' : undefined" /><span>days</span></div>
        <p v-if="daysError" class="field-msg">{{ daysError }}</p>
      </div>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="np" :disabled="busy" :aria-busy="busy || undefined">Create project</Button>
    </template>
  </AppDialog>
</template>
