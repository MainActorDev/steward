<script setup lang="ts">
/** The Runs filters (sketch blocks.js:58-68): search over run, agent and session ids, the status chips Error /
 *  Abandoned / Aborted / OK, the agent select (a native `<select>`: P14, no style injection; its list comes from the
 *  data, `GET …/agents`), and "Clear all" while any filter is on. Every change goes to the URL (contract §0). */
import { computed, ref, watch } from 'vue';
import { ChevronDown, Search } from '@lucide/vue';
import type { RunFilters } from '@/api/queries';

const props = defineProps<{ filters: RunFilters; agents: string[] }>();
const emit = defineEmits<{ change: [f: RunFilters] }>();
const OPTS: [string, string][] = [['error', 'Error'], ['abandoned', 'Abandoned'], ['aborted', 'Aborted'], ['ok', 'OK']];
const q = ref(props.filters.q);
watch(() => props.filters.q, (v) => { q.value = v; });
const any = computed(() => props.filters.status.length > 0 || props.filters.agent !== '' || props.filters.q !== '');
const set = (patch: Partial<RunFilters>): void => emit('change', { ...props.filters, ...patch });
const toggle = (v: string): void => set({ status: props.filters.status.includes(v) ? props.filters.status.filter((x) => x !== v) : [...props.filters.status, v] });
const commitQ = (): void => { const v = q.value.trim(); if (v !== props.filters.q) set({ q: v }); };
// the agent list from the data, plus the filtered agent if it is not in the list (a stale link)
const options = computed(() => (props.filters.agent && !props.agents.includes(props.filters.agent) ? [...props.agents, props.filters.agent] : props.agents));
</script>

<template>
  <div class="filters" role="group" aria-label="Filters" data-filters>
    <label class="search"><Search class="ic" :size="14" aria-hidden="true" /><input v-model="q" type="search" placeholder="Run, agent or session id" aria-label="Search runs" maxlength="128" data-filter-q @change="commitQ" @keydown.enter.prevent="commitQ"></label>
    <button v-for="[v, l] in OPTS" :key="v" type="button" class="chip" :aria-pressed="filters.status.includes(v)" :data-chip="v" @click="toggle(v)">{{ l }}</button>
    <label class="select-wrap"><span class="sr">Agent</span><select aria-label="Agent" :value="filters.agent" data-filter-agent @change="set({ agent: ($event.target as HTMLSelectElement).value })"><option value="">All agents</option><option v-for="a in options" :key="a" :value="a">{{ a }}</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></label>
    <button v-if="any" type="button" class="btn btn-ghost btn-sm" data-action="filter-clear" @click="emit('change', { status: [], agent: '', q: '' })">Clear all</button>
  </div>
</template>
