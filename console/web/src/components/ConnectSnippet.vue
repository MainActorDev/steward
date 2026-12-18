<script setup lang="ts">
/** The exporter snippet for one project (sketch blocks.js:103-107); the URL is this Console's own origin (plan §10.7
 *  row 15: the Console is served at its public URL). */
import { computed } from 'vue';
import { vScrollFocus } from '@/lib/scrollFocus';

const props = defineProps<{ projectId: string }>();
const url = computed(() => `${window.location.origin}/v1/events`);
const code = computed(() => `const exporter = consoleExporter({
  url: '${url.value}',
  key: process.env.STEWARD_CONSOLE_KEY,
});
createTelemetry({ projectId: '${props.projectId}', observers: [exporter.observe] });`);
</script>

<template>
  <pre v-scroll-focus class="code" data-snippet><code>{{ code }}</code></pre>
</template>
