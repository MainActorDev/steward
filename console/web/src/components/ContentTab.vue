<script setup lang="ts">
/** The span's Content tab, variant A1 "transcript" (sketch content.js:159-195; plan K16 states): loading, error, off,
 *  none (with the denial's hook), expired, deleted / purged, and shown: the meta line (items, redacted, stored; an
 *  admin's "Delete run content"), the "now off" and "earlier messages" lines, then "Sent to the model" + "Reply" for a
 *  model call or "Tool call" for a tool, as role blocks; pages of the server's cursor load with "Load more" (K17). */
import { computed, ref } from 'vue';
import { useInfiniteQuery, useQuery } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import { Info } from '@lucide/vue';
import { fetchProjects, fetchSpanContent, keys } from '@/api/queries';
import type { ContentItemRow, ContentResponse, SpanRow } from '@/api/types';
import { abs, bytes, num } from '@/format';
import ContentItem from './ContentItem.vue';
import DeleteContentDialog from './DeleteContentDialog.vue';
import ProblemBlock from './ProblemBlock.vue';
import SkeletonBlock from './SkeletonBlock.vue';

const props = defineProps<{ projectId: string; span: SpanRow; isAdmin: boolean }>();
const q = useInfiniteQuery({
  queryKey: computed(() => keys.content(props.projectId, props.span.spanId)),
  queryFn: ({ pageParam }) => fetchSpanContent(props.projectId, props.span.spanId, pageParam),
  initialPageParam: null as string | null,
  getNextPageParam: (last: ContentResponse) => last.next,
});
const projects = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const deleting = ref(false);

const first = computed(() => q.data.value?.pages[0] ?? null);
// the prefix row (`model.input.prefix`) is the "earlier messages" line, not an item (K16: carried as `prefix`)
const items = computed<ContentItemRow[]>(() => (q.data.value?.pages ?? []).flatMap((p) => p.items).filter((i) => i.kind !== 'model.input.prefix'));
const pages = computed(() => q.data.value?.pages.length ?? 0);
const spanDays = computed(() => projects.data.value?.projects.find((p) => p.id === props.projectId)?.retentionSpansDays ?? null);
const settingsHref = computed(() => `/admin/projects/${encodeURIComponent(props.projectId)}?section=content`);
const denyHook = computed(() => {
  const d = props.span.attrs['decisions'];
  const deny = Array.isArray(d) ? (d as { hook?: string; action?: string }[]).find((x) => x.action === 'deny') : undefined;
  return props.span.status === 'denied' ? deny?.hook ?? 'an interceptor' : null;
});
const inputs = computed(() => items.value.filter((i) => i.kind === 'model.input'));
const outs = computed(() => items.value.filter((i) => i.kind !== 'model.input'));
const red = computed(() => items.value.reduce((a, i) => a + i.redactions.sdk + i.redactions.console, 0));
const stored = computed(() => items.value.reduce((a, i) => a + i.storedBytes, 0));
/** a tool result message names its tool through the call that asked for it (same call id) */
const toolNames = computed(() => {
  const m = new Map<string, string>();
  for (const i of items.value) for (const c of i.toolCalls ?? []) m.set(c.id, c.name);
  return m;
});
const toolOf = (i: ContentItemRow): string | null => (i.role === 'tool' && i.toolCallId ? toolNames.value.get(i.toolCallId) ?? null : null);
const isTool = computed(() => props.span.kind === 'tool');
const deletedScope = computed(() => (first.value?.deleted?.scope === 'session' ? "run's session" : first.value?.state === 'purged' || first.value?.deleted?.scope === 'project' ? "project's runs" : 'run'));
</script>

<template>
  <div v-if="q.isPending.value" class="c-skel" aria-busy="true" aria-label="Loading content"><SkeletonBlock :lines="3" /><SkeletonBlock :lines="2" /></div>
  <ProblemBlock v-else-if="q.isError.value && !first" :error="q.error.value" :text="{ title: `Couldn't load this span's content`, detail: (q.error.value as { detail?: string | null })?.detail ?? '', fix: 'The rest of the trace still works.' }" :retry="() => q.refetch()" />
  <template v-else-if="first">
    <div v-if="first.state === 'off'" class="c-state" role="status" data-content-state="off">
      <Info class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong>Content capture is off for this project</strong>
        <p class="muted">Nothing from this span's messages or tool calls is stored. Two switches turn it on: the app passes <span class="mono">content: true</span> to <span class="mono">consoleExporter</span>, and {{ isAdmin ? 'you turn on' : 'an admin turns on' }} Run content for the project.</p>
        <div v-if="isAdmin" class="row-gap"><RouterLink class="btn btn-secondary btn-sm" :to="settingsHref">Open Run content settings</RouterLink></div>
      </div>
    </div>
    <div v-else-if="first.state === 'none'" class="c-state" role="status" data-content-state="none">
      <Info class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong>Nothing was captured for this span</strong>
        <p v-if="denyHook" class="muted">An interceptor denied this call ({{ denyHook }}). Denied calls are not captured; the reason is on the Details tab.</p>
        <p v-else class="muted">The app may not pass <span class="mono">content: true</span>, the call may have been denied, or the tool ran inside the claude-cli provider.</p>
      </div>
    </div>
    <div v-else-if="first.state === 'expired'" class="c-state" role="status" data-content-state="expired">
      <Info class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong>Deleted by retention</strong>
        <p class="muted">This project keeps content {{ num(first.retentionContentDays) }} days<template v-if="spanDays !== null"> and run details {{ num(spanDays) }} days</template>, so the span is still here and its content is not.</p>
        <div v-if="isAdmin" class="row-gap"><RouterLink class="btn btn-secondary btn-sm" :to="settingsHref">Open Run content settings</RouterLink></div>
      </div>
    </div>
    <div v-else-if="first.state === 'deleted' || first.state === 'purged'" class="c-state" role="status" data-content-state="deleted">
      <Info class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong>Deleted by {{ first.deleted?.by ?? 'an admin' }}<template v-if="first.deleted"> on {{ abs(first.deleted.at) }}</template></strong>
        <p class="muted">The content of this {{ deletedScope }} was deleted. Content the app sends again for it is refused.</p>
      </div>
    </div>
    <template v-else>
      <div class="c-meta" data-content-state="shown">
        <span class="small muted" data-content-meta>{{ items.length }} item{{ items.length === 1 ? '' : 's' }}<template v-if="red"> · {{ red }} redacted</template> · {{ bytes(stored) }} stored</span>
        <span class="row-gap"><button v-if="isAdmin" type="button" class="btn btn-ghost btn-sm t-danger" data-action="content-delete-run" @click="deleting = true">Delete run content</button></span>
      </div>
      <p v-if="!first.contentEnabled" class="c-prefix" data-content-now-off><Info class="ic" :size="14" aria-hidden="true" /><span>Content capture is now off for this project. What was stored before stays until it is {{ num(first.retentionContentDays) }} days old.</span></p>
      <p v-if="first.prefix" class="c-prefix" data-content-prefix><Info class="ic" :size="14" aria-hidden="true" /><span>{{ first.prefix.count }} earlier messages of this session were stored with another run. <RouterLink class="link" :to="`/p/${encodeURIComponent(projectId)}/runs/${encodeURIComponent(first.prefix.runId)}?span=${encodeURIComponent(first.prefix.spanId)}&tab=content`">Open them</RouterLink></span></p>
      <template v-if="isTool">
        <template v-if="items.length"><h3 class="c-sec-h">Tool call</h3><div class="c-list"><ContentItem v-for="(it, i) in items" :key="i" :item="it" /></div></template>
      </template>
      <template v-else>
        <template v-if="inputs.length"><h3 class="c-sec-h">Sent to the model <span class="muted">· {{ inputs.length }} {{ inputs.length === 1 ? 'message' : 'messages' }}{{ first.prefix ? ' new in this call' : '' }}</span></h3><div class="c-list"><ContentItem v-for="(it, i) in inputs" :key="`i${i}`" :item="it" :tool="toolOf(it)" /></div></template>
        <template v-if="outs.length"><h3 class="c-sec-h">Reply</h3><div class="c-list"><ContentItem v-for="(it, i) in outs" :key="`o${i}`" :item="it" :tool="toolOf(it)" /></div></template>
      </template>
      <div v-if="q.hasNextPage.value" class="c-more" data-content-more>
        <span class="small muted">Showing the first {{ num(items.length) }} items of this call.</span>
        <button type="button" class="btn btn-secondary btn-sm" data-action="content-load-more" :disabled="q.isFetchingNextPage.value" :aria-busy="q.isFetchingNextPage.value || undefined" @click="q.fetchNextPage()">Load more</button>
      </div>
      <p v-else-if="pages > 1" class="small muted c-more" data-content-end>End of this call's content.</p>
      <ProblemBlock v-if="q.isFetchNextPageError.value" :error="q.error.value" :retry="() => q.fetchNextPage()" />
    </template>
  </template>
  <DeleteContentDialog v-if="isAdmin" v-model:open="deleting" scope="run" :project-id="projectId" :id="span.runId" />
</template>
