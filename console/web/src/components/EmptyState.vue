<script setup lang="ts">
/** What would be here and the one action that fills it (sketch core.js:138; `left` = blocks.js:111). */
withDefaults(defineProps<{ title: string; left?: boolean }>(), { left: false });
</script>

<template>
  <div class="empty" :class="{ 'empty-left': left }" data-empty>
    <strong>{{ title }}</strong>
    <p v-if="$slots.default" class="muted"><slot /></p>
    <slot name="extra" />
    <div v-if="$slots.actions" class="row-gap"><slot name="actions" /></div>
  </div>
</template>
