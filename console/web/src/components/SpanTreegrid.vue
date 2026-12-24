<script setup lang="ts">
/** The trace treegrid (sketch variant-a.js:102-117; plan P17): `div role="treegrid"` rows of the expanded spans (a
 *  flatten of the tree, our own expand/collapse: D6), each with twisty, kind icon, label, "sub-run" tag, status,
 *  duration, tokens, cost (a run row: its subtree, compact) and its waterfall bar on the shared axis. Keys per the APG
 *  treegrid (`treeKey` in src/trace.ts): Down/Up rows, Right expands or enters the first cell, Left collapses or goes to
 *  the parent, Enter/Space selects; roving tabindex (one Tab stop). */
import { computed, nextTick, ref, watch } from 'vue';
import { ChevronDown, ChevronRight } from '@lucide/vue';
import type { SpanRow } from '@/api/types';
import { dur, tok } from '@/format';
import { bar, isOtlp, isSubRun, kindWord, spanLabel, spanTokens, subtreeCost, treeKey, unpricedTitle, type Tree } from '@/trace';
import CostCell from './CostCell.vue';
import KindIcon from './KindIcon.vue';
import StatusPill from './StatusPill.vue';
import WaterfallAxis from './WaterfallAxis.vue';
import WaterfallBar from './WaterfallBar.vue';

const props = defineProps<{ tree: Tree; spans: SpanRow[]; selected: string | null; end: number }>();
const emit = defineEmits<{ select: [spanId: string]; toggle: [spanId: string] }>();
const grid = ref<HTMLElement | null>(null);
const focusId = ref<string | null>(null);
const ids = computed(() => new Set(props.spans.map((s) => s.spanId)));
const CELLS = 6;

// the row that holds the one Tab stop: the last focused row if it is still shown, else the selected one, else the first
const stop = computed(() => {
  const shown = (id: string | null): boolean => id !== null && props.tree.rows.some((r) => r.s.spanId === id);
  return shown(focusId.value) ? focusId.value : shown(props.selected) ? props.selected : props.tree.rows[0]?.s.spanId ?? null;
});
watch(() => props.selected, (id) => { if (id) focusId.value = id; });

const rowEl = (id: string): HTMLElement | null => grid.value?.querySelector<HTMLElement>(`[data-span-row="${CSS.escape(id)}"]`) ?? null;
function focusRow(id: string): void { focusId.value = id; void nextTick(() => rowEl(id)?.focus()); }
/** focus a row by id after the parent re-renders ("Next error", a toggle by click) */
defineExpose({ focusRow });

function onKey(e: KeyboardEvent): void {
  const target = e.target as HTMLElement;
  const rowNode = target.closest<HTMLElement>('[data-span-row]');
  if (!rowNode) return;
  const index = props.tree.rows.findIndex((r) => r.s.spanId === rowNode.dataset['spanRow']);
  const cells = [...rowNode.querySelectorAll<HTMLElement>('[role="gridcell"]')];
  const cell = target === rowNode ? null : cells.indexOf(target.closest<HTMLElement>('[role="gridcell"]')!);
  const a = treeKey(e.key, props.tree.rows, index, cell === -1 ? null : cell, CELLS);
  if (a.kind === 'none') return;
  e.preventDefault();
  if (a.kind === 'focus-row') focusRow(props.tree.rows[a.index]!.s.spanId);
  else if (a.kind === 'toggle') { emit('toggle', a.spanId); focusRow(a.spanId); }
  else if (a.kind === 'focus-cell') { focusId.value = props.tree.rows[a.index]!.s.spanId; cells[a.cell]?.focus(); }
  else if (a.kind === 'select') { emit('select', a.spanId); focusRow(a.spanId); }
}
const pick = (id: string): void => { focusId.value = id; emit('select', id); };
const toggle = (id: string): void => { emit('toggle', id); focusRow(id); };
const geo = (s: SpanRow) => bar(s, props.tree.t0, props.tree.total, props.end);
const cost = (s: SpanRow) => (s.kind === 'run' ? subtreeCost(s, props.spans) : null);
</script>

<template>
  <div ref="grid" v-scroll-focus class="a-tg table-wrap" role="treegrid" aria-label="Spans of this run" aria-readonly="true" data-treegrid @keydown="onKey">
    <div class="a-tg-row a-tg-head" role="row"><div role="columnheader">Span</div><div role="columnheader">Status</div><div role="columnheader" class="num">Duration</div><div role="columnheader" class="num">Tokens</div><div role="columnheader" class="num">Cost</div><div role="columnheader" class="a-tg-wf"><span class="sr">Timeline</span><WaterfallAxis :total="tree.total" /></div></div>
    <div
      v-for="{ s, depth, hasKids, expanded } in tree.rows" :key="s.spanId"
      class="a-tg-row" :class="{ 'is-sel': selected === s.spanId, 'is-bad': s.status !== 'ok' && s.status !== 'running' }"
      role="row" :tabindex="stop === s.spanId ? 0 : -1" :data-span-row="s.spanId" :data-kind="s.kind" :data-span-status="s.status" :aria-level="depth + 1" :aria-expanded="hasKids ? expanded : undefined" :aria-selected="selected === s.spanId"
      @click="pick(s.spanId)" @focus="focusId = s.spanId"
    >
      <div role="gridcell" tabindex="-1" class="a-tg-name" :style="{ paddingLeft: `calc(${depth} * var(--spacing-6) + var(--spacing-4))` }">
        <button v-if="hasKids" type="button" class="a-twisty" tabindex="-1" :aria-label="expanded ? 'Collapse' : 'Expand'" data-twisty @click.stop="toggle(s.spanId)"><ChevronDown v-if="expanded" class="ic" :size="12" aria-hidden="true" /><ChevronRight v-else class="ic" :size="12" aria-hidden="true" /></button>
        <span v-else class="a-twisty-sp"></span>
        <KindIcon :kind="s.kind" :word="kindWord(s, isSubRun(s, ids))" />
        <span class="trunc" :class="{ mono: s.kind === 'model' || s.kind === 'tool' }" :title="spanLabel(s)" data-label>{{ spanLabel(s) }}</span>
        <span v-if="isSubRun(s, ids)" class="muted small">sub-run</span>
      </div>
      <div role="gridcell" tabindex="-1" class="a-tg-st"><span v-if="s.status === 'ok'" class="sr">ok</span><StatusPill v-else :status="s.status" /></div>
      <div role="gridcell" tabindex="-1" class="num"><template v-if="s.endedAt">{{ dur(Date.parse(s.endedAt) - Date.parse(s.startedAt)) }}</template><span v-else class="muted">open</span></div>
      <div role="gridcell" tabindex="-1" class="num"><span v-if="spanTokens(s) !== null" :title="tok(spanTokens(s)).title ?? undefined">{{ tok(spanTokens(s)).text }}</span></div>
      <div role="gridcell" tabindex="-1" class="num">
        <span v-if="s.kind === 'model' && isOtlp(s) && !s.usage?.priced" class="muted" :title="unpricedTitle(s.usage?.model ?? s.name)" data-cost-unknown>—</span>
        <CostCell v-else-if="s.kind === 'model'" :cost="s.usage?.priced ? s.usage.costUsd : null" />
        <CostCell v-else-if="cost(s)" :cost="cost(s)!.cost" :unpriced-calls="cost(s)!.unpriced" compact />
      </div>
      <div role="gridcell" tabindex="-1" class="a-tg-wf"><div class="wf-track"><WaterfallBar :kind="s.kind" :status="s.status" :left="geo(s).left" :width="geo(s).width" :open="geo(s).open" :from-ms="Date.parse(s.startedAt) - tree.t0" :to-ms="s.endedAt ? Date.parse(s.endedAt) - tree.t0 : null" /></div></div>
    </div>
  </div>
</template>
