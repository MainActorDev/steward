<script setup lang="ts">
/** Revoke key? (sketch admin.js:111). */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { KeyRow } from '@/api/types';
import ConfirmDialog from './ConfirmDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ projectId: string; keyrow: KeyRow }>();
const qc = useQueryClient();
const busy = ref(false);
const error = ref<{ message: string; fix?: string | null; code: string } | null>(null);
watch(open, (o) => { if (o) error.value = null; });

async function confirm(): Promise<void> {
  busy.value = true; error.value = null;
  try {
    await api(`/api/projects/${encodeURIComponent(props.projectId)}/keys/${encodeURIComponent(props.keyrow.id)}/revoke`, { method: 'POST' });
    void qc.invalidateQueries({ queryKey: keys.keys(props.projectId) });
    void qc.invalidateQueries({ queryKey: keys.projects });
    open.value = false;
    toast('Key revoked');
  } catch (e) {
    if (e instanceof ApiProblem) error.value = { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` };
  } finally { busy.value = false; }
}
</script>

<template>
  <ConfirmDialog v-model:open="open" title="Revoke key?" confirm-label="Revoke key" :busy="busy" :error="error" @confirm="confirm">
    <p>Apps using <strong>{{ keyrow.label }}</strong> (<span class="mono">{{ keyrow.id }}</span>) get <span class="mono">401</span> from now on. Their exporters keep their events queued and retry every 60 s until they get a new key.</p>
  </ConfirmDialog>
</template>
