<script setup lang="ts">
/** A relative time with the absolute UTC time in the title (sketch core.js:48-53); `empty` when there is none. */
import { computed } from 'vue';
import { rel } from '@/format';

const props = withDefaults(defineProps<{ iso: string | null; empty?: string }>(), { empty: '—' });
const r = computed(() => (props.iso ? rel(props.iso) : null));
</script>

<template>
  <time v-if="r && iso" :datetime="iso" :title="r.title ?? undefined">{{ r.text }}</time>
  <span v-else class="muted">{{ empty }}</span>
</template>
