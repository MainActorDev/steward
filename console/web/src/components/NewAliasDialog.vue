<script setup lang="ts">
/** New alias (owner pick A1, sketch agents.js:343-346; screen contract §19.7c): Alias name (mono, checked against the
 *  server's pattern), Version (newest first, the latest selected), "N of 20 aliases on <agent>.", and the primary that
 *  names it ("Create alias canary → v7"). It is the move route with `expectedVersion: null`. At 20 aliases (on open, or
 *  the server's 409 AGENT_LIMIT `aliasesPerAgent`): the "20 aliases reached" callout, the name field invalid, the
 *  primary disabled. */
import { computed, ref } from 'vue';
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { ChevronDown, CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem } from '@/api/client';
import { keys, moveAlias } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { AgentVersionRow } from '@/api/types';
import { ALIAS_RE, ALIASES_MAX, noteCut, vLabel } from '@/agents';
import AppDialog from './AppDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ pid: string; agentId: string; aliases: string[]; versions: AgentVersionRow[]; latest: number }>();
const qc = useQueryClient();
const name = ref('');
const version = ref(props.latest);
const full = ref(props.aliases.length >= ALIASES_MAX);
const count = computed(() => (full.value ? ALIASES_MAX : props.aliases.length));
const fieldError = ref<string | null>(null);
const failure = ref<{ title: string; text: string; code: string } | null>(null);
const options = computed(() => {
  const list = props.versions.map((v) => ({ version: v.version, note: v.note }));
  if (!list.some((x) => x.version === props.latest)) list.push({ version: props.latest, note: null });
  return list.sort((a, b) => b.version - a.version);
});
const shown = computed(() => name.value || 'canary');

const create = useMutation({
  mutationFn: () => moveAlias(props.pid, props.agentId, name.value, version.value, null),
  onSuccess: async () => {
    open.value = false;
    toast('Alias created');
    await qc.invalidateQueries({ predicate: (x) => ['agent', 'agents', 'alias-moves', 'agent-version'].includes(String(x.queryKey[0])) && x.queryKey[1] === props.pid });
  },
  onError: (err) => {
    const p = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' });
    if (p.code === 'AGENT_LIMIT' && p.body['cap'] === 'aliasesPerAgent') { full.value = true; failure.value = null; return; }
    if (p.code === 'ALIAS_MOVED') { fieldError.value = `${name.value} was just created by someone else. Close this and use Move on its row.`; return; }
    const t = problemText(p);
    failure.value = { title: t.title, text: [p.detail, t.fix].filter(Boolean).join(' '), code: p.status ? `${p.status} ${p.code}` : p.code };
  },
});
function submit(): void {
  if (create.isPending.value || full.value) return;
  failure.value = null;
  if (!ALIAS_RE.test(name.value)) { fieldError.value = 'Use a lowercase letter first, then letters, digits or dashes; up to 32.'; return; }
  if (props.aliases.includes(name.value)) { fieldError.value = `${name.value} already exists. Use Move on its row instead.`; return; }
  fieldError.value = null;
  create.mutate();
}
</script>

<template>
  <AppDialog v-model:open="open" title="New alias">
    <form id="ag-a-form" novalidate @submit.prevent="submit">
      <div v-if="full" class="callout callout-danger" role="alert" data-alias-limit>
        <CircleX class="ic" :size="16" aria-hidden="true" />
        <div><strong>20 aliases reached</strong><p>{{ agentId }} already has 20 aliases, the limit per agent. Move an existing alias instead. <span class="mono small">AGENT_LIMIT</span></p></div>
      </div>
      <div v-if="failure" class="callout callout-danger" role="alert" data-alias-error>
        <CircleX class="ic" :size="16" aria-hidden="true" />
        <div><strong>{{ failure.title }}</strong><p>{{ failure.text }} <span class="mono small">{{ failure.code }}</span></p></div>
      </div>
      <div class="field">
        <label for="ag-a-n">Alias name</label>
        <input id="ag-a-n" v-model="name" class="mono" placeholder="canary" autocomplete="off" spellcheck="false" :aria-invalid="full || fieldError ? 'true' : undefined" :aria-describedby="fieldError ? 'ag-a-n-m ag-a-n-h' : 'ag-a-n-h'">
        <p v-if="fieldError" id="ag-a-n-m" class="field-msg" data-alias-field-error><CircleX class="ic" :size="12" aria-hidden="true" />{{ fieldError }}</p>
        <p id="ag-a-n-h" class="field-hint">Starts with a lowercase letter; letters, digits and dashes; up to 32. An app loads it with <span class="mono">alias: '{{ shown }}'</span>.</p>
      </div>
      <div class="field">
        <label for="ag-a-v">Version</label>
        <span class="select-wrap"><select id="ag-a-v" v-model.number="version" data-alias-version>
          <option v-for="o in options" :key="o.version" :value="o.version">{{ vLabel(o.version) }}{{ o.note ? ` · ${noteCut(o.note)}` : '' }}</option>
        </select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></span>
      </div>
      <p class="muted small" data-alias-dialog-count>{{ count }} of 20 aliases on {{ agentId }}.</p>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="ag-a-form" :disabled="full || create.isPending.value" :aria-busy="create.isPending.value || undefined" data-alias-ok>{{ create.isPending.value ? 'Creating…' : `Create alias ${shown} → ${vLabel(version)}` }}</Button>
    </template>
  </AppDialog>
</template>
