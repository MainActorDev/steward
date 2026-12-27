<script setup lang="ts">
/** The Runs filters (sketch blocks.js:58-68): search over run, agent and session ids, the status chips Error /
 *  Abandoned / Aborted / OK, the agent select (a native `<select>`: P14, no style injection; its list comes from the
 *  data, `GET …/agents`), and "Clear all" while any filter is on. 7.3 (agents.js:134-144, contract §19.10): once an
 *  agent is chosen, a version select ("All versions", the agent's six newest, the URL's version if older, "Fallback
 *  config"); choosing another agent clears it. Every change goes to the URL (contract §0). steward serve S5 (contract
 *  §22.2, sketch serve.js `?v10=a`): a caller select after the Agent (and Version) select: "Any caller" and the project's
 *  serve keys in the keys table's order, a revoked one " · revoked" (its runs stay findable). */
import { computed, ref, watch } from 'vue';
import { ChevronDown, Search } from '@lucide/vue';
import type { RunFilters } from '@/api/queries';
import type { KeyRow, VersionedAgent } from '@/api/types';
import { runVersion, versionFilterOptions } from '@/agents';
import { mid, midText } from '@/format';

// `callersKnown`: the project's keys are loaded, so an id not among them can be called unknown (review S5 L4)
const props = withDefaults(defineProps<{ filters: RunFilters; agents: string[]; versioned?: VersionedAgent[]; callers?: Pick<KeyRow, 'id' | 'label' | 'revokedAt'>[]; callersKnown?: boolean }>(), { versioned: () => [], callers: () => [], callersKnown: true });
const emit = defineEmits<{ change: [f: RunFilters] }>();
const OPTS: [string, string][] = [['error', 'Error'], ['abandoned', 'Abandoned'], ['aborted', 'Aborted'], ['ok', 'OK']];
const q = ref(props.filters.q);
watch(() => props.filters.q, (v) => { q.value = v; });
const any = computed(() => props.filters.status.length > 0 || props.filters.agent !== '' || props.filters.ver !== '' || props.filters.q !== '' || props.filters.caller !== '');
// the project's serve keys, plus the URL's caller if it is not one of them (a stale link): "Unknown key 7c1e…a9f2", or
// "Key 7c1e…a9f2" while the keys are not known, never the raw id (review S5 L4)
const callerOpts = computed(() => {
  // a label too long for the select (220 px: about 26 characters) is cut in the middle, the end kept (review S5 M1); the
  // option's name and the select's title keep the whole label
  const o = props.callers.map((k) => { const sfx = k.revokedAt ? ' · revoked' : ''; return { id: k.id, text: `${midText(k.label, 26 - sfx.length)}${sfx}`, full: `${k.label}${sfx}` }; });
  const c = props.filters.caller;
  return c && !o.some((x) => x.id === c) ? [...o, { id: c, text: `${props.callersKnown ? 'Unknown key' : 'Key'} ${mid(c, 4)}`, full: `${props.callersKnown ? 'Unknown key' : 'Key'} ${c}` }] : o;
});
const set = (patch: Partial<RunFilters>): void => emit('change', { ...props.filters, ...patch });
const toggle = (v: string): void => set({ status: props.filters.status.includes(v) ? props.filters.status.filter((x) => x !== v) : [...props.filters.status, v] });
const commitQ = (): void => { const v = q.value.trim(); if (v !== props.filters.q) set({ q: v }); };
// the agent list from the data, plus the filtered agent if it is not in the list (a stale link)
const options = computed(() => (props.filters.agent && !props.agents.includes(props.filters.agent) ? [...props.agents, props.filters.agent] : props.agents));
const versions = computed(() => versionFilterOptions(props.versioned.find((a) => a.agentId === props.filters.agent)?.latestVersion ?? null, props.filters.ver));
const vText = (v: string): string => { const r = runVersion(v); return r.kind === 'number' ? `v${r.n}` : v; };
</script>

<template>
  <div class="filters" role="group" aria-label="Filters" data-filters>
    <label class="search"><Search class="ic" :size="14" aria-hidden="true" /><input v-model="q" type="search" placeholder="Run, agent or session id" aria-label="Search runs" maxlength="128" data-filter-q @change="commitQ" @keydown.enter.prevent="commitQ"></label>
    <button v-for="[v, l] in OPTS" :key="v" type="button" class="chip" :aria-pressed="filters.status.includes(v)" :data-chip="v" @click="toggle(v)">{{ l }}</button>
    <label class="select-wrap"><span class="sr">Agent</span><select aria-label="Agent" :value="filters.agent" data-filter-agent @change="set({ agent: ($event.target as HTMLSelectElement).value, ver: '' })"><option value="">All agents</option><option v-for="a in options" :key="a" :value="a">{{ a }}</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></label>
    <label v-if="filters.agent" class="select-wrap ag-ver-f"><span class="sr">Version</span><select aria-label="Version" :value="filters.ver" data-filter-ver @change="set({ ver: ($event.target as HTMLSelectElement).value })"><option value="">All versions</option><option v-for="v in versions" :key="v" :value="v">{{ vText(v) }}</option><option value="fallback">Fallback config</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></label>
    <label class="select-wrap sv-caller-f"><span class="sr">Caller</span><select aria-label="Caller" :value="filters.caller" :title="callerOpts.find((c) => c.id === filters.caller)?.full" data-filter-caller @change="set({ caller: ($event.target as HTMLSelectElement).value })"><option value="">Any caller</option><option v-for="c in callerOpts" :key="c.id" :value="c.id" :aria-label="c.full !== c.text ? c.full : undefined">{{ c.text }}</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></label>
    <!-- 8.3 (S9): the page's "Include eval runs" chip and its hidden count, at the end of the chips (evals.js:382) -->
    <slot />
    <button v-if="any" type="button" class="btn btn-ghost btn-sm" data-action="filter-clear" @click="emit('change', { status: [], agent: '', ver: '', q: '', caller: '' })">Clear all</button>
  </div>
</template>
