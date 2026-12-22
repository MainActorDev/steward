<script setup lang="ts">
/** The signing secret, shown once (sketch budgets.js:169 `reveal`; contract §18.5 "Secret once"): the warning, the
 *  `whsec_…` value with Copy, "I copied it". The value lives only in the caller's ref and this dialog's DOM: the caller
 *  sets it to null when the dialog closes (plan 13b done-when 3: gone after close, never in `localStorage` or the URL). */
import { TriangleAlert } from '@lucide/vue';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import AppDialog from './AppDialog.vue';
import CopyButton from './CopyButton.vue';

const open = defineModel<boolean>('open', { required: true });
defineProps<{ title: string; secret: string | null }>();
</script>

<template>
  <AppDialog v-model:open="open" :title="title" wide>
    <Alert variant="warning"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>Copy the signing secret now. You won't see it again.</strong><p>Your receiver uses it to check the <span class="mono">webhook-signature</span> header.</p></div></Alert>
    <div v-if="secret" class="secret bu-secret"><code class="mono" data-secret>{{ secret }}</code><CopyButton :text="secret" label="Copy secret" /></div>
    <template #actions><Button data-copied @click="open = false">I copied it</Button></template>
  </AppDialog>
</template>
