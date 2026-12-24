<script setup lang="ts">
/** The agent page (owner pick A1, sketch agents.js:227-269; screen contract §19.3, §19.4, §19.8, §19.9): crumbs, the
 *  header (latest version, agent age, "Runs of this agent"), the member note, then the tabs Versions · Aliases ·
 *  History (`?tab=`, shareable; History takes `&alias=`, else the first alias). Versions: newest first, 50 per page
 *  with "Load more" (the server's `before` keyset) and the total from `total`, never the page length; E1 "Last run"
 *  per version. Aliases: "Move" per row and "+ New alias" (admin; their dialogs). States: loading, error, the 503
 *  callout over the kept answer, and the unknown agent (404 AGENT_NOT_FOUND). */
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ChevronRight, Plus, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import CreateVersionDialog from '@/components/CreateVersionDialog.vue';
import MoveAliasDialog from '@/components/MoveAliasDialog.vue';
import NewAliasDialog from '@/components/NewAliasDialog.vue';
import { ApiProblem } from '@/api/client';
import { fetchAgent, keys } from '@/api/queries';
import type { AgentAlias, AgentVersionRow, Me } from '@/api/types';
import { busyOver, capList, historyAlias, lastCreated, lastRunText, tabOf, vLabel, type AgentTab } from '@/agents';
import { personName } from '@/approvals';
import { bytes, num, rel } from '@/format';
import { useNow } from '@/lib/now';
import AliasHistory from '@/components/AliasHistory.vue';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import EvalLastCell from '@/components/EvalLastCell.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
const agentId = computed(() => String(route.params['agentId']));
const tab = computed<AgentTab>(() => tabOf(route.query['tab']));

const q = useQuery({ queryKey: computed(() => keys.agent(pid.value, agentId.value, null)), queryFn: () => fetchAgent(pid.value, agentId.value, null) });
const a = computed(() => q.data.value ?? null);
const busy = computed(() => busyOver(q.data.value, q.error.value));
const notFound = computed(() => !a.value && q.error.value instanceof ApiProblem && q.error.value.status === 404);

// later version pages append below page 1 (a refetch of page 1 starts over)
const more = ref<AgentVersionRow[]>([]);
const next = ref<string | null>(null);
const loadingMore = ref(false);
const moreError = ref<unknown>(null);
watch(() => q.data.value, (d) => { more.value = []; next.value = d?.next ?? null; moreError.value = null; }, { immediate: true });
const versions = computed<AgentVersionRow[]>(() => { const seen = new Set<number>(); return [...(a.value?.versions ?? []), ...more.value].filter((v) => (seen.has(v.version) ? false : (seen.add(v.version), true))); });
async function loadMore(): Promise<void> {
  if (!next.value || loadingMore.value) return;
  loadingMore.value = true; moreError.value = null;
  try { const p = await fetchAgent(pid.value, agentId.value, next.value); more.value = [...more.value, ...p.versions]; next.value = p.next; } catch (err) { moreError.value = err; } finally { loadingMore.value = false; }
}

const listHref = computed(() => `/p/${encodeURIComponent(pid.value)}/agents`);
const base = computed(() => `${listHref.value}/${encodeURIComponent(agentId.value)}`);
const tabHref = (k: AgentTab): string => `${base.value}?tab=${k}`;
const versionHref = (v: number): string => `${base.value}/versions/${v}`;
const runsHref = computed(() => `/p/${encodeURIComponent(pid.value)}/runs?agent=${encodeURIComponent(agentId.value)}`);
const histAlias = computed(() => historyAlias(route.query['alias'], a.value?.aliases ?? []));
const who = (at: string, by: string): { text: string; title: string } => {
  const r = rel(at, local.value);
  return { text: `${r.text} · ${personName(by)}`, title: [r.title, by].filter(Boolean).join(' · ') };
};
const lastRun = (v: AgentVersionRow) => lastRunText(v.lastRunAt, a.value?.spanRetentionDays ?? 0, local.value);
// "+ Create version" (admin), prefilled from the latest version (§19.3, §19.7a); the new row is highlighted (§19.3 "created")
const creating = ref(false);
const isNew = (v: number): boolean => lastCreated.value?.pid === pid.value && lastCreated.value.agentId === agentId.value && lastCreated.value.version === v;
const onCreated = (): void => { if (tab.value !== 'versions') void router.push(tabHref('versions')); };
onBeforeUnmount(() => { lastCreated.value = null; });
// "Move" on an alias row and "+ New alias" (admin; §19.4, §19.7b, §19.7c)
const moving = ref<AgentAlias | null>(null);
const movingOpen = computed({ get: () => moving.value !== null, set: (v: boolean) => { if (!v) moving.value = null; } });
const newAlias = ref(false);
</script>

<template>
  <template v-if="notFound">
    <PageHeader>
      <template #crumbs><RouterLink :to="listHref">Agents</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono">{{ agentId }}</span></template>
      Not found
    </PageHeader>
    <EmptyState :title="`No agent ${agentId} in this project`">
      Agent ids are case-sensitive; check the link.
      <template #actions><RouterLink class="btn btn-secondary" :to="listHref" data-back>Back to agents</RouterLink></template>
    </EmptyState>
  </template>
  <template v-else>
    <PageHeader>
      <template #crumbs><RouterLink :to="listHref">Agents</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono">{{ agentId }}</span></template>
      <span class="mono trunc" :title="agentId">{{ agentId }}</span>
      <template v-if="a" #sub><span class="muted">Latest {{ a.latestVersion !== null ? vLabel(a.latestVersion) : '—' }} · agent created <span :title="rel(a.createdAt, local).title ?? undefined">{{ rel(a.createdAt, local).text }}</span></span> <RouterLink class="link small" :to="runsHref" data-runs-of-agent>Runs of this agent</RouterLink></template>
      <template v-if="a && isAdmin && a.latestVersion !== null" #actions><Button data-create-version @click="creating = true"><Plus class="ic" :size="14" aria-hidden="true" />Create version</Button></template>
    </PageHeader>
    <template v-if="q.isPending.value">
      <SkeletonBlock :lines="3" />
      <div class="a-gap" />
      <SkeletonRows :rows="6" :cols="5" />
    </template>
    <ProblemBlock v-else-if="!a" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load this agent" />
    <template v-else>
      <MemberNote v-if="!isAdmin">Admins create versions and move aliases.</MemberNote>
      <div v-if="busy" class="callout callout-warning" role="status" data-ag-busy>
        <TriangleAlert class="ic" :size="16" aria-hidden="true" />
        <div><strong>The database is busy ({{ busy.status }} {{ busy.code }})</strong><p>Showing the list from {{ rel(new Date(q.dataUpdatedAt.value).toISOString(), Math.max(local, q.dataUpdatedAt.value)).text }}. The Console retries by itself; creating versions and moving aliases may fail until it recovers.</p></div>
      </div>

      <div class="tabs ag-tabs" role="tablist" aria-label="Agent">
        <RouterLink id="ag-t-versions" role="tab" class="tab" :aria-selected="tab === 'versions'" aria-controls="ag-panel" :to="tabHref('versions')" data-tab="versions">Versions <span class="muted">{{ num(a.total) }}</span></RouterLink>
        <RouterLink id="ag-t-aliases" role="tab" class="tab" :aria-selected="tab === 'aliases'" aria-controls="ag-panel" :to="tabHref('aliases')" data-tab="aliases">Aliases <span class="muted">{{ num(a.aliases.length) }}</span></RouterLink>
        <RouterLink id="ag-t-history" role="tab" class="tab" :aria-selected="tab === 'history'" aria-controls="ag-panel" :to="tabHref('history')" data-tab="history">History</RouterLink>
      </div>
      <div id="ag-panel" role="tabpanel" :aria-labelledby="`ag-t-${tab}`" class="ag-panel">
        <template v-if="tab === 'versions'">
          <Table class="tbl-click ag-vers" data-table="versions">
            <caption class="sr-only">Versions of {{ a.agentId }}, newest first</caption>
            <thead><tr><th scope="col">Version</th><th scope="col">Note</th><th scope="col">Aliases</th><th scope="col" class="ev-extra">Last eval</th><th scope="col">Created</th><th scope="col">Last run</th><th scope="col" class="num">Size</th></tr></thead>
            <tbody>
              <tr v-for="v in versions" :key="v.version" tabindex="0" :data-version="v.version" :class="{ 'ag-new': isNew(v.version) }" :aria-selected="isNew(v.version) ? 'true' : undefined" @click="router.push(versionHref(v.version))" @keydown.enter.self="router.push(versionHref(v.version))">
                <td class="ag-c-v"><RouterLink class="link mono" :to="versionHref(v.version)" @click.stop>{{ vLabel(v.version) }}</RouterLink></td>
                <td class="ag-c-note"><span v-if="v.note" class="trunc" :title="v.note">{{ v.note }}</span><span v-else class="muted">—</span></td>
                <td class="ag-c-al"><span v-for="x in capList(v.aliases, 2).shown" :key="x" class="ag-alias ag-alias-s mono" data-alias>{{ x }}</span><span v-if="capList(v.aliases, 2).more" class="muted small" :title="capList(v.aliases, 2).rest.join(', ')"> +{{ capList(v.aliases, 2).more }}</span></td>
                <td class="ev-c-e8 ev-extra"><EvalLastCell :pid="pid" :evals="v.lastEvals" /></td>
                <td class="ag-c-when"><span class="trunc" :title="who(v.createdAt, v.createdBy).title" data-created>{{ who(v.createdAt, v.createdBy).text }}</span></td>
                <td class="ag-c-run"><span class="trunc" :class="{ muted: lastRun(v).muted }" :title="lastRun(v).title ?? undefined" data-last-run>{{ lastRun(v).text }}</span></td>
                <td class="num">{{ bytes(v.bytes) }}</td>
              </tr>
            </tbody>
          </Table>
          <ProblemBlock v-if="moreError" :error="moreError" :retry="loadMore" />
          <div class="pager">
            <span class="muted small" data-ver-count>{{ num(versions.length) }} of {{ num(a.total) }} · newest first</span>
            <button v-if="next" type="button" class="btn btn-secondary btn-sm" :disabled="loadingMore" :aria-busy="loadingMore || undefined" data-ver-more @click="loadMore">Load more</button>
          </div>
        </template>
        <template v-else-if="tab === 'aliases'">
          <EmptyState v-if="!a.aliases.length" title="No aliases yet">Point one at a version to let apps load it.<template v-if="isAdmin" #actions><Button variant="secondary" size="sm" data-new-alias @click="newAlias = true"><Plus class="ic" :size="14" aria-hidden="true" />New alias</Button></template></EmptyState>
          <template v-else>
            <Table class="ag-al" data-table="aliases">
              <caption class="sr-only">Aliases of {{ a.agentId }}</caption>
              <thead><tr><th scope="col">Alias</th><th scope="col">Version</th><th scope="col">Moved</th><th scope="col"><span class="sr-only">Actions</span></th></tr></thead>
              <tbody>
                <tr v-for="x in a.aliases" :key="x.alias" :data-alias-row="x.alias">
                  <td class="mono">{{ x.alias }}</td>
                  <td><RouterLink class="link mono" :to="versionHref(x.version)">{{ vLabel(x.version) }}</RouterLink></td>
                  <td class="ag-c-when"><span class="trunc" :title="who(x.movedAt, x.movedBy).title" data-moved>{{ who(x.movedAt, x.movedBy).text }}</span></td>
                  <td class="c-act"><span class="row-gap ag-al-act"><Button v-if="isAdmin" variant="secondary" size="sm" :data-move="x.alias" @click="moving = x">Move</Button><RouterLink class="link small" :to="`${base}?tab=history&alias=${encodeURIComponent(x.alias)}`" data-history-link>History</RouterLink></span></td>
                </tr>
              </tbody>
            </Table>
            <div v-if="isAdmin" class="row-gap ag-al-foot"><Button variant="ghost" size="sm" data-new-alias @click="newAlias = true"><Plus class="ic" :size="14" aria-hidden="true" />New alias</Button><span class="muted small" data-alias-count>{{ a.aliases.length }} of 20 aliases</span></div>
          </template>
        </template>
        <AliasHistory v-else :pid="pid" :agent-id="a.agentId" :aliases="a.aliases" :alias="histAlias" />
      </div>
      <CreateVersionDialog v-if="isAdmin && creating && a.latestVersion !== null" v-model:open="creating" :pid="pid" :mode="{ kind: 'next', agentId: a.agentId, fromVersion: a.latestVersion }" @created="onCreated" />
      <MoveAliasDialog v-if="isAdmin && moving && a.latestVersion !== null" :key="moving.alias" v-model:open="movingOpen" :pid="pid" :agent-id="a.agentId" :alias="moving" :latest="a.latestVersion" />
      <NewAliasDialog v-if="isAdmin && newAlias && a.latestVersion !== null" v-model:open="newAlias" :pid="pid" :agent-id="a.agentId" :aliases="a.aliases.map((y) => y.alias)" :versions="versions" :latest="a.latestVersion" />
    </template>
  </template>
</template>
