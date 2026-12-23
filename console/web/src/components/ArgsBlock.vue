<script setup lang="ts">
/** The arguments of a waiting tool call (sketch approvals.js:84-88): the stored, redacted TEXT verbatim — never parsed
 *  or pretty-printed (p4: a credential marker can leave it invalid JSON; Done-when 7) — with the redaction markers
 *  marked, a Copy button, and the "N values redacted" / "cut at 64 KiB" notes. Rendered as text nodes only. */
import { computed } from 'vue';
import { Info, Lock } from '@lucide/vue';
import type { ApprovalRow } from '@/api/types';
import { argBytes, argPieces } from '@/approvals';
import { bytes } from '@/format';
import CopyButton from './CopyButton.vue';

const props = defineProps<{ approval: Pick<ApprovalRow, 'id' | 'args' | 'argsRedactions' | 'argsTruncated'>; labelId: string }>();
const pieces = computed(() => argPieces(props.approval.args));
</script>

<template>
  <div class="ap-args" data-args>
    <div class="ap-args-h"><span :id="labelId" class="small muted">Arguments · verbatim, as the app sent them</span><CopyButton :text="approval.args" label="Copy arguments" /></div>
    <pre class="code ap-pre" :aria-labelledby="labelId" tabindex="0" data-args-text><template v-for="(p, i) in pieces" :key="i"><mark v-if="p.mark" class="ap-mark">{{ p.text }}</mark><template v-else>{{ p.text }}</template></template></pre>
    <p v-if="approval.argsRedactions || approval.argsTruncated" class="ap-notes small" data-args-notes>
      <span v-if="approval.argsRedactions" data-note="redacted"><Lock class="ic" :size="12" aria-hidden="true" />{{ approval.argsRedactions }} {{ approval.argsRedactions === 1 ? 'value' : 'values' }} redacted</span>
      <span v-if="approval.argsTruncated" data-note="cut"><Info class="ic" :size="12" aria-hidden="true" />cut at 64 KiB ({{ bytes(argBytes(approval.args)) }} shown)</span>
    </p>
  </div>
</template>
