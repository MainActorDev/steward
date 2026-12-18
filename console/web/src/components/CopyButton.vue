<script setup lang="ts">
/** Copy a value (sketch core.js:141): a ghost icon button with its label as name and title; toasts "Copied". */
import { Copy } from '@lucide/vue';
import { toast } from 'vue-sonner';
import { Button } from '@/components/ui/button';

const props = withDefaults(defineProps<{ text: string; label?: string }>(), { label: 'Copy' });
async function copy(): Promise<void> {
  try { await navigator.clipboard.writeText(props.text); } catch { /* blocked: the value stays selectable on screen */ }
  toast('Copied');
}
</script>

<template>
  <Button type="button" variant="ghost" size="icon-sm" :aria-label="label" :title="label" data-copy @click="copy">
    <Copy class="ic" :size="14" aria-hidden="true" />
  </Button>
</template>
