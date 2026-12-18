<script setup lang="ts">
/** The System banners (sketch admin.js:79-81): one callout per problem, danger as an alert, warnings as status, each
 *  with its icon and words (never colour alone). */
import { CircleX, TriangleAlert } from '@lucide/vue';
import type { BannerText } from '@/system';

defineProps<{ banners: BannerText[] }>();
</script>

<template>
  <div v-for="b in banners" :key="b.code" class="callout" :class="`callout-${b.level}`" :role="b.level === 'danger' ? 'alert' : 'status'" :data-banner="b.code">
    <CircleX v-if="b.level === 'danger'" class="ic" :size="16" aria-hidden="true" /><TriangleAlert v-else class="ic" :size="16" aria-hidden="true" />
    <div><strong>{{ b.title }}</strong><p>{{ b.body }}</p></div>
  </div>
</template>
