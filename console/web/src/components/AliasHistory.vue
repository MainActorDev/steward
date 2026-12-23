<script setup lang="ts">
/** The History tab (owner pick A1, sketch agents.js:242-248, :264; screen contract §19.8): a chip per alias (the
 *  current one `aria-current`), then that alias's moves, newest first, by cursor page. The first move reads
 *  "created → v1"; a move to an EARLIER version the alias held before (§19.6; F5: the server flags any version held
 *  before, forward moves too, so the build also asks `to < from`) carries the neutral "moved back" pill, from the server's
 *  per-row `movedBack` (so it holds across pages). No alias: the "No moves yet" line. */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import { Table } from '@/components/ui/table';
import { fetchAliasMoves, keys } from '@/api/queries';
import type { AgentAlias, AliasMove } from '@/api/types';
import { vLabel } from '@/agents';
import { personName } from '@/approvals';
import { num, rel } from '@/format';
import { useNow } from '@/lib/now';
import ProblemBlock from './ProblemBlock.vue';
import SkeletonRows from './SkeletonRows.vue';

const props = defineProps<{ pid: string; agentId: string; aliases: AgentAlias[]; alias: string | null }>();
const local = useNow();
const base = computed(() => `/p/${encodeURIComponent(props.pid)}/agents/${encodeURIComponent(props.agentId)}`);
const versionHref = (v: number): string => `${base.value}/versions/${v}`;
const aliasHref = (a: string): string => `${base.value}?tab=history&alias=${encodeURIComponent(a)}`;

const q = useQuery({
  queryKey: computed(() => keys.aliasMoves(props.pid, props.agentId, props.alias ?? '', null)),
  queryFn: () => fetchAliasMoves(props.pid, props.agentId, props.alias!, null),
  enabled: computed(() => props.alias !== null),
});
const more = ref<AliasMove[]>([]);
const next = ref<string | null>(null);
const loadingMore = ref(false);
const moreError = ref<unknown>(null);
watch(() => q.data.value, (d) => { more.value = []; next.value = d?.next ?? null; moreError.value = null; }, { immediate: true });
const moves = computed<AliasMove[]>(() => { const seen = new Set<string>(); return [...(q.data.value?.moves ?? []), ...more.value].filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true))); });
/** every move of the alias (the answer's `total`, 7.2), not the loaded page length (7.3 D6 closed) */
const total = computed(() => q.data.value?.total ?? moves.value.length);
async function loadMore(): Promise<void> {
  if (!next.value || loadingMore.value || !props.alias) return;
  loadingMore.value = true; moreError.value = null;
  try { const p = await fetchAliasMoves(props.pid, props.agentId, props.alias, next.value); more.value = [...more.value, ...p.moves]; next.value = p.next; } catch (err) { moreError.value = err; } finally { loadingMore.value = false; }
}
</script>

<template>
  <p v-if="!alias" class="muted small ag-none" data-hist-empty>No moves yet. Each move of an alias is kept here for as long as the agent exists.</p>
  <template v-else>
    <div class="row-gap ag-hist-pick" role="group" aria-label="Alias">
      <RouterLink v-for="x in aliases" :key="x.alias" class="chip" :to="aliasHref(x.alias)" :aria-current="x.alias === alias ? 'true' : undefined" :data-hist-alias="x.alias">{{ x.alias }}</RouterLink>
    </div>
    <SkeletonRows v-if="q.isPending.value" :rows="3" :cols="3" />
    <ProblemBlock v-else-if="!q.data.value" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load this agent" />
    <p v-else-if="!moves.length" class="muted small ag-none" data-hist-empty>No moves yet. Each move of an alias is kept here for as long as the agent exists.</p>
    <template v-else>
      <Table class="ag-hist" data-table="alias-moves">
        <caption class="sr-only">Moves of {{ alias }}, newest first</caption>
        <thead><tr><th scope="col">Move</th><th scope="col">By</th><th scope="col">When</th></tr></thead>
        <tbody>
          <tr v-for="m in moves" :key="m.id" :data-move="m.id">
            <td class="ag-c-move"><span class="mono">{{ m.from === null ? 'created' : vLabel(m.from) }} → <RouterLink class="link" :to="versionHref(m.to)">{{ vLabel(m.to) }}</RouterLink></span><span v-if="m.movedBack && m.from !== null && m.to < m.from" class="pill pill-neutral ag-back" data-moved-back>moved back</span></td>
            <td><span class="trunc" :title="m.by">{{ personName(m.by) }}</span></td>
            <td :title="rel(m.at, local).title ?? undefined">{{ rel(m.at, local).text }}</td>
          </tr>
        </tbody>
      </Table>
      <ProblemBlock v-if="moreError" :error="moreError" :retry="loadMore" />
      <div class="pager">
        <span class="muted small" data-hist-count>{{ num(total) }} {{ total === 1 ? 'move' : 'moves' }} · newest first</span>
        <button v-if="next" type="button" class="btn btn-secondary btn-sm" :disabled="loadingMore" :aria-busy="loadingMore || undefined" data-hist-more @click="loadMore">Load more</button>
      </div>
    </template>
  </template>
</template>
