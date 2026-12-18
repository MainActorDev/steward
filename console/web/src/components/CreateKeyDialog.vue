<script setup lang="ts">
/** Create key (sketch admin.js:108): one label with its hint; the answer opens the key-once dialog. */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { Button } from '@/components/ui/button';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { CreatedKey } from '@/api/types';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';
import FormField from './FormField.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ projectId: string }>();
const emit = defineEmits<{ created: [k: CreatedKey] }>();
const qc = useQueryClient();
const label = ref('');
const err = ref<string | null>(null);
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
watch(open, (o) => { if (o) { label.value = ''; err.value = null; failed.value = null; } });

async function submit(): Promise<void> {
  err.value = label.value.trim() ? null : 'Enter a label.';
  if (err.value) return;
  busy.value = true; failed.value = null;
  try {
    const k = await api<CreatedKey>(`/api/projects/${encodeURIComponent(props.projectId)}/keys`, { method: 'POST', body: { label: label.value.trim() } });
    void qc.invalidateQueries({ queryKey: keys.keys(props.projectId) });
    void qc.invalidateQueries({ queryKey: keys.projects });
    open.value = false;
    emit('created', k);
  } catch (e) { failed.value = e instanceof ApiProblem ? e : null; } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Create key">
    <FormAlert v-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <form id="nk" novalidate @submit.prevent="submit">
      <FormField id="nk-l" v-model="label" label="Label" :disabled="busy" :error="err" hint="Where the key is used, so you know what breaks when you revoke it." />
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="nk" :disabled="busy" :aria-busy="busy || undefined">Create key</Button>
    </template>
  </AppDialog>
</template>
