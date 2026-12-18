<script setup lang="ts">
/** Status as icon + word + colour, never colour alone (DESIGN.md; sketch core.js:120-126). Unknown statuses show raw
 *  in the neutral tone. */
import { computed, type Component } from 'vue';
import { Ban, CircleCheck, CircleDashed, CirclePause, CircleX, Clock, Info, OctagonMinus, TriangleAlert } from '@lucide/vue';
import { Badge } from '@/components/ui/badge';

import { STATUS, type Tone } from './status';

const props = defineProps<{ status: string; label?: string }>();
const ICONS: Record<string, Component> = { ok: CircleCheck, running: Clock, error: CircleX, denied: Ban, aborted: OctagonMinus, abandoned: CircleDashed, paused: CirclePause, warn: TriangleAlert, info: Info };

const spec = computed(() => STATUS[props.status] ?? (['neutral', 'info', props.status] as [Tone, string, string]));
</script>

<template>
  <Badge as="span" :variant="spec[0]" :data-status="status">
    <component :is="ICONS[spec[1]] ?? Info" class="ic" :size="12" aria-hidden="true" />
    <span>{{ label ?? spec[2] }}</span>
  </Badge>
</template>
