<script setup lang="ts">
/** Delete suite? (sketch evals.js:353-358; screen contract §20.6): the preview read BEFORE confirming (`GET
 *  …/delete-preview` → runs, about N case results, and the gate's ETag), type the suite name to confirm, then `DELETE
 *  …/evals/:suite` with `If-Match` = the preview's `gateEtag` (never `*`). A 412 (the gate changed meanwhile) shows who
 *  and when, deletes nothing and reads the preview again, so the next confirm sends the new ETag. Deleted → the suites
 *  list with its callout and the toast "Suite deleted". Sticky footer (sketch A's long-dialog grammar). */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { useRouter } from 'vue-router';
import { toast } from 'vue-sonner';
import { TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { ApiProblem } from '@/api/client';
import { problemText } from '@/api/problems';
import { deleteEvalSuite, fetchEvalDeletePreview, keys } from '@/api/queries';
import type { GateChangedProblem } from '@/api/types';
import { personName } from '@/approvals';
import { aboutCases, lastDeleted } from '@/evals';
import { num, rel } from '@/format';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';
import ProblemBlock from './ProblemBlock.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ pid: string; suite: string }>();
const qc = useQueryClient();
const router = useRouter();
const typed = ref('');
const busy = ref(false);
const race = ref<GateChangedProblem['current'] | null>(null);
const error = ref<ApiProblem | null>(null);
const preview = useQuery({ queryKey: computed(() => keys.evalDeletePreview(props.pid, props.suite)), queryFn: () => fetchEvalDeletePreview(props.pid, props.suite), enabled: open, staleTime: 0 });
watch(open, (o) => { if (o) { typed.value = ''; race.value = null; error.value = null; } });

async function confirm(): Promise<void> {
  const p = preview.data.value;
  if (!p || typed.value !== props.suite || busy.value) return;
  busy.value = true; error.value = null;
  try {
    const d = await deleteEvalSuite(props.pid, props.suite, p.gateEtag);
    lastDeleted.value = { pid: props.pid, suite: d.deleted, runs: d.runs, approxCases: d.approxCases };
    await qc.invalidateQueries({ queryKey: keys.evals(props.pid) });
    open.value = false;
    await router.push(`/p/${encodeURIComponent(props.pid)}/evals`);
    toast('Suite deleted');
  } catch (e) {
    if (e instanceof ApiProblem && e.status === 412 && e.code === 'GATE_CHANGED') {
      race.value = (e.body as unknown as GateChangedProblem).current;
      await preview.refetch(); // the next confirm sends the new ETag
    } else if (e instanceof ApiProblem) error.value = e;
  } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Delete suite?">
    <div v-if="race" class="callout callout-warning" role="alert" data-ev-del-412>
      <TriangleAlert class="ic" :size="16" aria-hidden="true" />
      <div><strong>The suite changed meanwhile</strong><p>{{ race.gateUpdatedBy ? personName(race.gateUpdatedBy) : 'Someone' }} saved a new gate {{ race.gateUpdatedAt ? rel(race.gateUpdatedAt).text : '' }}. Nothing was deleted; check and confirm again. <span class="mono small">412 GATE_CHANGED</span></p></div>
    </div>
    <FormAlert v-if="error" :message="problemText(error).title" :fix="error.detail ?? problemText(error).fix" :code="`${error.status} ${error.code}`" />
    <ProblemBlock v-if="preview.isError.value" :error="preview.error.value" :retry="() => preview.refetch()" />
    <p v-else-if="preview.isPending.value" aria-busy="true"><Skeleton class="w-[80%]" /></p>
    <template v-else-if="preview.data.value">
      <p data-ev-del-preview>This deletes <span class="mono">{{ suite }}</span>, its gate and <strong>{{ num(preview.data.value.runs) }} runs with about {{ aboutCases(preview.data.value.approxCases) }} case results</strong>. It can't be undone; the audit log keeps the counts.</p>
      <p class="small muted">The runs disappear at once; case results are removed in the background (about a minute per year of eval data). The next CI post with this name starts a new suite. Agent runs the cases traced stay in Runs.</p>
    </template>
    <div class="field">
      <label for="ev-del">Type <span class="mono">{{ suite }}</span> to confirm</label>
      <Input id="ev-del" v-model="typed" class="mono" autocomplete="off" data-ev-del-input />
    </div>
    <template #actions>
      <Button variant="ghost" @click="open = false">Cancel</Button>
      <Button variant="destructive" :disabled="typed !== suite || !preview.isSuccess.value || busy" :aria-busy="busy || undefined" data-ev-del-go @click="confirm">Delete suite</Button>
    </template>
  </AppDialog>
</template>
