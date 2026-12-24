<script setup lang="ts">
/** "Include eval runs" (sketch evals.js:378-395, S9; contract §20.13): a chip checkbox and the count from the answer's
 *  `evalRuns` (owner ruling G5): "312 eval runs hidden" / "including 312 eval runs", capped "1,000+". The state is the
 *  page's URL (`?includeEval=1`), so a shared link keeps it; this emits the change. No line when the range has none. */
import { computed } from 'vue';
import type { RunsResponse } from '@/api/types';

type EvalRuns = RunsResponse['evalRuns'];
import { evalRunsText } from '@/evals';

const props = defineProps<{ on: boolean; count: EvalRuns | null | undefined }>();
const emit = defineEmits<{ change: [on: boolean] }>();
const text = computed(() => (props.count && props.count.count > 0 ? evalRunsText(props.count) : null));
</script>

<template>
  <label class="chip ev-inc" data-ev-inc><input type="checkbox" :checked="on" @change="emit('change', ($event.target as HTMLInputElement).checked)"> Include eval runs</label>
  <span v-if="text" class="muted small ev-hid" data-ev-hidden>{{ text }}</span>
</template>
