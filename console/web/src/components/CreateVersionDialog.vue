<script setup lang="ts">
/** Create version (owner pick A1, sketch agents.js:316-340; screen contract §19.7a; plan §6.4, D1, D2): a wide dialog,
 *  "New version of <agent>" prefilled from a version (the latest from the agent page, this one from a version page),
 *  or "Create the first version" with an Agent id field (from the agents list). The browser checks what it can
 *  (params JSON, duplicate keys, the agent id); the server's refusals show as the drawn danger callout (title, text,
 *  code) with the named field marked. Saving: "Saving…", disabled, `aria-busy`. Success: the dialog closes and the
 *  agent page highlights the new version (`lastCreated`). */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { CircleX, Plus, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem } from '@/api/client';
import { createAgentVersion, fetchAgentVersion, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import { lastCreated } from '@/agents';
import { buildConfig, codePoints, createRefusal, formFrom, NOTE_MAX_CHARS, PROMPT_MAX_BYTES, utf8Bytes, type Built, type FieldRef, type Refusal, type VersionForm } from '@/agentForm';
import { num } from '@/format';
import AppDialog from './AppDialog.vue';
import ProblemBlock from './ProblemBlock.vue';
import SkeletonBlock from './SkeletonBlock.vue';

export type CreateMode = { kind: 'first'; existing: ReadonlySet<string> } | { kind: 'next'; agentId: string; fromVersion: number };
const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ pid: string; mode: CreateMode }>();
const emit = defineEmits<{ created: [agentId: string, version: number] }>();
const qc = useQueryClient();

const first = computed(() => props.mode.kind === 'first');
const agentId = computed(() => (props.mode.kind === 'next' ? props.mode.agentId : ''));
const fromVersion = computed(() => (props.mode.kind === 'next' ? props.mode.fromVersion : 0));
const src = useQuery({
  queryKey: computed(() => keys.agentVersion(props.pid, agentId.value, fromVersion.value)),
  queryFn: () => fetchAgentVersion(props.pid, agentId.value, fromVersion.value),
  enabled: computed(() => open.value && !first.value),
});
const form = ref<VersionForm>(formFrom(null));
const refusal = ref<Refusal | null>(null);
const lastBuilt = ref<Pick<Built, 'paramRows' | 'toolLines'>>({ paramRows: [], toolLines: [] });
let filledFrom = '';
watch(() => [open.value, src.data.value] as const, ([o, d]) => {
  if (!o) { filledFrom = ''; return; }
  const key = first.value ? 'first' : d ? `${d.agentId}:${d.version}` : '';
  if (!key || key === filledFrom) return;
  filledFrom = key;
  form.value = formFrom(first.value ? null : d!.config);
  refusal.value = null;
}, { immediate: true });
const latest = computed(() => src.data.value?.latestVersion ?? fromVersion.value);
const nextVersion = computed(() => latest.value + 1);
const title = computed(() => (first.value ? 'Create the first version' : `New version of ${agentId.value}`));

const marked = (f: Exclude<FieldRef, null>): boolean => (refusal.value?.fields ?? []).some((x) => JSON.stringify(x) === JSON.stringify(f) || (f.kind === 'tools' && x.kind === 'tools'));
const inv = (f: Exclude<FieldRef, null>): { 'aria-invalid'?: 'true'; 'aria-describedby'?: string } => (marked(f) ? { 'aria-invalid': 'true', 'aria-describedby': 'ag-c-err' } : {});

const save = useMutation({
  mutationFn: (v: { id: string; built: Built }) => createAgentVersion(props.pid, v.id, { config: v.built.config, ...(v.built.note !== null ? { note: v.built.note } : {}) }),
  onSuccess: async (r, v) => {
    lastCreated.value = { pid: props.pid, agentId: v.id, version: r.version };
    await qc.invalidateQueries({ predicate: (x) => (x.queryKey[0] === 'agent' || x.queryKey[0] === 'agents') && x.queryKey[1] === props.pid });
    open.value = false;
    emit('created', v.id, r.version);
  },
  onError: (err, v) => {
    const p = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' });
    const r = createRefusal(p, { agentId: v.id, built: v.built });
    if (r) { refusal.value = r; return; }
    const t = problemText(p);
    refusal.value = { title: t.title, text: [p.detail, t.fix].filter(Boolean).join(' '), code: p.status ? `${p.status} ${p.code}` : p.code, fields: [] };
  },
});
function submit(): void {
  if (save.isPending.value) return;
  const r = buildConfig(form.value, first.value ? { first: true, existing: props.mode.kind === 'first' ? props.mode.existing : new Set() } : { first: false });
  if (!r.ok) { refusal.value = r.refusal; return; }
  refusal.value = null;
  lastBuilt.value = r.built;
  save.mutate({ id: first.value ? form.value.agentId : agentId.value, built: r.built });
}
const addParam = (): void => { form.value.params.push({ key: '', value: '' }); };
const removeParam = (i: number): void => { form.value.params.splice(i, 1); if (!form.value.params.length) form.value.params.push({ key: '', value: '' }); };
const promptBytes = computed(() => utf8Bytes(form.value.systemPrompt));
const noteChars = computed(() => codePoints(form.value.note));
const label = computed(() => (save.isPending.value ? 'Saving…' : first.value ? 'Create agent and v1' : `Save as v${nextVersion.value}`));
</script>

<template>
  <AppDialog v-model:open="open" :title="title" wide>
    <SkeletonBlock v-if="!first && src.isPending.value" :lines="4" />
    <ProblemBlock v-else-if="!first && !src.data.value" :error="src.error.value" :retry="() => src.refetch()" title="Couldn't load this version" />
    <form v-else id="ag-c-form" novalidate data-create-form @submit.prevent="submit">
      <div v-if="refusal" id="ag-c-err" class="callout callout-danger ag-c-err" role="alert" data-create-error :data-code="refusal.code ?? undefined">
        <CircleX class="ic" :size="16" aria-hidden="true" />
        <div><strong>{{ refusal.title }}</strong><p>{{ refusal.text }}<template v-if="refusal.code">{{ ' ' }}<span class="mono small">{{ refusal.code }}</span></template></p></div>
      </div>
      <div v-if="first" class="field">
        <label for="ag-c-id">Agent id</label>
        <input id="ag-c-id" v-model="form.agentId" class="mono" placeholder="support-bot" autocomplete="off" spellcheck="false" :aria-describedby="marked({ kind: 'agentId' }) ? 'ag-c-err ag-c-id-h' : 'ag-c-id-h'" :aria-invalid="marked({ kind: 'agentId' }) ? 'true' : undefined">
        <p id="ag-c-id-h" class="field-hint">Lowercase letters, digits, dot, dash or underscore; up to 128. The agent is created with its first version.</p>
      </div>
      <p v-else class="small muted ag-c-from" data-create-from>Prefilled from v{{ fromVersion }}. Saving creates v{{ nextVersion }}; versions never change after they are saved.</p>
      <div class="field">
        <label for="ag-c-p">System prompt</label>
        <textarea id="ag-c-p" v-model="form.systemPrompt" class="mono" rows="6" spellcheck="false" :aria-describedby="marked({ kind: 'systemPrompt' }) ? 'ag-c-err ag-c-p-h' : 'ag-c-p-h'" :aria-invalid="marked({ kind: 'systemPrompt' }) ? 'true' : undefined"></textarea>
        <p id="ag-c-p-h" class="field-hint"><span class="mono" data-prompt-bytes>{{ num(promptBytes) }} / {{ num(PROMPT_MAX_BYTES) }} bytes</span> · shown verbatim, never rendered</p>
      </div>
      <div class="ag-c-grid">
        <div class="field"><label for="ag-c-m">Model</label><input id="ag-c-m" v-model="form.model" class="mono" autocomplete="off" spellcheck="false" v-bind="inv({ kind: 'model' })"></div>
        <div class="field"><label for="ag-c-t">Tools <span class="muted">(one name per line; the allow-list)</span></label><textarea id="ag-c-t" v-model="form.tools" class="mono" rows="4" spellcheck="false" v-bind="inv({ kind: 'tools', line: 0 })"></textarea></div>
      </div>
      <fieldset class="field ag-params-f">
        <legend>Params <span class="muted">(key, JSON value; no nesting)</span></legend>
        <div v-for="(r, i) in form.params" :key="i" class="ag-prow" data-param-row>
          <input v-model="r.key" class="mono" autocomplete="off" spellcheck="false" :aria-label="`Param ${i + 1} key`" v-bind="inv({ kind: 'param', row: i + 1, part: 'key' })">
          <input v-model="r.value" class="mono" autocomplete="off" spellcheck="false" :aria-label="`Param ${i + 1} value (JSON)`" v-bind="inv({ kind: 'param', row: i + 1, part: 'value' })">
          <button type="button" class="btn btn-ghost btn-icon-sm" :aria-label="`Remove param ${i + 1}`" @click="removeParam(i)"><X class="ic" :size="14" aria-hidden="true" /></button>
        </div>
        <button type="button" class="btn btn-ghost btn-sm ag-padd" data-add-param @click="addParam"><Plus class="ic" :size="14" aria-hidden="true" />Add param</button>
      </fieldset>
      <div class="field">
        <label for="ag-c-n">Note <span class="muted">(what changed, optional)</span></label>
        <input id="ag-c-n" v-model="form.note" autocomplete="off" :aria-describedby="marked({ kind: 'note' }) ? 'ag-c-err ag-c-n-h' : 'ag-c-n-h'" :aria-invalid="marked({ kind: 'note' }) ? 'true' : undefined">
        <p id="ag-c-n-h" class="field-hint"><span class="mono" data-note-count>{{ noteChars }} / {{ NOTE_MAX_CHARS }}</span></p>
      </div>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="ag-c-form" :disabled="save.isPending.value || (!first && !src.data.value)" :aria-busy="save.isPending.value || undefined" data-create-save>{{ label }}</Button>
    </template>
  </AppDialog>
</template>
