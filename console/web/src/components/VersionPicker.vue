<script setup lang="ts">
/** A version picker of the diff (sketch agents.js:186 `verPicker`; screen contract §19.6, §19.13 item 10): the loaded
 *  versions newest first as `v7`, the chosen one always among them. Any version is reachable (owner ruling): "Older
 *  versions…" loads the next page of the agent's versions, and "Type a number…" swaps the select for a number input
 *  (Enter applies a version from 1 to the latest, Esc goes back). */
import { computed, nextTick, ref } from 'vue';
import { ChevronDown } from '@lucide/vue';
import { vLabel } from '@/agents';

const props = defineProps<{ modelValue: number; label: string; versions: number[]; hasMore: boolean; latest: number | null }>();
const emit = defineEmits<{ 'update:modelValue': [v: number]; more: [] }>();
const options = computed(() => [...new Set([...props.versions, props.modelValue])].sort((a, b) => b - a));
const typing = ref(false);
const typed = ref('');
const input = ref<HTMLInputElement | null>(null);
const sel = ref<HTMLSelectElement | null>(null);
const invalid = ref(false);

async function onChange(e: Event): Promise<void> {
  const t = e.target as HTMLSelectElement;
  const v = t.value;
  t.value = String(props.modelValue); // the select shows the current version until a new one is applied
  if (v === 'more') { emit('more'); return; }
  if (v === 'type') { typing.value = true; typed.value = ''; invalid.value = false; await nextTick(); input.value?.focus(); return; }
  if (Number(v) !== props.modelValue) emit('update:modelValue', Number(v));
}
async function apply(): Promise<void> {
  const n = Number(typed.value);
  if (!Number.isInteger(n) || n < 1 || (props.latest !== null && n > props.latest)) { invalid.value = true; return; }
  typing.value = false;
  if (n !== props.modelValue) emit('update:modelValue', n);
  await nextTick(); sel.value?.focus();
}
async function cancel(): Promise<void> { typing.value = false; await nextTick(); sel.value?.focus(); }
</script>

<template>
  <input v-if="typing" ref="input" v-model="typed" type="number" inputmode="numeric" min="1" :max="latest ?? undefined" class="ag-pick-n mono" :aria-label="`${label} number`" :aria-invalid="invalid ? 'true' : undefined"
    :placeholder="latest !== null ? `1–${latest}` : undefined" data-pick-number @keydown.enter.prevent="apply" @keydown.esc.prevent="cancel" @blur="typed ? apply() : cancel()">
  <label v-else class="select-wrap ag-pick"><span class="sr">{{ label }}</span><select ref="sel" :aria-label="label" :value="String(modelValue)" data-pick @change="onChange">
    <option v-for="v in options" :key="v" :value="String(v)">{{ vLabel(v) }}</option>
    <option v-if="hasMore" value="more">Older versions…</option>
    <option value="type">Type a number…</option>
  </select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></label>
</template>
