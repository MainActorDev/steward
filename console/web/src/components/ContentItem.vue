<script setup lang="ts">
/** One stored item as an A1 role block (sketch content.js:136-150): the role (System / User / Assistant / Tool result)
 *  or, for a tool call, Arguments / Result; the tool's name; an Error pill; then `#position · size · N redacted`. The
 *  text is prose for messages and code for tool payloads, with the calls an assistant message makes under it, the
 *  "cut before it was sent" line for a truncated item and the "could not be stored as sent" line for U+FFFD. Every
 *  string goes through `Marked` (text nodes only, K21). */
import { computed } from 'vue';
import { Info, TriangleAlert } from '@lucide/vue';
import type { ContentItemRow } from '@/api/types';
import { bytes } from '@/format';
import { Marked, fffdCount } from './RedactionMarks';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ item: ContentItemRow; tool?: string | null }>();
const ROLE: Record<string, string> = { system: 'System', user: 'User', assistant: 'Assistant', tool: 'Tool result' };
const it = computed(() => props.item);
const label = computed(() => (it.value.kind === 'tool.args' ? 'Arguments' : it.value.kind === 'tool.result' ? 'Result' : ROLE[it.value.role ?? ''] ?? it.value.role ?? it.value.kind));
const isCode = computed(() => it.value.kind.startsWith('tool.') || it.value.role === 'tool');
const red = computed(() => it.value.redactions.sdk + it.value.redactions.console);
const sanitized = computed(() => fffdCount(it.value.text) + (it.value.toolCalls ?? []).reduce((a, c) => a + fffdCount(c.arguments), 0));
const meta = computed(() => [it.value.kind === 'model.input' ? `#${it.value.seq}` : '', bytes(it.value.storedBytes), red.value ? `${red.value} redacted` : ''].filter(Boolean).join(' · '));
</script>

<template>
  <article class="c-item c-blk" :class="{ 'is-err': item.error }" :aria-label="tool ? `${label} ${tool}` : label" data-content-item :data-kind="item.kind">
    <header class="c-blk-h">
      <span class="c-role">{{ label }}</span>
      <span v-if="tool" class="mono c-tool trunc">{{ tool }}</span>
      <StatusPill v-if="item.error" status="error" label="Error" />
      <span class="c-blk-meta small muted">{{ meta }}</span>
    </header>
    <pre v-if="item.text" class="c-text" :class="[isCode ? 'c-code' : 'c-prose', { 'c-code-err': item.error }]" tabindex="0"><Marked :text="item.text" /></pre>
    <div v-if="item.toolCalls && item.toolCalls.length" class="c-calls">
      <div v-for="c in item.toolCalls" :key="c.id" class="c-call">
        <div class="c-call-h"><span class="small muted">Calls</span><span class="mono">{{ c.name }}</span><span class="mono muted small" title="tool call id">{{ c.id }}</span></div>
        <pre class="c-text c-code" tabindex="0"><Marked :text="c.arguments" /></pre>
      </div>
    </div>
    <p v-if="item.truncated" class="c-note" data-truncated><TriangleAlert class="ic" :size="12" aria-hidden="true" /><span>Showing the first {{ bytes(item.storedBytes) }} of {{ bytes(item.bytes) }}. The rest was cut before it was sent.</span></p>
    <p v-if="sanitized" class="c-note" data-sanitized><Info class="ic" :size="12" aria-hidden="true" /><span>{{ sanitized }} characters could not be stored as sent and show as &#xFFFD;.</span></p>
  </article>
</template>
