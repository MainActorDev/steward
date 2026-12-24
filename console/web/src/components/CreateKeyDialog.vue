<script setup lang="ts">
/** Create key (sketch admin.js:108): one label with its hint; the answer opens the key-once dialog. 8.3 (sketch
 *  evals.js:405-406, S11, D14): the scope radio group, `ingest` by default; an `evals` key posts eval runs only (CI). */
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
const scope = ref<'ingest' | 'evals'>('ingest');
const err = ref<string | null>(null);
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
watch(open, (o) => { if (o) { label.value = ''; scope.value = 'ingest'; err.value = null; failed.value = null; } });

async function submit(): Promise<void> {
  err.value = label.value.trim() ? null : 'Enter a label.';
  if (err.value) return;
  busy.value = true; failed.value = null;
  try {
    const k = await api<CreatedKey>(`/api/projects/${encodeURIComponent(props.projectId)}/keys`, { method: 'POST', body: { label: label.value.trim(), scope: scope.value } });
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
      <fieldset class="radios ev-scope" :disabled="busy" data-key-scope>
        <legend>Scope</legend>
        <label><input v-model="scope" type="radio" name="nk-scope" value="ingest"><span><span class="mono">ingest</span> <span class="muted small">— posts telemetry</span></span></label>
        <label><input v-model="scope" type="radio" name="nk-scope" value="evals"><span><span class="mono">evals</span> <span class="muted small">— posts eval runs only; use this in CI</span></span></label>
      </fieldset>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="nk" :disabled="busy" :aria-busy="busy || undefined">Create key</Button>
    </template>
  </AppDialog>
</template>
