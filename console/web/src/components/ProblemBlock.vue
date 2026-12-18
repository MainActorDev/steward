<script setup lang="ts">
/** A failed read (sketch core.js:129-136): title, the server's detail, the fix, then `status code`, the request id and
 *  the `Retry-After` seconds, plus Retry. The rest of the shell stays usable. */
import { computed } from 'vue';
import { CircleX, RefreshCw } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem } from '@/api/client';
import { problemText } from '@/api/problems';

const props = defineProps<{ error: unknown; retry?: (() => void) | null }>();
const p = computed(() => (props.error instanceof ApiProblem ? props.error : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' })));
const text = computed(() => (p.value.code === 'NETWORK' ? { title: "Couldn't reach the Console", fix: 'Check that the Console is running and reachable, then retry.' } : problemText(p.value)));
</script>

<template>
  <div class="problem" role="alert" data-problem :data-code="p.code">
    <div class="problem-head"><CircleX class="ic" :size="16" aria-hidden="true" /><strong>{{ text.title }}</strong></div>
    <p v-if="p.detail">{{ p.detail }}</p>
    <p v-if="text.fix" class="muted">{{ text.fix }}</p>
    <div class="problem-meta">
      <span v-if="p.status" class="mono">{{ p.status }} {{ p.code }}</span>
      <span v-if="p.requestId" class="mono">request {{ p.requestId }}</span>
      <span v-if="p.retryAfter !== null">Retry after {{ p.retryAfter }} s</span>
    </div>
    <div v-if="retry" class="row-gap"><Button variant="secondary" @click="retry()"><RefreshCw class="ic" :size="14" aria-hidden="true" />Retry</Button></div>
  </div>
</template>
