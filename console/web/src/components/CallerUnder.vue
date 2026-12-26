<script setup lang="ts">
/** steward serve S5 (contract §22.2; owner ruling STACK, D33 extended): the run's serve key as a small second line
 *  under the agent name, in the grammar of the error code under the status pill; read as "Caller: {label}". It takes the
 *  Agent cell's whole width (not the agent name's 90 px cap) and truncates in the middle, so the end of the name stays
 *  visible (review S5 M1). */
import MidTrunc from './MidTrunc.vue';

defineProps<{ caller: { id: string; label: string } }>();
</script>

<template>
  <span class="small muted sv-caller-under" :title="`serve key ${caller.label} (${caller.id})`"><span class="sr-only">Caller: </span><MidTrunc :text="caller.label" /></span>
</template>
