<script setup lang="ts">
/** Not found inside the shell (sketch variant-a.js:170). Until Runs ships (3.3) the button opens Projects. */
import { RouterLink } from 'vue-router';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import type { Me } from '@/api/types';

defineProps<{ me: Me }>();
</script>

<template>
  <PageHeader>Not found</PageHeader>
  <EmptyState title="This page does not exist">
    <template #actions><RouterLink class="btn btn-secondary" to="/admin/projects">Go to projects</RouterLink></template>
  </EmptyState>
</template>
