<script setup lang="ts">
/** The one line members see instead of admin actions (sketch core.js:142; screen contract §0). */
import { Lock } from '@lucide/vue';
</script>

<template>
  <p class="member-note" data-member-note><Lock class="ic" :size="14" aria-hidden="true" />Members can view this page. An admin makes changes.</p>
</template>
