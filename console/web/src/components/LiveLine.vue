<script setup lang="ts">
/** The live line (sketch blocks.js:113-115): "Live · updated N s ago" while the browser's stream is open; "Live updates
 *  paused. Reconnecting in N s" with Reconnect while it is not, counting down to the live client's real next attempt
 *  (plan §10.7 rows 11 and 45). */
import { computed } from 'vue';
import { Pause, Radio } from '@lucide/vue';
import { liveState } from '@/live/state';
import { reconnectLive } from '@/live/useLive';
import { useNow } from '@/lib/now';

const props = defineProps<{ updatedAt: number }>();
const now = useNow();
const s = computed(() => liveState.value);
// the shared clock ticks once a second; a state change in between reads the real time (the countdown starts at the
// real wait: 2, 4, 8 s …)
const at = (): number => Math.max(now.value, Date.now());
const ago = computed(() => Math.max(1, Math.round((at() - props.updatedAt) / 1000)));
const inS = computed(() => (s.value.status === 'paused' ? Math.max(0, Math.ceil((s.value.retryAt - at()) / 1000)) : 0));
const lost = computed(() => s.value.status === 'paused' || s.value.status === 'stopped');
</script>

<template>
  <span v-if="lost" class="live live-lost" role="status" data-live="paused"><Pause class="ic" :size="14" aria-hidden="true" />Live updates paused. Reconnecting in {{ inS }} s<button type="button" class="btn btn-ghost btn-sm" data-action="reconnect" @click="reconnectLive">Reconnect</button></span>
  <span v-else class="live" role="status" data-live="live"><Radio class="ic" :size="14" aria-hidden="true" />Live<span class="muted small" data-ago>updated {{ ago }} s ago</span></span>
</template>
