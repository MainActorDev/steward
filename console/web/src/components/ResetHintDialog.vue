<script setup lang="ts">
/** Reset password (sketch admin.js:130): resets are made on the server; the dialog shows the CLI command to copy. */
import { computed } from 'vue';
import { Button } from '@/components/ui/button';
import AppDialog from './AppDialog.vue';
import CopyButton from './CopyButton.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{ email: string }>();
const cmd = computed(() => `docker compose exec console steward-console admin reset ${props.email}`);
</script>

<template>
  <AppDialog v-model:open="open" title="Reset password">
    <p>Password resets are made on the server, so a stolen admin session can't take over accounts. Run:</p>
    <div class="secret"><code class="mono">{{ cmd }}</code><CopyButton :text="cmd" label="Copy command" /></div>
    <p class="muted small">It prints a link valid for 1 hour.</p>
    <template #actions><Button @click="open = false">Done</Button></template>
  </AppDialog>
</template>
