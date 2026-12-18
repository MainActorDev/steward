<script setup lang="ts">
/** A refused form (sketch blocks.js:45): what happened, how to fix it, `status CODE` in mono. */
import { CircleX } from '@lucide/vue';
import { Alert } from '@/components/ui/alert';

defineProps<{ message: string; fix?: string | null; code: string }>();
</script>

<template>
  <Alert variant="danger" role="alert" data-form-alert :data-code="code">
    <CircleX class="ic" :size="16" aria-hidden="true" />
    <div><strong>{{ message }}</strong><p v-if="fix">{{ fix }}</p><p class="mono small">{{ code }}</p></div>
  </Alert>
</template>
