<script setup lang="ts">
/** A labelled field (sketch blocks.js:10): label, input, then the error (`field-msg`, wired by aria-describedby) or the
 *  hint. */
import { CircleX } from '@lucide/vue';
import { Input } from '@/components/ui/input';

const model = defineModel<string>({ default: '' });
withDefaults(defineProps<{ id: string; label: string; type?: string; autocomplete?: string; disabled?: boolean; error?: string | null; hint?: string | null; mono?: boolean }>(), { type: 'text', disabled: false, error: null, hint: null, mono: false });
</script>

<template>
  <div class="field" :class="{ 'field-err': !!error }">
    <label :for="id">{{ label }}</label>
    <Input :id="id" v-model="model" :name="id" :type="type" :class="{ mono }" :autocomplete="autocomplete" :disabled="disabled" :aria-invalid="error ? 'true' : undefined" :aria-describedby="error ? `${id}-e` : hint || $slots.hint ? `${id}-h` : undefined" />
    <p v-if="error" :id="`${id}-e`" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ error }}</p>
    <p v-else-if="hint || $slots.hint" :id="`${id}-h`" class="field-hint"><slot name="hint">{{ hint }}</slot></p>
  </div>
</template>
