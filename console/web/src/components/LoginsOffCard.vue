<script setup lang="ts">
/** Logins off (sketch blocks.js:14): nothing to sign in to. "Open runs" opens the landing page: the last project's
 *  Runs (Projects while there is no project). */
import { RouterLink } from 'vue-router';
import AuthCard from './AuthCard.vue';
</script>

<template>
  <AuthCard title="Logins are off">
    <p class="muted">This Console runs in local mode (<span class="mono">STEWARD_CONSOLE_LOGINS=off</span>) and answers only on this machine. There is nothing to sign in to.</p>
    <div class="row-gap"><RouterLink class="btn btn-primary" to="/">Open runs</RouterLink></div>
  </AuthCard>
</template>
