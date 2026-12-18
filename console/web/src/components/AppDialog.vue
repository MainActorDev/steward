<script setup lang="ts">
/** Sketch A's dialog anatomy (core.js:147-153: title + close, body, actions) on the Reka Dialog copy, which also traps
 *  focus and returns it to the opener (plan §10.7 row 43; the sketch moved focus but did not trap it). */
import { X } from '@lucide/vue';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';

const open = defineModel<boolean>('open', { required: true });
withDefaults(defineProps<{ title: string; wide?: boolean; description?: string }>(), { wide: false });
</script>

<template>
  <Dialog v-model:open="open">
    <DialogContent :show-close-button="false" :class="cn(wide && 'dlg-wide')" data-dialog>
      <div class="dlg-head">
        <DialogTitle as="h2">{{ title }}</DialogTitle>
        <DialogClose as-child><Button variant="ghost" size="icon-sm" aria-label="Close"><X class="ic" :size="16" aria-hidden="true" /></Button></DialogClose>
      </div>
      <DialogDescription v-if="description" class="sr">{{ description }}</DialogDescription>
      <div class="dlg-body"><slot /></div>
      <div v-if="$slots.actions" class="dlg-foot"><slot name="actions" /></div>
    </DialogContent>
  </Dialog>
</template>
