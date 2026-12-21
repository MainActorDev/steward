<script setup lang="ts">
/** A destructive confirmation (sketch admin.js:111,131,133): the body says what happens, Cancel + a button that names
 *  the verb. A refused change shows its problem above the actions; the dialog stays open. */
import { Button } from '@/components/ui/button';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';

const open = defineModel<boolean>('open', { required: true });
withDefaults(defineProps<{ title: string; confirmLabel: string; wide?: boolean; busy?: boolean; disabled?: boolean; error?: { message: string; fix?: string | null; code: string } | null }>(), { wide: false, busy: false, disabled: false, error: null });
const emit = defineEmits<{ confirm: [] }>();
</script>

<template>
  <AppDialog v-model:open="open" :title="title" :wide="wide">
    <FormAlert v-if="error" :message="error.message" :fix="error.fix" :code="error.code" />
    <slot />
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button variant="destructive" type="button" :disabled="busy || disabled" :aria-busy="busy || undefined" data-confirm @click="emit('confirm')">{{ confirmLabel }}</Button>
    </template>
  </AppDialog>
</template>
