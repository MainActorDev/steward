<script setup lang="ts">
/** An id in mono, middle-truncated (`7c1e…a9f2`), the full value in the title (sketch core.js:55-56); `copy` adds a
 *  copy button. */
import { computed } from 'vue';
import { mid } from '@/format';
import CopyButton from './CopyButton.vue';

const props = withDefaults(defineProps<{ id: string; keep?: number; copy?: boolean; copyLabel?: string }>(), { keep: 4, copy: false, copyLabel: 'Copy id' });
const short = computed(() => mid(props.id, props.keep));
</script>

<template>
  <span class="mono id" :title="id">{{ short }}</span>
  <CopyButton v-if="copy" :text="id" :label="copyLabel" />
</template>
