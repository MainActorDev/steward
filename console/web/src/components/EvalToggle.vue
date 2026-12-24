<script setup lang="ts">
/** "Include eval runs" (sketch evals.js:378-395, S9; contract §20.13): a chip checkbox and the hidden count from the
 *  answer's `hiddenEval` ("312 eval runs hidden", capped: "1,000+ eval runs hidden"). The state is the page's URL
 *  (`?includeEval=1`), so a shared link keeps it; this emits the change. While eval runs are included the server
 *  answers no count (`hiddenEval: null`), so the count line shows only while they are hidden. */
import { computed } from 'vue';
import type { RunsResponse } from '@/api/types';

type HiddenEval = NonNullable<RunsResponse['hiddenEval']>;
import { hiddenEvalText } from '@/evals';

const props = defineProps<{ on: boolean; hidden: HiddenEval | null | undefined }>();
const emit = defineEmits<{ change: [on: boolean] }>();
const text = computed(() => (!props.on && props.hidden && props.hidden.count > 0 ? hiddenEvalText(props.hidden) : null));
</script>

<template>
  <label class="chip ev-inc" data-ev-inc><input type="checkbox" :checked="on" @change="emit('change', ($event.target as HTMLInputElement).checked)"> Include eval runs</label>
  <span v-if="text" class="muted small ev-hid" data-ev-hidden>{{ text }}</span>
</template>
