<script setup lang="ts">
/** Delete project? (sketch admin.js:113-115): the row counts the delete removes, read BEFORE confirming
 *  (`GET …/delete-preview`, plan §10.7 row 34), then type the id to confirm. */
import { evalDataLine } from '@/evals';
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiProblem, api } from '@/api/client';
import { fetchDeletePreview, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import { num } from '@/format';
import { lastProject, rememberProject } from '@/session';
import ConfirmDialog from './ConfirmDialog.vue';
import ProblemBlock from './ProblemBlock.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ projectId: string }>();
const qc = useQueryClient();
const router = useRouter();
const typed = ref('');
const busy = ref(false);
const error = ref<{ message: string; fix?: string | null; code: string } | null>(null);
const preview = useQuery({ queryKey: computed(() => keys.deletePreview(props.projectId)), queryFn: () => fetchDeletePreview(props.projectId), enabled: open, staleTime: 0 });
watch(open, (o) => { if (o) { typed.value = ''; error.value = null; } });

const counts = computed(() => {
  const r = preview.data.value?.rows ?? {};
  const k = preview.data.value?.keys.length ?? 0;
  const parts = [`${num(r['spans'] ?? 0)} spans`, `${num(r['usage'] ?? 0)} cost rows`, `${num(k)} ${k === 1 ? 'key' : 'keys'}`];
  // eval tables get their own line (8.3, below)
  for (const [t, n] of Object.entries(r)) if (!['spans', 'usage', 'project_keys'].includes(t) && !t.startsWith('eval_') && n > 0) parts.push(`${num(n)} ${t.replace(/_/g, ' ')} rows`);
  return parts.join(', ');
});

// 8.3 (sketch evals.js:373-375, S8): "Eval data: 4 suites, 46 runs, about 9,000 case rows" while the project has eval data
const evalLine = computed(() => (preview.data.value ? evalDataLine(preview.data.value) : null));

async function confirm(): Promise<void> {
  busy.value = true; error.value = null;
  try {
    await api(`/api/projects/${encodeURIComponent(props.projectId)}`, { method: 'DELETE', body: { confirm: typed.value } });
    if (lastProject.value === props.projectId) rememberProject(null);
    qc.removeQueries({ queryKey: keys.project(props.projectId) });
    qc.removeQueries({ queryKey: keys.keys(props.projectId) });
    await qc.invalidateQueries({ queryKey: keys.projects });
    open.value = false;
    await router.push('/admin/projects');
    toast('Project deleted');
  } catch (e) {
    if (e instanceof ApiProblem) error.value = { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` };
  } finally { busy.value = false; }
}
</script>

<template>
  <ConfirmDialog v-model:open="open" title="Delete project?" confirm-label="Delete project" :busy="busy" :disabled="typed !== projectId || !preview.isSuccess.value" :error="error" @confirm="confirm">
    <ProblemBlock v-if="preview.isError.value" :error="preview.error.value" :retry="() => preview.refetch()" />
    <p v-else-if="preview.isPending.value" aria-busy="true"><Skeleton class="w-[80%]" /></p>
    <p v-else data-delete-preview>This deletes <span class="mono">{{ projectId }}</span> with everything it holds: <strong>{{ counts }}</strong>. It can't be undone; the audit log keeps the key ids and the counts.</p>
    <p v-if="evalLine && preview.isSuccess.value" class="small" data-delete-evals>Eval data: <strong>{{ evalLine }}</strong>. Eval results are removed in the background after the project is deleted (about a minute per year of eval data).</p>
    <div class="field">
      <label for="dp">Type <span class="mono">{{ projectId }}</span> to confirm</label>
      <Input id="dp" v-model="typed" class="mono" autocomplete="off" />
    </div>
  </ConfirmDialog>
</template>
