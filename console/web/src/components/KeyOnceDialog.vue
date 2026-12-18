<script setup lang="ts">
/** The new key, shown once (sketch admin.js:109): warning, the secret with Copy, key id / scope / project, the
 *  exporter snippet, Done. */
import { TriangleAlert } from '@lucide/vue';
import { Alert } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import AppDialog from './AppDialog.vue';
import ConnectSnippet from './ConnectSnippet.vue';
import CopyButton from './CopyButton.vue';

const open = defineModel<boolean>('open', { required: true });
defineProps<{ secret: string; keyId: string; scope: string; projectId: string }>();
</script>

<template>
  <AppDialog v-model:open="open" title="Key created" wide>
    <Alert variant="warning" role="status"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>Copy this key now.</strong><p>This is the only time it is shown. Only its hash is stored.</p></div></Alert>
    <div class="secret"><code class="mono" data-secret>{{ secret }}</code><CopyButton :text="secret" label="Copy key" /></div>
    <p class="muted small">Key id <span class="mono">{{ keyId }}</span> · scope {{ scope }} · project <span class="mono">{{ projectId }}</span></p>
    <ConnectSnippet :project-id="projectId" />
    <template #actions><Button @click="open = false">Done</Button></template>
  </AppDialog>
</template>
