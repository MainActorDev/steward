<script setup lang="ts">
/** Sketch A's dialog anatomy (core.js:147-153: title + close, body, actions) on the Reka Dialog copy, which also traps
 *  focus and returns it to the opener (plan §10.7 row 43; the sketch moved focus but did not trap it). */
import { X } from '@lucide/vue';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const open = defineModel<boolean>('open', { required: true });
// `locked` (steward serve S5, review M2): while a save is in flight nothing closes the dialog (Escape, the backdrop, the ×),
// so its answer always lands in the dialog
const props = withDefaults(defineProps<{ title: string; wide?: boolean; description?: string; returnFocus?: HTMLElement | null; locked?: boolean }>(), { wide: false, returnFocus: null, locked: false });
function setOpen(v: boolean): void { if (!v && props.locked) return; open.value = v; }

// focus goes to the first field or action, never the header's Close (sketch core.js:151: input, select, textarea, then a
// button other than Close)
function onOpenFocus(e: Event): void {
  const root = (e.target as HTMLElement | null) ?? null;
  const first = root?.querySelector<HTMLElement>('.dlg-body input:not([disabled]), .dlg-body select:not([disabled]), .dlg-body textarea:not([disabled]), .dlg-body button:not([disabled]), .dlg-foot button:not([disabled])');
  if (first) { e.preventDefault(); first.focus(); }
}
// a dialog opened from a menu item returns focus to the menu's button (the item is gone; plan §10.7 row 43)
function onCloseFocus(e: Event): void {
  if (props.returnFocus?.isConnected) { e.preventDefault(); props.returnFocus.focus(); }
}
</script>

<template>
  <Dialog :open="open" @update:open="setOpen">
    <DialogContent :show-close-button="false" :class="cn(wide && 'dlg-wide')" data-dialog @open-auto-focus="onOpenFocus" @close-auto-focus="onCloseFocus">
      <div class="dlg-head">
        <DialogTitle as="h2">{{ title }}</DialogTitle>
        <DialogClose as-child><Button variant="ghost" size="icon-sm" aria-label="Close" :disabled="locked"><X class="ic" :size="16" aria-hidden="true" /></Button></DialogClose>
      </div>
      <DialogDescription v-if="description" class="sr">{{ description }}</DialogDescription>
      <div class="dlg-body"><slot /></div>
      <div v-if="$slots.actions" class="dlg-foot"><slot name="actions" /></div>
    </DialogContent>
  </Dialog>
</template>
