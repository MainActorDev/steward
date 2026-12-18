<script setup lang="ts">
/** Project settings (sketch admin.js:18-27): Name, Id (fixed), Keep run details (spans), Keep cost rows (usage; empty
 *  or "forever" keeps them, sent as null). Members see the values disabled and no Save. */
import { ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { Project } from '@/api/types';
import FormAlert from './FormAlert.vue';

const props = defineProps<{ project: Project; isAdmin: boolean }>();
const qc = useQueryClient();
const name = ref('');
const spans = ref('');
const usage = ref('');
const errs = ref<Record<string, string | null>>({});
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
watch(() => props.project, (p) => { name.value = p.name; spans.value = String(p.retentionSpansDays); usage.value = p.retentionUsageDays === null ? 'forever' : String(p.retentionUsageDays); }, { immediate: true });

const days = (v: string): number | null => { const n = Number(v.trim()); return /^\d+$/.test(v.trim()) && n >= 1 && n <= 36_500 ? n : null; };

async function save(): Promise<void> {
  const e: Record<string, string | null> = {};
  if (!name.value.trim()) e['name'] = 'Enter a name.';
  const s = days(spans.value);
  if (s === null) e['spans'] = 'Use a whole number of days from 1 to 36,500.';
  const u = usage.value.trim() === '' || usage.value.trim().toLowerCase() === 'forever' ? null : days(usage.value);
  if (u === null && !(usage.value.trim() === '' || usage.value.trim().toLowerCase() === 'forever')) e['usage'] = 'Use a whole number of days, or leave it empty for forever.';
  errs.value = e;
  if (Object.values(e).some(Boolean)) return;
  busy.value = true; failed.value = null;
  try {
    await api(`/api/projects/${encodeURIComponent(props.project.id)}`, { method: 'PATCH', body: { name: name.value.trim(), retentionSpansDays: s, retentionUsageDays: u } });
    await Promise.all([qc.invalidateQueries({ queryKey: keys.project(props.project.id) }), qc.invalidateQueries({ queryKey: keys.projects })]);
    toast('Saved. The change is in the audit log.');
  } catch (x) { failed.value = x instanceof ApiProblem ? x : null; } finally { busy.value = false; }
}
</script>

<template>
  <FormAlert v-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
  <form class="form-grid" aria-label="Project settings" novalidate @submit.prevent="save">
    <div class="field">
      <label for="p-name">Name</label>
      <Input id="p-name" v-model="name" :disabled="!isAdmin || busy" :aria-invalid="errs['name'] ? 'true' : undefined" />
      <p v-if="errs['name']" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs['name'] }}</p>
    </div>
    <div class="field">
      <label for="p-id">Id</label>
      <Input id="p-id" :model-value="project.id" class="mono" disabled aria-describedby="p-id-h" />
      <p id="p-id-h" class="field-hint">Fixed. Apps send it as <span class="mono">projectId</span>.</p>
    </div>
    <div class="field">
      <label for="p-rs">Keep run details (spans)</label>
      <div class="input-suffix"><Input id="p-rs" v-model="spans" type="number" min="1" max="36500" :disabled="!isAdmin || busy" :aria-invalid="errs['spans'] ? 'true' : undefined" /><span>days</span></div>
      <p v-if="errs['spans']" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs['spans'] }}</p>
    </div>
    <div class="field">
      <label for="p-ru">Keep cost rows (usage)</label>
      <div class="input-suffix"><Input id="p-ru" v-model="usage" type="text" :disabled="!isAdmin || busy" aria-describedby="p-ru-h" :aria-invalid="errs['usage'] ? 'true' : undefined" /><span>days</span></div>
      <p v-if="errs['usage']" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs['usage'] }}</p>
      <p id="p-ru-h" class="field-hint">Empty or “forever” keeps them.</p>
    </div>
    <div v-if="isAdmin" class="form-actions"><Button type="submit" :disabled="busy" :aria-busy="busy || undefined">Save changes</Button></div>
  </form>
</template>
