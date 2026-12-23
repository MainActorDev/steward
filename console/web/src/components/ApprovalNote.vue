<script setup lang="ts">
/** The approval note on the run page, the run peek and the gated tool span's detail (sketch approvals.js:199-232; plan
 *  §11.1 row 9, Done-when 10), from the trace's `approval` field: while it waits, "Waiting for approval: <tool>" with
 *  the time left (on the server's clock, from the inbox answer) and "Open in Approvals" (the inbox row); afterwards the
 *  decision ("Approved by X", "Denied by X: “reason”", "Approved by X, too late: not run" from `outcome`, timed out,
 *  cancelled) with a link to History. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import { Ban, CirclePause, Info } from '@lucide/vue';
import { fetchApprovals, keys } from '@/api/queries';
import type { SpanRow } from '@/api/types';
import { decidedNote, denyReason, mmss, serverNow, spanTool, timeLeft, type SpanApproval } from '@/approvals';
import { useNow } from '@/lib/now';
import { serverOffset } from '@/lib/serverClock';

const props = withDefaults(defineProps<{ span: SpanRow & { approval: SpanApproval }; projectId: string; inSpan?: boolean }>(), { inSpan: false });
const local = useNow();
const a = computed(() => props.span.approval);
const tool = computed(() => spanTool(props.span));
const pending = computed(() => a.value.state === 'pending');
// the inbox answer (the nav badge's query) gives the server's clock for the waiting note's countdown
const inbox = useQuery({ queryKey: computed(() => keys.approvals(props.projectId, 'pending')), queryFn: () => fetchApprovals(props.projectId, 'pending'), enabled: pending });
// D24: the inbox answer's `now` (ms); else the server's `Date` header offset (whole seconds); else the browser's clock
const left = computed(() => {
  const d = inbox.data.value;
  if (d) return timeLeft(a.value, serverNow(d.now, inbox.dataUpdatedAt.value, local.value));
  return timeLeft(a.value, local.value + (serverOffset() ?? 0));
});
const note = computed(() => decidedNote(a.value, tool.value, denyReason(props.span, a.value.decidedBy)));
const pid = computed(() => encodeURIComponent(props.projectId));
</script>

<template>
  <div v-if="pending" class="callout callout-info ap-runnote" :class="{ 'ap-spannote': inSpan }" role="status" data-approval-note="pending">
    <CirclePause class="ic" :size="16" aria-hidden="true" />
    <div><strong>Waiting for approval: <span class="mono">{{ tool }}</span></strong><p><span data-ap-left>{{ mmss(left) }}</span> left. The run continues when an admin decides. <RouterLink class="link" :to="`/p/${pid}/approvals?ap=${encodeURIComponent(a.id)}`">Open in Approvals</RouterLink></p></div>
  </div>
  <div v-else class="callout ap-runnote" :class="[`callout-${note.tone}`, { 'ap-spannote': inSpan }]" role="status" :data-approval-note="a.outcome ?? a.state">
    <Ban v-if="note.icon === 'denied'" class="ic" :size="16" aria-hidden="true" /><Info v-else class="ic" :size="16" aria-hidden="true" />
    <div><strong :title="a.decidedBy ?? undefined">{{ note.title }}</strong><p>{{ note.body }} <RouterLink class="link" :to="`/p/${pid}/approvals`">History</RouterLink></p></div>
  </div>
</template>
