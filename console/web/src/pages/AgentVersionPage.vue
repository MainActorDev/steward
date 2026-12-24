<script setup lang="ts">
/** A version page (owner pick A1, sketch agents.js:272-293; screen contract §19.5, §19.6, §19.9, §19.11): the version
 *  read alone feeds it (a deep link needs no agent read): crumbs `Agents › support-bot › v7`, the header (title, the
 *  note or "No note"), the member note, the actions (admin "Create version from this", "Compare with…" from v2 on,
 *  "Runs on this version", E2 "Copy config as JSON" for everyone), the facts (E1 Last run), the prompt verbatim in a
 *  `<pre>`, the tools and the params. `?compare=<other>` turns it into the diff `<other> → this` (VersionDiff), whose
 *  pickers page through the agent's versions. Unknown version (or `?compare=`): "support-bot has no version 99 (latest
 *  is v7)"; unknown agent: "No agent ghost in this project". */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { ChevronRight, Copy } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { fetchAgent, fetchAgentVersion, keys } from '@/api/queries';
import type { AgentVersionResponse, Me } from '@/api/types';
import { capList, configJson, lastRunText, vLabel } from '@/agents';
import { personName } from '@/approvals';
import { bytes, num, rel } from '@/format';
import { useNow } from '@/lib/now';
import CreateVersionDialog from '@/components/CreateVersionDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import EvalLastCell from '@/components/EvalLastCell.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import VersionDiff from '@/components/VersionDiff.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
const agentId = computed(() => String(route.params['agentId']));
const VERSION_RE = /^[1-9][0-9]{0,6}$/;
const rawVersion = computed(() => String(route.params['version']));
const version = computed(() => (VERSION_RE.test(rawVersion.value) ? Number(rawVersion.value) : null));
const rawCompare = computed(() => (typeof route.query['compare'] === 'string' ? route.query['compare'] : null));
const compare = computed(() => (rawCompare.value !== null && VERSION_RE.test(rawCompare.value) ? Number(rawCompare.value) : null));

const vq = useQuery({ queryKey: computed(() => keys.agentVersion(pid.value, agentId.value, version.value ?? 0)), queryFn: () => fetchAgentVersion(pid.value, agentId.value, version.value!), enabled: computed(() => version.value !== null) });
const cq = useQuery({ queryKey: computed(() => keys.agentVersion(pid.value, agentId.value, compare.value ?? 0)), queryFn: () => fetchAgentVersion(pid.value, agentId.value, compare.value!), enabled: computed(() => compare.value !== null) });
const x = computed<AgentVersionResponse | null>(() => vq.data.value ?? null);
const comparing = computed(() => rawCompare.value !== null);

// the pickers' versions: the agent's pages, newest first, loaded on demand ("Older versions…")
const aq = useQuery({ queryKey: computed(() => keys.agent(pid.value, agentId.value, null)), queryFn: () => fetchAgent(pid.value, agentId.value, null), enabled: comparing });
const morePages = ref<number[]>([]);
const next = ref<string | null>(null);
watch(() => aq.data.value, (d) => { morePages.value = []; next.value = d?.next ?? null; }, { immediate: true });
const pickable = computed(() => [...(aq.data.value?.versions.map((v) => v.version) ?? []), ...morePages.value]);
async function loadMore(): Promise<void> {
  if (!next.value) return;
  try { const p = await fetchAgent(pid.value, agentId.value, next.value); morePages.value = [...morePages.value, ...p.versions.map((v) => v.version)]; next.value = p.next; } catch { /* the picker keeps what it has */ }
}

const listHref = computed(() => `/p/${encodeURIComponent(pid.value)}/agents`);
const agentHref = computed(() => `${listHref.value}/${encodeURIComponent(agentId.value)}`);
const vHref = (v: number): string => `${agentHref.value}/versions/${v}`;
const runsHref = computed(() => `/p/${encodeURIComponent(pid.value)}/runs?agent=${encodeURIComponent(agentId.value)}&ver=${version.value}`);
function pick(which: 'from' | 'to', v: number): void {
  const from = which === 'from' ? v : compare.value!;
  const to = which === 'to' ? v : version.value!;
  void router.push(`${vHref(to)}?compare=${from}`);
}

/** a 404 from either read: the unknown agent, or the unknown version with the latest the server names */
const missing = computed<{ kind: 'agent' } | { kind: 'version'; label: string; latest: number | null } | null>(() => {
  const bad = (raw: string, err: unknown, ok: boolean) => {
    if (!ok) return { kind: 'version' as const, label: raw, latest: null };
    if (err instanceof ApiProblem && err.status === 404) {
      if (err.code === 'AGENT_NOT_FOUND') return { kind: 'agent' as const };
      const l = err.body['latestVersion'];
      return { kind: 'version' as const, label: raw, latest: typeof l === 'number' ? l : null };
    }
    return null;
  };
  return bad(rawVersion.value, vq.error.value, version.value !== null)
    ?? (rawCompare.value !== null ? bad(rawCompare.value, cq.error.value, compare.value !== null) : null);
});
const latestOf = computed(() => (missing.value?.kind === 'version' ? missing.value.latest ?? x.value?.latestVersion ?? null : null));

const who = (at: string, by: string): { text: string; title: string } => { const r = rel(at, local.value); return { text: `${r.text} · ${personName(by)}`, title: [r.title, by].filter(Boolean).join(' · ') }; };
const lineCount = (s: string): number => s.split('\n').length;
const json = (v: unknown): string => JSON.stringify(v);
async function copyConfig(): Promise<void> {
  if (!x.value) return;
  try { await navigator.clipboard.writeText(configJson(x.value.config)); } catch { /* blocked: the config stays readable on the page */ }
  toast('Copied');
}
const creating = ref(false);
const onCreated = (): void => { void router.push(`${agentHref.value}?tab=versions`); };
const title = computed(() => `${agentId.value} ${vLabel(version.value ?? 0)}`);
</script>

<template>
  <template v-if="missing">
    <PageHeader>
      <template #crumbs><RouterLink :to="listHref">Agents</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><template v-if="missing.kind === 'agent'"><span class="mono">{{ agentId }}</span></template><template v-else><RouterLink class="mono" :to="agentHref">{{ agentId }}</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono">v{{ missing.label }}</span></template></template>
      Not found
    </PageHeader>
    <EmptyState v-if="missing.kind === 'agent'" :title="`No agent ${agentId} in this project`">
      Agent ids are case-sensitive; check the link.
      <template #actions><RouterLink class="btn btn-secondary" :to="listHref" data-back>Back to agents</RouterLink></template>
    </EmptyState>
    <EmptyState v-else :title="`${agentId} has no version ${missing.label}${latestOf !== null ? ` (latest is v${latestOf})` : ''}`">
      <template #actions><RouterLink class="btn btn-secondary" :to="agentHref" data-back>Back to {{ agentId }}</RouterLink></template>
    </EmptyState>
  </template>
  <template v-else>
    <PageHeader>
      <template #crumbs><RouterLink :to="listHref">Agents</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><RouterLink class="mono" :to="agentHref">{{ agentId }}</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono">{{ vLabel(version ?? 0) }}</span></template>
      <template v-if="comparing && x && cq.data.value"><span class="mono">{{ agentId }}</span> <span class="muted">{{ vLabel(cq.data.value.version) }} → {{ vLabel(x.version) }}</span></template>
      <span v-else class="mono">{{ title }}</span>
      <template v-if="x && comparing" #sub><RouterLink class="link small" :to="vHref(x.version)" data-back-to-version>Back to {{ vLabel(x.version) }}</RouterLink></template>
      <template v-else-if="x" #sub><span class="muted" data-version-note>{{ x.note ?? 'No note' }}</span></template>
    </PageHeader>
    <SkeletonBlock v-if="vq.isPending.value || (comparing && cq.isPending.value)" :lines="4" />
    <ProblemBlock v-else-if="!x" :error="vq.error.value" :retry="() => vq.refetch()" title="Couldn't load this version" />
    <ProblemBlock v-else-if="comparing && !cq.data.value" :error="cq.error.value" :retry="() => cq.refetch()" title="Couldn't load this version" />
    <template v-else>
      <MemberNote v-if="!isAdmin">Admins create versions and move aliases.</MemberNote>
      <VersionDiff v-if="comparing && cq.data.value" :from="cq.data.value" :to="x" :versions="pickable" :has-more="next !== null" :base="agentHref" @pick="pick" @more="loadMore" />
      <template v-else>
        <div class="row-gap ag-v-act" data-version-actions>
          <Button v-if="isAdmin" size="sm" data-create-from-this @click="creating = true">Create version from this</Button>
          <RouterLink v-if="x.version > 1" class="btn btn-secondary btn-sm" :to="`${vHref(x.version)}?compare=${x.version - 1}`" data-compare>Compare with…</RouterLink>
          <RouterLink class="btn btn-ghost btn-sm" :to="runsHref" data-runs-on-version>Runs on this version</RouterLink>
          <Button variant="ghost" size="sm" data-copy-json @click="copyConfig"><Copy class="ic" :size="14" aria-hidden="true" />Copy config as JSON</Button>
        </div>
        <dl class="kvs ag-kvs" data-facts>
          <div class="kv"><dt>Created</dt><dd :title="who(x.createdAt, x.createdBy).title">{{ who(x.createdAt, x.createdBy).text }}</dd></div>
          <div class="kv"><dt>Note</dt><dd><template v-if="x.note">{{ x.note }}</template><span v-else class="muted">—</span></dd></div>
          <div class="kv"><dt>Aliases</dt><dd><template v-if="x.aliases.length"><span v-for="a in capList(x.aliases, 2).shown" :key="a" class="ag-alias ag-alias-s mono">{{ a }}</span><span v-if="capList(x.aliases, 2).more" class="muted small" :title="capList(x.aliases, 2).rest.join(', ')">+{{ capList(x.aliases, 2).more }}</span></template><span v-else class="muted">none</span></dd></div>
          <div class="kv ev-extra" data-e8-kv><dt>Last eval</dt><dd><EvalLastCell :pid="pid" :evals="x.lastEvals" /></dd></div>
          <div class="kv"><dt>Model</dt><dd class="mono">{{ x.config.model }}</dd></div>
          <div class="kv"><dt>Size · hash</dt><dd>{{ bytes(x.bytes) }} · <span class="mono" :title="x.configSha256">{{ x.configSha256.slice(0, 8) }}</span></dd></div>
          <div class="kv"><dt>Last run</dt><dd :class="{ muted: lastRunText(x.lastRunAt, x.spanRetentionDays, local).muted }" :title="lastRunText(x.lastRunAt, x.spanRetentionDays, local).title ?? undefined">{{ lastRunText(x.lastRunAt, x.spanRetentionDays, local).text }}</dd></div>
        </dl>
        <h2 class="h-sub ag-h3">System prompt <span class="muted small">· verbatim, {{ num(lineCount(x.config.systemPrompt)) }} {{ lineCount(x.config.systemPrompt) === 1 ? 'line' : 'lines' }}</span></h2>
        <pre class="code ag-prompt" tabindex="0" :aria-label="`System prompt of ${vLabel(x.version)}`" data-prompt>{{ x.config.systemPrompt }}</pre>
        <h2 class="h-sub ag-h3">Tools <span class="muted small">· the allow-list</span></h2>
        <ul v-if="x.config.tools.length" class="ag-tools" data-tools><li v-for="t in x.config.tools" :key="t" class="mono">{{ t }}</li></ul>
        <p v-else class="muted small">No tools allowed.</p>
        <h2 class="h-sub ag-h3">Params</h2>
        <Table v-if="Object.keys(x.config.params).length" class="ag-params" data-table="params">
          <thead><tr><th scope="col">Key</th><th scope="col">Value</th></tr></thead>
          <tbody><tr v-for="[k, v] in Object.entries(x.config.params)" :key="k"><td class="mono">{{ k }}</td><td class="mono">{{ json(v) }}</td></tr></tbody>
        </Table>
        <p v-else class="muted small">No params.</p>
      </template>
      <CreateVersionDialog v-if="isAdmin && creating" v-model:open="creating" :pid="pid" :mode="{ kind: 'next', agentId: x.agentId, fromVersion: x.version }" @created="onCreated" />
    </template>
  </template>
</template>
