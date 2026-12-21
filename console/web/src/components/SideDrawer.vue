<script setup lang="ts">
/** The right drawer of sketch A (variant-a.js:75, :126; variant-a.css:58-66): a scrim and a non-modal panel
 *  (`aria-modal="false"`, as drawn: the list behind stays usable). Esc or the scrim closes it; focus moves in on open
 *  (to `[data-autofocus]`, else the panel) and goes back to `returnTo` (the row that opened it) on close. */
import { nextTick, onBeforeUnmount, onMounted, ref } from 'vue';

// two roots (scrim + panel): the caller's attributes (`data-peek`, `data-session-drawer`) go on the panel
defineOptions({ inheritAttrs: false });
const props = withDefaults(defineProps<{ label: string; wide?: boolean; returnTo?: string | null }>(), { wide: false, returnTo: null });
const emit = defineEmits<{ close: [] }>();
const panel = ref<HTMLElement | null>(null);
const opener = typeof document !== 'undefined' ? (document.activeElement as HTMLElement | null) : null;

function onKey(e: KeyboardEvent): void {
  // a menu, popover or dialog above the drawer takes its own Esc first
  if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"][aria-modal="true"], [role="menu"], [data-dialog]')) return;
  emit('close');
}
onMounted(() => {
  document.addEventListener('keydown', onKey);
  void nextTick(() => { (panel.value?.querySelector<HTMLElement>('[data-autofocus]') ?? panel.value)?.focus(); });
});
onBeforeUnmount(() => {
  document.removeEventListener('keydown', onKey);
  const back = (props.returnTo ? document.querySelector<HTMLElement>(props.returnTo) : null) ?? (opener && document.contains(opener) ? opener : null);
  if (back) setTimeout(() => back.focus(), 0);
});
</script>

<template>
  <div class="a-drawer-scrim" data-drawer-scrim @click="emit('close')"></div>
  <aside ref="panel" class="a-drawer" :class="{ 'a-drawer-wide': wide }" role="dialog" aria-modal="false" :aria-label="label" tabindex="-1" data-drawer v-bind="$attrs">
    <slot />
  </aside>
</template>
