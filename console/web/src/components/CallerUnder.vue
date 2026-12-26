<script setup lang="ts">
/** steward serve S5 (contract §22.2; owner ruling STACK, D33 extended): the run's serve key as a small second line
 *  under the agent name, in the grammar of the error code under the status pill; read as "Caller: {label}". */
defineProps<{ caller: { id: string; label: string } }>();
</script>

<template>
  <span class="small muted trunc sv-caller-under" :title="`serve key ${caller.label} (${caller.id})`"><span class="sr-only">Caller: </span>{{ caller.label }}</span>
</template>
