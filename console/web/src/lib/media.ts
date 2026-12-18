/** A `min-width` media query as a ref (one listener per call; removed with the component). */
import { getCurrentInstance, onBeforeUnmount, ref, type Ref } from 'vue';

export function useMinWidth(px: number): Ref<boolean> {
  const mq = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(`(min-width: ${px}px)`) : null;
  const on = ref(mq?.matches ?? false);
  if (!mq) return on;
  const f = (e: MediaQueryListEvent): void => { on.value = e.matches; };
  mq.addEventListener('change', f);
  if (getCurrentInstance()) onBeforeUnmount(() => mq.removeEventListener('change', f));
  return on;
}
