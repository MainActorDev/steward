<script setup lang="ts">
/** A name truncated in the middle by CSS (steward serve S5, review M1): the head gives way with an ellipsis, the last
 *  `tail` characters always show, so names that share a prefix ("serve (production-eu)" / "-us)") stay apart. The
 *  text is whole in the DOM (copy, accessible name); the container must have a width (flex, `min-width: 0`). */
import { computed } from 'vue';

const props = withDefaults(defineProps<{ text: string; tail?: number }>(), { tail: 9 });
// short names are one piece: there is nothing to keep apart
const parts = computed(() => (props.text.length > props.tail + 3 ? [props.text.slice(0, -props.tail), props.text.slice(-props.tail)] : [props.text, '']));
</script>

<template>
  <span class="mid-trunc"><span class="mid-h">{{ parts[0] }}</span><span v-if="parts[1]" class="mid-t">{{ parts[1] }}</span></span>
</template>
