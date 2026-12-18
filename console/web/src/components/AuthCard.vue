<script setup lang="ts">
/** The auth card (sketch blocks.js:13, base.css `.auth-*`): brand, title, then the screen's content. A form when
 *  `form` is set. */
import { Share2 } from '@lucide/vue';

withDefaults(defineProps<{ title: string; form?: boolean }>(), { form: false });
const emit = defineEmits<{ submit: [] }>();
</script>

<template>
  <div class="auth-wrap">
    <component :is="form ? 'form' : 'div'" class="auth-card" :novalidate="form || undefined" data-auth-card @submit.prevent="emit('submit')">
      <div class="auth-brand"><Share2 class="ic" :size="20" aria-hidden="true" /><span>Steward Console</span></div>
      <h1>{{ title }}</h1>
      <slot />
    </component>
  </div>
</template>
