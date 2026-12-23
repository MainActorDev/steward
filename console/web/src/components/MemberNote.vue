<script setup lang="ts">
/** The one line members see instead of admin actions (sketch core.js:142; screen contract §0). A page may word it
 *  itself (Approvals: "Members can view the queue. Admins decide.", approvals.js:159). */
import { Lock } from '@lucide/vue';
</script>

<template>
  <p class="member-note" data-member-note><Lock class="ic" :size="14" aria-hidden="true" /><slot>Members can view this page. An admin makes changes.</slot></p>
</template>
