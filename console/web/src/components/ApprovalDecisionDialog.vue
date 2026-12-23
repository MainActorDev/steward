<script setup lang="ts">
/** The three decision dialogs of pick A1 (sketch approvals.js:164-178; plan §11.1 rows 4–6), one component:
 *  - approve: "Approve <tool>?" — "The app runs <tool> with the arguments as shown. m:ss left." — Cancel · Approve;
 *  - deny: an optional reason (≤ 500 characters, counter), "The model sees “denied by <me>” and this reason." —
 *    Cancel · Deny (danger);
 *  - edit: the stored arguments in a JSON textarea; the client checks JSON, object and 64 KiB before sending; the
 *    server's APPROVAL_EDIT_SECRET / APPROVAL_INVALID show on the field — Cancel · Approve with edits.
 *  Busy: the confirm button is disabled with `aria-busy` and says "…ing"; a second click sends nothing (the page also
 *  guards). Anything else the server refuses shows as a form alert; races are handled by the page (dialog closes). */
import { computed, nextTick, ref, watch } from 'vue';
import { CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import type { ApprovalRow } from '@/api/types';
import type { DecisionBody } from '@/api/queries';
import { checkEdit, mmss, REASON_MAX } from '@/approvals';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';

export type DecisionKind = 'approve' | 'deny' | 'edit';
const open = defineModel<boolean>('open', { required: true });
const props = withDefaults(defineProps<{
  kind: DecisionKind; approval: ApprovalRow; left: number; me: string; busy?: boolean;
  fieldError?: string | null; alert?: { message: string; fix?: string | null; code: string } | null;
}>(), { busy: false, fieldError: null, alert: null });
const emit = defineEmits<{ submit: [body: DecisionBody] }>();

const reason = ref('');
const text = ref('');
const localError = ref<string | null>(null);
// a fresh dialog starts from the stored arguments and an empty reason
watch(() => [open.value, props.approval.id, props.kind] as const, ([o]) => { if (o) { reason.value = ''; text.value = props.approval.args; localError.value = null; } }, { immediate: true });
watch(text, () => { localError.value = null; });
const editError = computed(() => localError.value ?? props.fieldError);
// an edit error keeps the field focused with its message, as the sketch draws it (approvals.js:177)
const field = ref<HTMLTextAreaElement | null>(null);
// the server's message arrives while the field is still disabled (busy): focus it once it is enabled again
watch(() => [props.fieldError, props.busy] as const, ([e, b]) => { if (e && !b) void nextTick(() => field.value?.focus()); });

const title = computed(() => (props.kind === 'approve' ? `Approve ${props.approval.tool}?` : props.kind === 'deny' ? `Deny ${props.approval.tool}?` : `Edit arguments of ${props.approval.tool}`));
const label = computed(() => (props.kind === 'approve' ? (props.busy ? 'Approving…' : 'Approve') : props.kind === 'deny' ? (props.busy ? 'Denying…' : 'Deny') : (props.busy ? 'Approving…' : 'Approve with edits')));

function submit(): void {
  if (props.busy) return;
  if (props.kind === 'approve') { emit('submit', { decision: 'approve' }); return; }
  if (props.kind === 'deny') { emit('submit', { decision: 'deny', ...(reason.value.trim() ? { reason: reason.value } : {}) }); return; }
  const r = checkEdit(text.value);
  if (!r.ok) { localError.value = r.error; void nextTick(() => field.value?.focus()); return; }
  emit('submit', { decision: 'edit', args: r.args });
}
</script>

<template>
  <AppDialog v-model:open="open" :title="title" :wide="kind === 'edit'">
    <FormAlert v-if="alert" :message="alert.message" :fix="alert.fix ?? null" :code="alert.code" />
    <p v-if="kind === 'approve'">The app runs <span class="mono">{{ approval.tool }}</span> with the arguments as shown. <span data-ap-dialog-left>{{ mmss(left) }}</span> left.</p>
    <div v-else-if="kind === 'deny'" class="field">
      <label for="ap-reason">Reason <span class="muted">(optional)</span></label>
      <textarea id="ap-reason" v-model="reason" rows="3" :maxlength="REASON_MAX" :disabled="busy" :aria-invalid="fieldError ? 'true' : undefined" :aria-describedby="fieldError ? 'ap-reason-m' : 'ap-reason-h'"></textarea>
      <p v-if="fieldError" id="ap-reason-m" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ fieldError }}</p>
      <p id="ap-reason-h" class="field-hint">The model sees “denied by {{ me }}” and this reason. <span class="mono ap-count" data-ap-count>{{ reason.length }} / {{ REASON_MAX }}</span></p>
    </div>
    <div v-else class="field">
      <label for="ap-edit">Arguments (JSON object)</label>
      <textarea id="ap-edit" ref="field" v-model="text" rows="7" spellcheck="false" :disabled="busy" :aria-invalid="editError ? 'true' : undefined" :aria-describedby="editError ? 'ap-edit-m' : 'ap-edit-h'"></textarea>
      <p v-if="editError" id="ap-edit-m" class="field-msg" data-ap-edit-error><CircleX class="ic" :size="12" aria-hidden="true" />{{ editError }}</p>
      <p v-else id="ap-edit-h" class="field-hint">The tool runs with these arguments instead of the model's. At most 64 KiB.</p>
    </div>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button :variant="kind === 'deny' ? 'destructive' : 'default'" type="button" :disabled="busy" :aria-busy="busy || undefined" data-ap-confirm @click="submit">{{ label }}</Button>
    </template>
  </AppDialog>
</template>
