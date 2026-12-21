<script setup lang="ts">
/** Delete run content (sketch content.js:228-256): a run with its sub-runs, a session, or the whole project (owner
 *  Q1 = yes). The counts come from the delete preview read BEFORE confirming (13.2-3: the dialog's counts equal the
 *  preview route's), then type the id to confirm; the backups line names STEWARD_CONSOLE_BACKUP_KEEP (D19). */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiProblem, api } from '@/api/client';
import { fetchProjectContentPreview, fetchRunContentPreview, fetchSessionContentPreview, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import { bytes, mid, num } from '@/format';
import ConfirmDialog from './ConfirmDialog.vue';
import ProblemBlock from './ProblemBlock.vue';

const open = defineModel<boolean>('open', { required: true });
const props = withDefaults(defineProps<{ scope: 'run' | 'session' | 'project'; projectId: string; id: string; contentOn?: boolean }>(), { contentOn: false });
const qc = useQueryClient();
const typed = ref('');
const busy = ref(false);
const error = ref<{ message: string; fix?: string | null; code: string } | null>(null);
const preview = useQuery({
  queryKey: computed(() => keys.contentPreview(props.projectId, props.scope, props.id)),
  queryFn: () => (props.scope === 'run' ? fetchRunContentPreview(props.projectId, props.id) : props.scope === 'session' ? fetchSessionContentPreview(props.projectId, props.id) : fetchProjectContentPreview(props.projectId)),
  enabled: open, staleTime: 0,
});
watch(open, (o) => { if (o) { typed.value = ''; error.value = null; } });
const pv = computed(() => preview.data.value ?? null);
const subRuns = computed(() => Math.max(0, (pv.value?.runs ?? 1) - 1));
const title = computed(() => (props.scope === 'run' ? "Delete this run's content?" : props.scope === 'session' ? "Delete this session's content?" : 'Delete all run content?'));
const path = computed(() => {
  const p = `/api/projects/${encodeURIComponent(props.projectId)}`;
  return props.scope === 'run' ? `${p}/runs/${encodeURIComponent(props.id)}/content` : props.scope === 'session' ? `${p}/sessions/${encodeURIComponent(props.id)}/content` : `${p}/content`;
});

async function confirm(): Promise<void> {
  busy.value = true; error.value = null;
  try {
    await api(path.value, { method: 'DELETE', body: { confirm: typed.value } });
    await Promise.all([
      qc.invalidateQueries({ queryKey: ['content', props.projectId] }),
      qc.invalidateQueries({ queryKey: ['content-preview', props.projectId] }),
      qc.invalidateQueries({ queryKey: keys.audit(null) }),
    ]);
    open.value = false;
    toast(props.scope === 'project' ? 'All run content deleted' : 'Content deleted');
  } catch (e) {
    if (e instanceof ApiProblem) error.value = { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` };
  } finally { busy.value = false; }
}
</script>

<template>
  <ConfirmDialog v-model:open="open" :title="title" :wide="scope !== 'run'" :confirm-label="scope === 'project' ? 'Delete all content' : 'Delete content'" :busy="busy" :disabled="typed.trim() !== id || !preview.isSuccess.value" :error="error" data-delete-content :data-scope="scope" @confirm="confirm">
    <ProblemBlock v-if="preview.isError.value" :error="preview.error.value" :retry="() => preview.refetch()" />
    <p v-else-if="!pv" aria-busy="true"><Skeleton class="w-[80%]" /></p>
    <template v-else-if="scope === 'run'">
      <p data-delete-preview>Deletes the stored messages, tool arguments and results of run <span class="mono">{{ mid(id, 6) }}</span><template v-if="subRuns"> and its {{ subRuns }} sub-runs</template>: <strong>{{ num(pv.items) }} items, {{ bytes(pv.bytes) }}</strong>. The spans, tokens and cost stay.</p>
      <p>Content the app sends again for {{ subRuns ? 'these runs' : 'this run' }} is refused.</p>
    </template>
    <template v-else-if="scope === 'session'">
      <p data-delete-preview>Deletes the stored content of every run of session <span class="mono">{{ mid(id, 8) }}</span>: <strong>{{ num(pv.items) }} items from {{ pv.runs }} runs, {{ bytes(pv.bytes) }}</strong>. The spans, tokens and cost stay.</p>
      <p>Content the app sends again for these runs is refused. Runs of this session that start after the delete are stored as usual.</p>
    </template>
    <template v-else>
      <p data-delete-preview>Deletes every stored message, tool argument and result of <span class="mono">{{ projectId }}</span>: <strong>{{ num(pv.items) }} items from {{ num(pv.runs) }} runs, {{ bytes(pv.bytes) }}</strong>. Spans, cost rows, keys and the rules stay.</p>
      <p>Content the app sends again for these runs is refused. {{ contentOn ? 'Content capture stays on, so new runs are stored again; turn it off first to stop that.' : 'Content capture is off.' }}</p>
    </template>
    <div class="field">
      <label for="cd-in">Type <span class="mono">{{ id }}</span> to confirm</label>
      <Input id="cd-in" v-model="typed" class="mono" autocomplete="off" spellcheck="false" />
    </div>
    <p v-if="pv" class="small muted" data-backups>Backups keep {{ scope === 'project' ? 'this content' : 'deleted content' }} for up to {{ pv.backupKeepDays }} days. The audit log records who deleted it, with the counts.</p>
  </ConfirmDialog>
</template>
