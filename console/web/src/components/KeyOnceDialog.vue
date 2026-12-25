<script setup lang="ts">
/** The new key, shown once (sketch admin.js:109): warning, the secret with Copy, key id / scope / project, the
 *  exporter snippet, Done. 9.4 (contract §21.3, sketch reach.js:224 serveOnce): a `serve` key is titled "Serve key
 *  created", shows "Key id … · scope serve" and what a serve key is for, and no exporter snippet (it cannot send data). */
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
  <AppDialog v-model:open="open" :title="scope === 'serve' ? 'Serve key created' : 'Key created'" wide>
    <Alert variant="warning" role="status"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>Copy this key now.</strong><p>This is the only time it is shown. Only its hash is stored.</p></div></Alert>
    <div class="secret"><code class="mono" data-secret>{{ secret }}</code><CopyButton :text="secret" label="Copy key" /></div>
    <template v-if="scope === 'serve'">
      <p class="muted small" data-key-meta>Key id <span class="mono">{{ keyId }}</span> · scope <span class="mono">serve</span></p>
      <p data-serve-help>Give this key to a caller of <span class="mono">steward serve</span>. It cannot send data. <span class="mono">steward serve</span> checks it with <span class="mono">POST /v1/serve/authorize</span> using its own ingest key; a revoke reaches it within 60 s.</p>
    </template>
    <template v-else>
      <p class="muted small" data-key-meta>Key id <span class="mono">{{ keyId }}</span> · scope {{ scope }} · project <span class="mono">{{ projectId }}</span></p>
      <ConnectSnippet :project-id="projectId" />
    </template>
    <template #actions><Button @click="open = false">Done</Button></template>
  </AppDialog>
</template>
