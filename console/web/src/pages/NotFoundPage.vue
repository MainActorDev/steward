<script setup lang="ts">
/** Not found inside the shell (sketch variant-a.js:170): "Go to runs" opens the landing page (the last project's Runs;
 *  Projects while there is no project). */
import { RouterLink } from 'vue-router';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import type { Me } from '@/api/types';

defineProps<{ me: Me }>();
</script>

<template>
  <PageHeader>Not found</PageHeader>
  <EmptyState title="This page does not exist">
    <template #actions><RouterLink class="btn btn-secondary" to="/">Go to runs</RouterLink></template>
  </EmptyState>
</template>
