<script setup lang="ts">
/** A run's agent version (sketch agents.js:121-128, :147-148; screen contract §19.10): `v3` (mono; with `link`, to the
 *  version page) or "Version 3" (`long`, the run page and peek), "Fallback config" (muted italic, with why in the
 *  title), any other string as mono text titled "Not a Console version number", and for none a screen-reader-only
 *  "none" (the cell reads empty). */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { FALLBACK_TITLE, TEXT_VERSION_TITLE, runVersion } from '@/agents';

const props = withDefaults(defineProps<{ version: string | null; agentId: string | null; pid: string; link?: boolean; long?: boolean }>(), { link: false, long: false });
const v = computed(() => runVersion(props.version));
const label = computed(() => (v.value.kind === 'number' ? (props.long ? `Version ${v.value.n}` : `v${v.value.n}`) : ''));
const href = computed(() => (v.value.kind === 'number' && props.agentId ? `/p/${encodeURIComponent(props.pid)}/agents/${encodeURIComponent(props.agentId)}/versions/${v.value.n}` : null));
</script>

<template>
  <span v-if="v.kind === 'none'" class="muted sr-only">none</span>
  <span v-else-if="v.kind === 'fallback'" class="muted ag-fallback" :title="FALLBACK_TITLE" data-run-version="fallback">Fallback config</span>
  <span v-else-if="v.kind === 'text'" class="mono" :title="TEXT_VERSION_TITLE" data-run-version="text">{{ v.text }}</span>
  <RouterLink v-else-if="link && href" class="link mono" :to="href" :title="`${agentId} version ${v.kind === 'number' ? v.n : ''}`" data-run-version="number">{{ label }}</RouterLink>
  <span v-else class="mono" data-run-version="number">{{ label }}</span>
</template>
