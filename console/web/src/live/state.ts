/** The live client's connection state for the screens that draw the live line (stage 3.3, blocks.js:113-115). */
import { ref } from 'vue';
import type { LiveState } from './client';

export const liveState = ref<LiveState>({ status: 'connecting' });
