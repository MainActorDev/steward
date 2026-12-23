<script setup lang="ts">
/** Move an alias (owner pick A1, sketch agents.js:341-361; screen contract §19.7b, §19.13 items 3–4): "Now" (the
 *  version the person sees, sent as `expectedVersion`), "Move to" (every version newest first, the current one
 *  disabled, notes cut at 40 characters; older pages on demand), "What changes" from the two version reads (prompt
 *  lines from `lib/diff.ts`, then the field changes), "See the full diff", the refresh note, and a primary that names
 *  the move ("Move prod back to v6" when prod held v6 before and v6 is earlier). A 409 ALIAS_MOVED keeps the dialog
 *  open with the race notice and "Now" refreshed from `{ current, by, at }`; success closes it with the "Moved"
 *  toast and refreshes the page and its History. */
import { computed, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { RouterLink } from 'vue-router';
import { ChevronDown, CircleX, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem } from '@/api/client';
import { fetchAgent, fetchAgentVersion, keys, moveAlias } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { AgentAlias, AgentVersionRow } from '@/api/types';
import { defaultMoveTarget, isMoveBack, noteCut, vLabel } from '@/agents';
import { personName } from '@/approvals';
import { rel } from '@/format';
import { fieldChanges, lineDiff } from '@/lib/diff';
import { useNow } from '@/lib/now';
import AppDialog from './AppDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ pid: string; agentId: string; alias: AgentAlias; latest: number }>();
const qc = useQueryClient();
const local = useNow();

/** what the person sees as "Now" (refreshed by a race) */
const now = ref({ version: props.alias.version, movedAt: props.alias.movedAt, movedBy: props.alias.movedBy });
const target = ref(defaultMoveTarget(props.alias.version, props.latest));
const race = ref<{ version: number; by: string | null; at: string | null } | null>(null);
const failure = ref<{ title: string; text: string; code: string } | null>(null);

// every version, newest first: the agent's first page (the page's own cache) and older pages on demand
const aq = useQuery({ queryKey: computed(() => keys.agent(props.pid, props.agentId, null)), queryFn: () => fetchAgent(props.pid, props.agentId, null) });
const older = ref<AgentVersionRow[]>([]);
const next = ref<string | null>(null);
watch(() => aq.data.value, (d) => { if (!older.value.length) next.value = d?.next ?? null; }, { immediate: true });
const rows = computed(() => { const seen = new Set<number>(); return [...(aq.data.value?.versions ?? []), ...older.value].filter((v) => (seen.has(v.version) ? false : (seen.add(v.version), true))); });
const options = computed(() => {
  const list = rows.value.map((v) => ({ version: v.version, note: v.note }));
  for (const v of [now.value.version, target.value]) if (!list.some((x) => x.version === v)) list.push({ version: v, note: null });
  return list.sort((a, b) => b.version - a.version);
});
async function onPick(e: Event): Promise<void> {
  const t = e.target as HTMLSelectElement;
  if (t.value === 'more') {
    t.value = String(target.value);
    if (!next.value) return;
    try { const p = await fetchAgent(props.pid, props.agentId, next.value); older.value = [...older.value, ...p.versions]; next.value = p.next; } catch { /* the select keeps what it has */ }
    return;
  }
  target.value = Number(t.value);
}

const vRead = (v: () => number) => useQuery({ queryKey: computed(() => keys.agentVersion(props.pid, props.agentId, v())), queryFn: () => fetchAgentVersion(props.pid, props.agentId, v()), enabled: computed(() => open.value) });
const curQ = vRead(() => now.value.version);
const toQ = vRead(() => target.value);
const summary = computed(() => {
  const a = curQ.data.value, b = toQ.data.value;
  if (!a || !b) return null;
  return { prompt: lineDiff(a.config.systemPrompt, b.config.systemPrompt), fields: fieldChanges(a.config, b.config) };
});
const json = (v: unknown): string => JSON.stringify(v);
const back = computed(() => !!toQ.data.value && isMoveBack(props.alias.alias, now.value.version, target.value, toQ.data.value.aliasesHeldBefore));
const label = computed(() => (move.isPending.value ? 'Moving…' : `Move ${props.alias.alias}${back.value ? ' back' : ''} to ${vLabel(target.value)}`));
const diffHref = computed(() => `/p/${encodeURIComponent(props.pid)}/agents/${encodeURIComponent(props.agentId)}/versions/${target.value}?compare=${now.value.version}`);

const move = useMutation({
  mutationFn: () => moveAlias(props.pid, props.agentId, props.alias.alias, target.value, now.value.version),
  onSuccess: async () => {
    open.value = false;
    toast('Moved');
    await qc.invalidateQueries({ predicate: (x) => ['agent', 'agents', 'alias-moves', 'agent-version'].includes(String(x.queryKey[0])) && x.queryKey[1] === props.pid });
  },
  onError: async (err) => {
    const p = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' });
    if (p.code === 'ALIAS_MOVED' && typeof p.body['current'] === 'number') {
      const by = typeof p.body['by'] === 'string' ? p.body['by'] : null;
      const at = typeof p.body['at'] === 'string' ? p.body['at'] : null;
      race.value = { version: p.body['current'], by, at };
      failure.value = null;
      now.value = { version: p.body['current'], movedAt: at ?? now.value.movedAt, movedBy: by ?? now.value.movedBy };
      if (target.value === now.value.version) target.value = defaultMoveTarget(now.value.version, props.latest);
      await qc.invalidateQueries({ predicate: (x) => (x.queryKey[0] === 'agent' || x.queryKey[0] === 'agents' || x.queryKey[0] === 'alias-moves') && x.queryKey[1] === props.pid });
      return;
    }
    const t = problemText(p);
    race.value = null;
    failure.value = { title: t.title, text: [p.detail, t.fix].filter(Boolean).join(' '), code: p.status ? `${p.status} ${p.code}` : p.code };
  },
});
function submit(): void { if (!move.isPending.value && target.value !== now.value.version) move.mutate(); }
</script>

<template>
  <AppDialog v-model:open="open" :title="`Move ${alias.alias}`" wide>
    <div v-if="race" class="callout callout-warning" role="alert" data-move-race>
      <TriangleAlert class="ic" :size="16" aria-hidden="true" />
      <div><strong>{{ alias.alias }} was moved to {{ vLabel(race.version) }}<template v-if="race.by"> by {{ personName(race.by) }}</template><template v-if="race.at">{{ ' ' + rel(race.at, Math.max(local, Date.parse(race.at))).text }}</template></strong><p>Nothing changed from your side. The current version below is refreshed; check the target and confirm again. <span class="mono small">ALIAS_MOVED</span></p></div>
    </div>
    <div v-if="failure" class="callout callout-danger" role="alert" data-move-error>
      <CircleX class="ic" :size="16" aria-hidden="true" />
      <div><strong>{{ failure.title }}</strong><p>{{ failure.text }} <span class="mono small">{{ failure.code }}</span></p></div>
    </div>
    <dl class="kvs ag-m-kvs">
      <div class="kv"><dt>Alias</dt><dd class="mono">{{ alias.alias }}</dd></div>
      <div class="kv"><dt>Now</dt><dd data-move-now><span class="mono">{{ vLabel(now.version) }}</span> <span class="muted small" :title="now.movedBy">· moved {{ rel(now.movedAt, local).text }} by {{ personName(now.movedBy) }}</span></dd></div>
    </dl>
    <div class="field">
      <label for="ag-m-to">Move to</label>
      <span class="select-wrap"><select id="ag-m-to" :value="String(target)" data-move-to @change="onPick">
        <option v-for="o in options" :key="o.version" :value="String(o.version)" :disabled="o.version === now.version">{{ vLabel(o.version) }}{{ o.version === now.version ? ' (current)' : '' }}{{ o.note ? ` · ${noteCut(o.note)}` : '' }}</option>
        <option v-if="next" value="more">Older versions…</option>
      </select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></span>
    </div>
    <h2 class="h-sub ag-h3">What changes</h2>
    <ul v-if="summary" class="ag-what" data-move-what>
      <li v-if="summary.prompt.tooLarge">Prompt: too large to compare line by line</li>
      <li v-else>Prompt: <span class="ag-add">{{ summary.prompt.added }} {{ summary.prompt.added === 1 ? 'line' : 'lines' }} added</span>, <span class="ag-rem">{{ summary.prompt.removed }} removed</span></li>
      <li v-if="summary.fields.model">Model: <span class="mono">{{ summary.fields.model.from }}</span> → <span class="mono">{{ summary.fields.model.to }}</span></li>
      <li v-if="summary.fields.tools.added.length || summary.fields.tools.removed.length">Tools: <template v-for="t in summary.fields.tools.added" :key="`+${t}`"><span class="ag-add mono">+ {{ t }}</span>{{ ' ' }}</template><template v-for="t in summary.fields.tools.removed" :key="`-${t}`"><span class="ag-rem mono">− {{ t }}</span>{{ ' ' }}</template></li>
      <li v-if="summary.fields.params.length">Params: <template v-for="p in summary.fields.params" :key="p.key"><span v-if="p.kind === 'added'" class="ag-add mono">+ {{ p.key }}: {{ json(p.to) }}</span><span v-else-if="p.kind === 'removed'" class="ag-rem mono">− {{ p.key }}</span><span v-else class="mono">{{ p.key }}: {{ json(p.from) }} → {{ json(p.to) }}</span>{{ ' ' }}</template></li>
    </ul>
    <p v-else class="muted small" aria-busy="true">Comparing…</p>
    <p class="small"><RouterLink class="link" :to="diffHref" data-move-diff @click="open = false">See the full diff</RouterLink></p>
    <p class="muted small" data-move-note>Apps on <span class="mono">{{ alias.alias }}</span> pick up {{ vLabel(target) }} at their next refresh (within about a minute); running runs keep their version.</p>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="button" :disabled="move.isPending.value || target === now.version" :aria-busy="move.isPending.value || undefined" data-move-ok @click="submit">{{ label }}</Button>
    </template>
  </AppDialog>
</template>
