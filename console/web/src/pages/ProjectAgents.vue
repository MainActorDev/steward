<script setup lang="ts">
/** Agents list (owner pick A1, sketch agents.js:216-225; screen contract §19.2; plan §6.4, §11.1 row 2): the project's
 *  versioned agents, last change first (the server's order), from the `versioned` field of the agents answer (the
 *  shell's nav check reads the same query). States: loading (4-row skeleton), error (problem block + Retry; a
 *  first-load 503 shows its "Retry after 2 s"), empty (admin / member), the 503 "database busy" callout over the last
 *  list (§19.13 item 8), and the member note. */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, RouterLink } from 'vue-router';
import { Plus, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import CreateVersionDialog from '@/components/CreateVersionDialog.vue';
import { fetchAgents, keys } from '@/api/queries';
import type { Me, VersionedAgent } from '@/api/types';
import { busyOver, capList, vLabel } from '@/agents';
import { personName } from '@/approvals';
import { rel } from '@/format';
import { useNow } from '@/lib/now';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
const q = useQuery({ queryKey: computed(() => keys.agents(pid.value)), queryFn: () => fetchAgents(pid.value) });
const list = computed<VersionedAgent[]>(() => q.data.value?.versioned ?? []);
const busy = computed(() => busyOver(q.data.value, q.error.value));
const base = computed(() => `/p/${encodeURIComponent(pid.value)}/agents`);
const agentHref = (a: string): string => `${base.value}/${encodeURIComponent(a)}`;
const versionHref = (a: string, v: number): string => `${agentHref(a)}/versions/${v}`;
const DOCS = 'https://github.com/MainActorDev/steward/blob/main/docs/console.md#agent-versions';
// "+ Create version" (admin): the first-version form with an Agent id field (§19.2, §19.7a)
const creating = ref(false);
const existing = computed<ReadonlySet<string>>(() => new Set(list.value.map((a) => a.agentId)));
const onCreated = (agentId: string): void => { void router.push(`${agentHref(agentId)}?tab=versions`); };
</script>

<template>
  <PageHeader>
    Agents
    <template #sub><span class="muted">Versioned prompts and configs; apps load one through an alias</span></template>
    <template v-if="isAdmin && list.length" #actions><Button data-create-version @click="creating = true"><Plus class="ic" :size="14" aria-hidden="true" />Create version</Button></template>
  </PageHeader>
  <MemberNote v-if="!isAdmin">Admins create versions and move aliases.</MemberNote>
  <div v-if="busy" class="callout callout-warning" role="status" data-ag-busy>
    <TriangleAlert class="ic" :size="16" aria-hidden="true" />
    <div><strong>The database is busy ({{ busy.status }} {{ busy.code }})</strong><p>Showing the list from {{ rel(new Date(q.dataUpdatedAt.value).toISOString(), Math.max(local, q.dataUpdatedAt.value)).text }}. The Console retries by itself; creating versions and moving aliases may fail until it recovers.</p></div>
  </div>

  <SkeletonRows v-if="q.isPending.value" :rows="4" :cols="4" />
  <ProblemBlock v-else-if="!q.data.value" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load agents" />
  <EmptyState v-else-if="!list.length" title="No agents yet">
    An app loads a version through an alias with <span class="mono">agentLoader({ agentId, alias })</span>; see <a class="link link-inline" :href="DOCS" rel="noreferrer" data-docs>docs/console.md, Agent versions</a>.
    <template v-if="isAdmin" #actions><Button data-create-version @click="creating = true"><Plus class="ic" :size="14" aria-hidden="true" />Create version</Button></template>
    <template v-else #actions><span class="muted small">Ask an admin to create one.</span></template>
  </EmptyState>
  <Table v-else class="tbl-click ag-list" data-table="agents">
    <caption class="sr-only">Agents, last change first</caption>
    <thead><tr><th scope="col">Agent</th><th scope="col">Aliases</th><th scope="col" class="num">Latest</th><th scope="col">Last change</th></tr></thead>
    <tbody>
      <tr v-for="a in list" :key="a.agentId" tabindex="0" :data-agent="a.agentId" @click="router.push(agentHref(a.agentId))" @keydown.enter.self="router.push(agentHref(a.agentId))">
        <td class="c-name"><RouterLink class="link mono trunc" :to="agentHref(a.agentId)" :title="a.agentId" @click.stop>{{ a.agentId }}</RouterLink></td>
        <td class="ag-c-al">
          <span v-if="a.aliases.length" class="ag-pills">
            <RouterLink v-for="x in capList(a.aliases, 3).shown" :key="x.alias" class="ag-alias" :to="versionHref(a.agentId, x.version)" :title="`${x.alias} points at ${vLabel(x.version)}`" data-alias @click.stop>
              <span class="mono">{{ x.alias }}</span><span aria-hidden="true">→</span><span class="mono">{{ vLabel(x.version) }}</span>
            </RouterLink>
            <span v-if="capList(a.aliases, 3).more" class="muted small" :title="capList(a.aliases, 3).rest.map((x) => `${x.alias} → ${vLabel(x.version)}`).join(', ')">+{{ capList(a.aliases, 3).more }}</span>
          </span>
          <span v-else class="muted small">no aliases</span>
        </td>
        <td class="num mono">{{ a.latestVersion !== null ? vLabel(a.latestVersion) : '—' }}</td>
        <td class="ag-c-when"><span class="trunc" :title="[rel(a.lastChangeAt, local).title, a.lastChangeBy].filter(Boolean).join(' · ')" data-last-change>{{ rel(a.lastChangeAt, local).text }}<template v-if="a.lastChangeBy"> · {{ personName(a.lastChangeBy) }}</template></span></td>
      </tr>
    </tbody>
  </Table>
  <CreateVersionDialog v-if="isAdmin && creating" v-model:open="creating" :pid="pid" :mode="{ kind: 'first', existing }" @created="onCreated" />
</template>
