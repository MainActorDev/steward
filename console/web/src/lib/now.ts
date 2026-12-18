/** One shared clock for everything that counts on screen (running durations, "updated N s ago", the reconnect
 *  countdown; sketch core.js:212-216 updates them once a second). One interval for the whole app, started on first use. */
import { ref, type Ref } from 'vue';

const now = ref(Date.now());
let timer: ReturnType<typeof setInterval> | null = null;

export function useNow(): Ref<number> {
  if (timer === null && typeof window !== 'undefined') timer = setInterval(() => { now.value = Date.now(); }, 1000);
  return now;
}
