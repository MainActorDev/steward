<script setup lang="ts">
/** Delete price? (contract §21.6; sketch reach.js:251-252). A 404 reads as already gone: the dialog closes as deleted. */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import ConfirmDialog from './ConfirmDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ model: string }>();
const qc = useQueryClient();
const busy = ref(false);
const error = ref<{ message: string; fix?: string | null; code: string } | null>(null);
watch(open, (o) => { if (o) error.value = null; });

async function confirm(): Promise<void> {
  busy.value = true; error.value = null;
  try {
    await api(`/api/model-prices/${encodeURIComponent(props.model)}`, { method: 'DELETE' });
    done();
  } catch (e) {
    if (e instanceof ApiProblem && e.status === 404) done();
    else if (e instanceof ApiProblem) error.value = { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` };
  } finally { busy.value = false; }
}
function done(): void {
  void qc.invalidateQueries({ queryKey: keys.prices });
  open.value = false;
  toast('Price deleted');
}
</script>

<template>
  <ConfirmDialog v-model:open="open" title="Delete price?" confirm-label="Delete price" :busy="busy" :error="error" @confirm="confirm">
    <p>New calls to <span class="mono">{{ model }}</span> from OpenTelemetry apps will show cost unknown. Stored costs are not changed. The audit log keeps the old price.</p>
  </ConfirmDialog>
</template>
