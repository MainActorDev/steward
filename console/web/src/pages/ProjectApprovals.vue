<script setup lang="ts">
/** Approvals (owner pick A1, sketch approvals.js:115-162; plan §11.1 rows 2–3a, §6.4): the project's tool calls waiting
 *  for a person, soonest expiry first; a row opens the call in the right drawer (`?ap=<id>`, the run peek's grammar).
 *  Times count on the server's clock (its `now` in the answer, Done-when 5). States: loading (skeleton rows), error
 *  (problem + Retry), empty (how apps gate tools), "500 of N" past the list cap, the 503 "database busy" callout over
 *  the last list, and the member view (no actions, "Admins decide"). Decisions (chunk B, rows 4–7): Approve → a
 *  confirm dialog, Deny with an optional reason, Edit then approve; a race (409 already decided / expired / cancelled,
 *  the countdown reaching 0:00, or the live refetch dropping the open row) closes the dialog and the drawer and says
 *  what happened above the list. The live `approvals` event refetches the list (useLive.ts, Done-when 6). */
import { computed, nextTick, ref, watch } from 'vue';
import { useMutation, useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { RouterLink, useRoute, useRouter } from 'vue-router';
import { Info, TriangleAlert } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import { ApiProblem } from '@/api/client';
import { decideApproval, fetchApprovals, keys, type DecisionBody } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { ApprovalRow, Me } from '@/api/types';
import { personName, historyNote, historyPill, alreadyDecided, approvedNotice, argNote, cancelledNotice, expiredNotice, goneDecidedNotice, isSoon, mmss, refusal, serverNow, timeLeft, waitingCount, type Notice } from '@/approvals';
import { abs, dur, mid, rel } from '@/format';
import { useNow } from '@/lib/now';
import ApprovalDecisionDialog, { type DecisionKind } from '@/components/ApprovalDecisionDialog.vue';
import ApprovalDrawer from '@/components/ApprovalDrawer.vue';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import StatusPill from '@/components/StatusPill.vue';

const props = defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const local = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const pid = computed(() => String(route.params['projectId']));
// the shell's nav badge reads the same key (extra E1)
const q = useQuery({ queryKey: computed(() => keys.approvals(pid.value, 'pending')), queryFn: () => fetchApprovals(pid.value, 'pending') });
const data = computed(() => q.data.value ?? null);
const list = computed<ApprovalRow[]>(() => data.value?.approvals ?? []);
// the server's clock: its `now` at the answer + the time since the answer arrived (never the browser's own date)
const nowServer = computed(() => (data.value ? serverNow(data.value.now, q.dataUpdatedAt.value, local.value) : local.value));
const left = (a: ApprovalRow): number => timeLeft(a, nowServer.value);
// a failed refetch keeps the last list: a 503 shows the "database busy" callout above it (§11.1 row 2)
const busy = computed(() => (data.value && q.isError.value && q.error.value instanceof ApiProblem && q.error.value.status === 503 ? q.error.value : null));

const selectedId = computed(() => (typeof route.query['ap'] === 'string' ? route.query['ap'] : null));
const selected = computed(() => (selectedId.value ? list.value.find((a) => a.id === selectedId.value) ?? null : null));
const setAp = (id: string | null): void => {
  const next: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...route.query, ap: id })) if (typeof v === 'string' && v !== '') next[k] = v;
  void router.push({ query: next });
};

// ---------------------------------------------------------------- History (chunk C; approvals.js:147-153)
// newest first; page 1 is a query (the live event refetches it, never an older page), later pages append below it
const hq = useQuery({ queryKey: computed(() => keys.approvals(pid.value, 'decided', null)), queryFn: () => fetchApprovals(pid.value, 'decided', null) });
const histMore = ref<ApprovalRow[]>([]);
const histNext = ref<string | null>(null);
const histLoadingMore = ref(false);
const histMoreError = ref<unknown>(null);
watch(() => hq.data.value, (d) => { histMore.value = []; histNext.value = d?.next ?? null; histMoreError.value = null; }, { immediate: true });
const history = computed<ApprovalRow[]>(() => { const seen = new Set<string>(); return [...(hq.data.value?.approvals ?? []), ...histMore.value].filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true))); });
async function loadMoreHistory(): Promise<void> {
  if (!histNext.value || histLoadingMore.value) return;
  histLoadingMore.value = true; histMoreError.value = null;
  try { const p = await fetchApprovals(pid.value, 'decided', histNext.value); histMore.value = [...histMore.value, ...p.approvals]; histNext.value = p.next; } catch (err) { histMoreError.value = err; } finally { histLoadingMore.value = false; }
}
const noteTitle = (h: ApprovalRow): string | undefined => historyNote(h)?.text;

// ---------------------------------------------------------------- decisions (chunk B)
const qc = useQueryClient();
const notice = ref<Notice | null>(null);
/** the open dialog: which decision on which call (a snapshot of the row, so a refetch that drops it can still say what) */
const dialog = ref<{ kind: DecisionKind; a: ApprovalRow } | null>(null);
const dialogOpen = computed({ get: () => dialog.value !== null, set: (v: boolean) => { if (!v && !decide.isPending.value) closeDialog(); } });
const fieldError = ref<string | null>(null);
const alert = ref<{ message: string; fix: string | null; code: string } | null>(null);
/** ids this tab decided (their disappearance from the list is our own answer, not a race) */
const mine = new Set<string>();

function closeDialog(): void { dialog.value = null; fieldError.value = null; alert.value = null; }
function openDialog(kind: DecisionKind, id: string): void {
  const a = list.value.find((x) => x.id === id);
  if (!a || !isAdmin.value || (kind === 'edit' && !a.editable)) return;
  notice.value = null; fieldError.value = null; alert.value = null;
  dialog.value = { kind, a };
}
/** after a decision or a race: dialog and drawer closed, the notice above the list, the list re-read, focus on the list */
async function finish(n: Notice | null): Promise<void> {
  closeDialog();
  if (n) notice.value = n;
  if (selectedId.value) setAp(null);
  await qc.invalidateQueries({ predicate: (x) => x.queryKey[0] === 'approvals' && x.queryKey[1] === pid.value });
  await nextTick();
  setTimeout(() => { (document.querySelector<HTMLElement>('[data-ap-notice]') ?? document.querySelector<HTMLElement>('#ap-h-wait'))?.focus(); }, 0);
}

const decide = useMutation({
  mutationFn: (v: { a: ApprovalRow; body: DecisionBody }) => decideApproval(pid.value, v.a.id, v.body),
  onSuccess: (_row, v) => {
    mine.add(v.a.id);
    // a repeat answer (200 for the same decision by the same person, a double click that slipped through) is a success too
    const d = v.body.decision;
    if (v.a.appGone) void finish(goneDecidedNotice(v.a.tool, d === 'deny' ? 'denied' : d === 'edit' ? 'edited' : 'approved'));
    else if (d === 'approve') void finish(approvedNotice(v.a.tool));
    else { toast(d === 'deny' ? 'Denied' : 'Approved with edits'); void finish(null); }
  },
  onError: (err, v) => {
    const p = err instanceof ApiProblem ? err : new ApiProblem({ status: 0, code: 'NETWORK', detail: 'The Console did not answer. Check the connection.' });
    const r = refusal(p.code, p.detail, p.body, v.a.tool, nowServer.value);
    if (r.kind === 'notice') { mine.add(v.a.id); void finish(r.notice); return; }
    if (r.kind === 'field' && v.body.decision !== 'approve') { fieldError.value = r.message; return; }
    const t = problemText(p);
    alert.value = { message: t.title, fix: t.fix, code: p.status ? `${p.status} ${p.code}` : p.code };
  },
});
function submit(body: DecisionBody): void {
  // one request per decision: a second click while the first is in flight sends nothing
  if (!dialog.value || decide.isPending.value) return;
  fieldError.value = null; alert.value = null;
  decide.mutate({ a: dialog.value.a, body });
}
const dialogLeft = computed(() => (dialog.value ? timeLeft(dialog.value.a, nowServer.value) : 0));
// the countdown reaching 0:00 while a dialog is open: the call expired (§11.1 row 7, "expired while open")
watch(dialogLeft, (ms) => { if (dialog.value && ms <= 0 && !decide.isPending.value) { mine.add(dialog.value.a.id); void finish(expiredNotice(dialog.value.a.tool)); } });
// the live refetch dropped the open call (someone else decided, it was cancelled or expired): say which, from History
watch(list, async (rows) => {
  const open = dialog.value?.a ?? null;
  if (!open || mine.has(open.id) || decide.isPending.value || rows.some((x) => x.id === open.id)) return;
  mine.add(open.id);
  let n: Notice = { tone: 'info', title: `${open.tool} is no longer waiting`, body: 'The row moved to History.' };
  try {
    const h = await qc.fetchQuery({ queryKey: keys.approvals(pid.value, 'decided', null), queryFn: () => fetchApprovals(pid.value, 'decided', null) });
    const r = h.approvals.find((x) => x.id === open.id);
    if (r?.state === 'expired') n = expiredNotice(open.tool);
    else if (r?.state === 'cancelled') n = cancelledNotice(open.tool);
    else if (r) n = alreadyDecided(open.tool, r.state, r.decidedBy, r.decidedAt, nowServer.value);
  } catch { /* keep the plain notice */ }
  await finish(n);
});
</script>

<template>
  <PageHeader>
    Approvals
    <template #sub><span class="muted">Tool calls waiting for a person · live</span></template>
  </PageHeader>
  <MemberNote v-if="!isAdmin">Members can view the queue. Admins decide.</MemberNote>
  <div v-if="busy" class="callout callout-warning" role="status" data-ap-busy>
    <TriangleAlert class="ic" :size="16" aria-hidden="true" />
    <div><strong>The database is busy ({{ busy.status }} {{ busy.code }})</strong><p>Showing the list from {{ rel(new Date(q.dataUpdatedAt.value).toISOString(), Math.max(local, q.dataUpdatedAt.value)).text }}. The Console retries by itself; decisions may fail until it recovers.</p></div>
  </div>

  <div v-if="notice" class="callout ap-notice" :class="`callout-${notice.tone}`" role="status" tabindex="-1" data-ap-notice>
    <TriangleAlert v-if="notice.tone === 'warning'" class="ic" :size="16" aria-hidden="true" /><Info v-else class="ic" :size="16" aria-hidden="true" />
    <div><strong>{{ notice.title }}</strong><p>{{ notice.body }}</p></div>
  </div>

  <section class="ap-sec" aria-labelledby="ap-h-wait" data-waiting>
    <h2 id="ap-h-wait" class="h-sec" tabindex="-1">Waiting <span v-if="data" class="muted" data-ap-count>({{ waitingCount(data) }})</span> <span class="muted small">· soonest expiry first</span></h2>
    <SkeletonRows v-if="q.isPending.value" :rows="4" :cols="5" />
    <ProblemBlock v-else-if="!data" :error="q.error.value" :retry="() => q.refetch()" title="Couldn't load approvals" />
    <EmptyState v-else-if="!list.length" title="No tool calls are waiting">
      An app asks here when its model calls a tool listed in <span class="mono">approvals.tools</span>. <RouterLink class="link link-inline" :to="`/p/${encodeURIComponent(pid)}/runs`">See docs/console.md, Approvals</RouterLink>.
    </EmptyState>
    <Table v-else class="tbl-click ap-tbl" data-table="approvals">
      <caption class="sr-only">Tool calls waiting for a decision, soonest expiry first</caption>
      <thead><tr><th scope="col">Tool</th><th scope="col" class="num">Time left</th><th scope="col">Waiting</th><th scope="col">Run</th><th scope="col">Arguments</th></tr></thead>
      <tbody>
        <tr v-for="a in list" :key="a.id" tabindex="0" :data-ap="a.id" :aria-selected="selectedId === a.id ? 'true' : undefined" :aria-label="`${a.tool}, ${mmss(left(a))} left`" @click="setAp(a.id)" @keydown.enter.self="setAp(a.id)">
          <td class="c-name"><span class="mono trunc" :title="a.tool">{{ a.tool }}</span><StatusPill v-if="a.appGone" status="app-gone" /></td>
          <td class="num"><span class="mono" :class="{ 'ap-soon': isSoon(left(a)) }" :title="`expires ${abs(a.expiresAt)} (server clock)`" data-ap-left>{{ mmss(left(a)) }}</span><span v-if="isSoon(left(a))" class="sr-only"> (under a minute)</span></td>
          <td data-elapsed>{{ dur(Math.max(0, nowServer - Date.parse(a.createdAt))) }}</td>
          <td><span class="mono" :title="a.runId">{{ mid(a.runId, 4) }}</span></td>
          <td class="muted small">{{ argNote(a) }}</td>
        </tr>
      </tbody>
    </Table>
  </section>

  <section v-if="data" class="ap-sec" aria-labelledby="ap-h-hist" data-history>
    <h2 id="ap-h-hist" class="h-sec">History <span class="muted small">· newest first · kept up to 30 days</span></h2>
    <SkeletonRows v-if="hq.isPending.value" :rows="3" :cols="6" />
    <ProblemBlock v-else-if="!hq.data.value" :error="hq.error.value" :retry="() => hq.refetch()" />
    <p v-else-if="!history.length" class="muted small ap-none" data-history-empty>Nothing decided yet. Decided, expired and cancelled calls are kept up to 30 days.</p>
    <template v-else>
      <Table class="ap-hist" data-table="approval-history">
        <caption class="sr-only">Decided and ended approvals, newest first</caption>
        <thead><tr><th scope="col">Tool</th><th scope="col">Result</th><th scope="col">By</th><th scope="col">When</th><th scope="col">Note</th><th scope="col">Run</th></tr></thead>
        <tbody>
          <tr v-for="h in history" :key="h.id" :data-hist="h.id">
            <td class="c-name"><span class="mono trunc" :title="h.tool">{{ h.tool }}</span></td>
            <td><StatusPill :status="historyPill(h).status" :label="historyPill(h).label" /></td>
            <td><span v-if="h.decidedBy" :title="h.decidedBy" data-by>{{ personName(h.decidedBy) }}</span><span v-else class="muted">—</span></td>
            <td :title="rel(h.decidedAt, nowServer).title ?? undefined">{{ rel(h.decidedAt, nowServer).text }}</td>
            <td class="ap-note"><span v-if="historyNote(h)" class="trunc" :class="{ muted: historyNote(h)!.muted }" :title="noteTitle(h)" data-note>{{ historyNote(h)!.text }}</span></td>
            <td class="ap-run"><RouterLink class="link mono" :to="`/p/${encodeURIComponent(pid)}/runs?run=${encodeURIComponent(h.runId)}`" :title="h.runId">{{ mid(h.runId, 4) }}</RouterLink></td>
          </tr>
        </tbody>
      </Table>
      <ProblemBlock v-if="histMoreError" :error="histMoreError" :retry="loadMoreHistory" />
      <div v-if="histNext" class="row-gap ap-more"><Button variant="secondary" size="sm" :disabled="histLoadingMore" :aria-busy="histLoadingMore || undefined" data-history-more @click="loadMoreHistory">Load more</Button></div>
    </template>
  </section>

  <ApprovalDrawer v-if="selected" :key="selected.id" :approval="selected" :project-id="pid" :is-admin="isAdmin" :now-server="nowServer" @close="setAp(null)"
    @approve="(id) => openDialog('approve', id)" @deny="(id) => openDialog('deny', id)" @edit="(id) => openDialog('edit', id)" />
  <ApprovalDecisionDialog v-if="dialog && isAdmin" v-model:open="dialogOpen" :kind="dialog.kind" :approval="dialog.a" :left="dialogLeft" :me="me.actor.label"
    :busy="decide.isPending.value" :field-error="fieldError" :alert="alert" @submit="submit" />
</template>
