<script setup lang="ts">
/** An invite link, shown once (sketch admin.js:117, :129): who to send it to, the URL with Copy, until when it works. */
import { Button } from '@/components/ui/button';
import { abs } from '@/format';
import AppDialog from './AppDialog.vue';
import CopyButton from './CopyButton.vue';

const open = defineModel<boolean>('open', { required: true });
withDefaults(defineProps<{ name: string; url: string; expiresAt: string; renewed?: boolean }>(), { renewed: false });
</script>

<template>
  <AppDialog v-model:open="open" :title="renewed ? 'New invite link' : 'Invite link'" wide>
    <p v-if="renewed" class="muted small">The previous link for this user stops working.</p>
    <p>Send this link to <strong>{{ name }}</strong> yourself; the Console sends no email.</p>
    <div class="secret"><code class="mono" data-invite-url>{{ url }}</code><CopyButton :text="url" label="Copy invite link" /></div>
    <p class="muted small">Valid for 24 hours, until {{ abs(expiresAt) }}. It works once.</p>
    <template #actions><Button @click="open = false">Done</Button></template>
  </AppDialog>
</template>
