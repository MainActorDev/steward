<script setup lang="ts">
/** The diff between two versions (owner pick A1, sketch agents.js:161-203; screen contract §19.6): "Compare [v6 ▾] →
 *  [v7 ▾]", then the system prompt as a unified line diff (marker column, success/danger rows, visually hidden
 *  "added: " / "removed: " — never colour alone) with its "3 lines added · 2 removed" line, then the Fields that
 *  changed. Same `configSha256`: the "same config" callout and no Fields. Over the 4 M-cell cap: the "Too large to
 *  compare line by line" callout with links to both versions, then Fields as usual. Computed in the browser
 *  (`lib/diff.ts`); every value is text, never HTML. */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Info, TriangleAlert } from '@lucide/vue';
import type { AgentVersionResponse } from '@/api/types';
import { vLabel } from '@/agents';
import { bytes, num } from '@/format';
import { fieldChanges, lineDiff, noFieldChange } from '@/lib/diff';
import VersionPicker from './VersionPicker.vue';

const props = defineProps<{ from: AgentVersionResponse; to: AgentVersionResponse; versions: number[]; hasMore: boolean; base: string }>();
const emit = defineEmits<{ pick: [which: 'from' | 'to', v: number]; more: [] }>();
const same = computed(() => props.from.configSha256 === props.to.configSha256);
const d = computed(() => (same.value ? null : lineDiff(props.from.config.systemPrompt, props.to.config.systemPrompt)));
const f = computed(() => fieldChanges(props.from.config, props.to.config));
const lines = (s: string): number => s.split('\n').length;
const json = (v: unknown): string => JSON.stringify(v);
const vHref = (v: number): string => `${props.base}/versions/${v}`;
</script>

<template>
  <div class="ag-diff-h" data-diff-head>
    <span class="small muted">Compare</span>
    <VersionPicker :model-value="from.version" label="Base version" :versions="versions" :has-more="hasMore" :latest="to.latestVersion" @update:model-value="(v) => emit('pick', 'from', v)" @more="emit('more')" />
    <span aria-hidden="true">→</span>
    <VersionPicker :model-value="to.version" label="Compared version" :versions="versions" :has-more="hasMore" :latest="to.latestVersion" @update:model-value="(v) => emit('pick', 'to', v)" @more="emit('more')" />
  </div>
  <div v-if="same" class="callout callout-info ag-same" role="status" data-diff-same>
    <Info class="ic" :size="16" aria-hidden="true" />
    <div><strong>{{ vLabel(from.version) }} and {{ vLabel(to.version) }} have the same config</strong><p>Prompt, model, tools and params are identical (hash <span class="mono">{{ to.configSha256.slice(0, 8) }}</span>).</p></div>
  </div>
  <template v-else-if="d">
    <h2 class="h-sub ag-h3">System prompt</h2>
    <div v-if="d.tooLarge" class="callout callout-warning ag-big" role="status" data-diff-big>
      <TriangleAlert class="ic" :size="16" aria-hidden="true" />
      <div><strong>Too large to compare line by line</strong><p>The prompts differ in too many lines ({{ vLabel(from.version) }}: {{ bytes(from.bytes) }}, {{ num(lines(from.config.systemPrompt)) }} lines; {{ vLabel(to.version) }}: {{ bytes(to.bytes) }}, {{ num(lines(to.config.systemPrompt)) }} lines). Open each version to read it: <RouterLink class="link" :to="vHref(from.version)">{{ vLabel(from.version) }}</RouterLink> · <RouterLink class="link" :to="vHref(to.version)">{{ vLabel(to.version) }}</RouterLink></p></div>
    </div>
    <template v-else>
      <p class="small muted ag-dstat" data-diff-stat><span class="ag-add">{{ d.added }} {{ d.added === 1 ? 'line' : 'lines' }} added</span> · <span class="ag-rem">{{ d.removed }} removed</span></p>
      <pre class="code ag-diff" tabindex="0" :aria-label="`System prompt diff, ${vLabel(from.version)} to ${vLabel(to.version)}`" data-diff><span v-for="(l, i) in d.lines" :key="i" class="ag-l" :class="{ 'ag-l-add': l.mark === '+', 'ag-l-rem': l.mark === '-' }" :data-mark="l.mark"><span class="ag-mk" aria-hidden="true">{{ l.mark === '+' ? '+' : l.mark === '-' ? '−' : ' ' }}</span><span v-if="l.mark !== ' '" class="sr-only">{{ l.mark === '+' ? 'added: ' : 'removed: ' }}</span>{{ l.text || ' ' }}</span></pre>
    </template>
    <h2 class="h-sub ag-h3">Fields</h2>
    <p v-if="noFieldChange(f)" class="muted small" data-fields-same>Model, tools and params are unchanged.</p>
    <dl v-else class="kvs ag-fields" data-fields>
      <div v-if="f.model" class="kv"><dt>Model</dt><dd><span class="mono">{{ f.model.from }}</span> → <span class="mono">{{ f.model.to }}</span></dd></div>
      <div v-if="f.tools.added.length || f.tools.removed.length" class="kv"><dt>Tools</dt><dd><span v-for="t in f.tools.added" :key="`+${t}`" class="ag-add mono">+ {{ t }}</span><span v-for="t in f.tools.removed" :key="`-${t}`" class="ag-rem mono">− {{ t }}</span></dd></div>
      <div v-if="f.params.length" class="kv"><dt>Params</dt><dd>
        <template v-for="p in f.params" :key="p.key">
          <span v-if="p.kind === 'added'" class="ag-add mono">+ {{ p.key }}: {{ json(p.to) }}</span>
          <span v-else-if="p.kind === 'removed'" class="ag-rem mono">− {{ p.key }}</span>
          <span v-else class="mono">{{ p.key }}: {{ json(p.from) }} → {{ json(p.to) }}</span>
        </template>
      </dd></div>
    </dl>
  </template>
</template>
