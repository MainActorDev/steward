<script setup lang="ts">
/** System (sketch variant-a.js:145, admin.js:72-93; contract §15): the Console's own health — banners for what needs
 *  a person, this instance's ingest numbers (with the approval long-polls tile, 6.3), the approval long-polls per
 *  project (6.3, approvals.js:234-243), the jobs with
 *  their next run, ingest health per key, storage with the disk budget (P20) and the unknown events of 30 days. Members
 *  read the same page. */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { fetchProjects, fetchSystem, keys } from '@/api/queries';
import type { Me } from '@/api/types';
import { bytes, num, pct, rel } from '@/format';
import { useNow } from '@/lib/now';
import LongPollsSection from '@/components/LongPollsSection.vue';
import { bannerTexts, budgetRows, shownJobs } from '@/system';
import { RouterLink } from 'vue-router';
import { Table } from '@/components/ui/table';
import EmptyState from '@/components/EmptyState.vue';
import JobsTable from '@/components/JobsTable.vue';
import KeyHealthTable from '@/components/KeyHealthTable.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import SkeletonBlock from '@/components/SkeletonBlock.vue';
import SystemBanners from '@/components/SystemBanners.vue';
import SystemReach from '@/components/SystemReach.vue';
import StatusPill from '@/components/StatusPill.vue';
import { purgeLine } from '@/evals';

const props = defineProps<{ me: Me }>();
const now = useNow();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const q = useQuery({ queryKey: keys.system, queryFn: fetchSystem, refetchInterval: 30_000 });
const s = computed(() => q.data.value ?? null);
const banners = computed(() => (s.value ? bannerTexts(s.value.banners, now.value, s.value.redaction) : []));
const jobs = computed(() => (s.value ? shownJobs(s.value.jobs) : []));
// the key health's "Content refused (24 h)" column reads "off" for a project whose content switch is off (4.3)
const projects = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const contentOn = computed(() => Object.fromEntries((projects.data.value?.projects ?? []).map((p) => [p.id, p.contentEnabled])));
const fresh = computed(() => jobs.value.every((j) => j.last === null));
const backupsOff = computed(() => !!s.value && !s.value.jobs.find((j) => j.job === 'backup')?.enabled);
// the server's clock may run a little ahead of this one: "checked 0 s ago", never "checked in 1 s"
const checked = computed(() => (s.value ? rel(s.value.checkedAt, Math.max(now.value, Date.parse(s.value.checkedAt))) : null));
const ing = computed(() => s.value?.ingest ?? null);
const windowText = computed(() => (ing.value?.capped ? `last ${num(ing.value.requests)} requests` : 'last 5 min'));
const br = computed(() => (s.value ? budgetRows(s.value.webhooks, s.value.budgetQuery) : null));
</script>

<template>
  <PageHeader>
    System
    <template #sub><MemberNote v-if="!isAdmin" /><span v-else class="muted">Health of this Console: ingest, jobs, backups and storage</span></template>
    <template v-if="checked" #actions><span class="muted small" data-checked><time :datetime="s!.checkedAt" :title="checked.title ?? undefined">checked {{ checked.text }}</time></span></template>
  </PageHeader>
  <SkeletonBlock v-if="q.isPending.value" :lines="6" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <template v-else-if="s && ing">
    <SystemBanners :banners="banners" />
    <section class="sys-sec" aria-labelledby="sys-i">
      <h2 id="sys-i" class="h-sec">Ingest</h2>
      <div class="kpis kpis-6" data-ingest>
        <div class="kpi" data-tile="events"><span class="kpi-label">Events / min</span><span class="kpi-value">{{ num(Math.round(ing.eventsPerMin)) }}</span><span class="kpi-sub muted small">{{ windowText }}</span></div>
        <div class="kpi" data-tile="error-rate"><span class="kpi-label">Error rate</span><span class="kpi-value">{{ ing.errorRate === null ? '0%' : pct(ing.errorRate) }}</span><span class="kpi-sub muted small">4xx/5xx on /v1/events</span></div>
        <div class="kpi" data-tile="p95"><span class="kpi-label">p95 ack</span><span class="kpi-value">{{ ing.p95AckMs === null ? '—' : `${Math.round(ing.p95AckMs)} ms` }}</span><span class="kpi-sub muted small">target ≤ 500 ms</span></div>
        <div class="kpi" data-tile="pool"><span class="kpi-label">DB pool</span><span class="kpi-value">{{ s.pool.used }} / {{ s.pool.max }}</span><span class="kpi-sub muted small">connections in use</span></div>
        <div class="kpi" data-tile="live"><span class="kpi-label">Live streams</span><span class="kpi-value">{{ s.live.open }} / {{ s.live.max }}</span><span class="kpi-sub muted small">SSE, cap {{ s.live.max }}</span></div>
        <div class="kpi" data-tile="long-polls"><span class="kpi-label">Long-polls</span><span class="kpi-value">{{ s.longPolls.open }} / {{ s.longPolls.cap }}</span><span class="kpi-sub muted small">approvals, cap {{ s.longPolls.cap }}</span></div>
      </div>
    </section>
    <LongPollsSection :long-polls="s.longPolls" />
    <section class="sys-sec" aria-labelledby="sys-j">
      <h2 id="sys-j" class="h-sec">Jobs</h2>
      <EmptyState v-if="fresh" title="No job has run yet">The first retention run starts at minute 17; the first backup at 03:00 UTC or right after start when none exists.</EmptyState>
      <JobsTable v-else :jobs="jobs" />
    </section>
    <section class="sys-sec" aria-labelledby="sys-k">
      <h2 id="sys-k" class="h-sec">Ingest health per key</h2>
      <KeyHealthTable v-if="s.keys.length" :keys="s.keys" :content-on="contentOn" />
      <p v-else class="muted">No active keys.</p>
      <p class="muted small foot-note">Dropped = events the app lost before sending (queue full, crash). Skew is flagged when the app's clock is more than 5 min off.</p>
    </section>
    <section class="sys-sec" aria-labelledby="sys-s">
      <h2 id="sys-s" class="h-sec">Storage</h2>
      <div class="kpis" data-storage>
        <div class="kpi" data-tile="db"><span class="kpi-label">Database size</span><span class="kpi-value">{{ bytes(s.storage.dbBytes) }}</span><span class="kpi-sub muted small">pg_database_size</span></div>
        <div class="kpi" data-tile="backup-free"><span class="kpi-label">Backup volume free</span><span class="kpi-value">{{ backupsOff ? '—' : bytes(s.storage.backupFreeBytes) }}</span><span class="kpi-sub muted small">{{ backupsOff ? 'backups off' : s.storage.budgetBytes !== null ? `of ${bytes(s.storage.budgetBytes)} budget` : 'not readable' }}</span></div>
        <div class="kpi" data-tile="disk"><span class="kpi-label">Disk budget used</span><span class="kpi-value">{{ s.storage.usedPct === null ? '—' : `${Math.round(s.storage.usedPct)}%` }}</span><span class="kpi-sub muted small">{{ s.storage.usedPct === null ? 'set STEWARD_CONSOLE_DISK_BUDGET_GB' : 'warning at 80%' }}</span></div>
      </div>
    </section>
    <section class="sys-sec" aria-labelledby="sys-u">
      <h2 id="sys-u" class="h-sec">Unknown events (30 days)</h2>
      <p v-if="!s.unknownEvents.length" class="muted">None.</p>
      <template v-else>
        <Table data-table="unknown-events">
          <thead><tr><th scope="col">Type</th><th scope="col" class="num">Version</th><th scope="col">Project</th><th scope="col" class="num">Count</th><th scope="col">Last</th></tr></thead>
          <tbody>
            <tr v-for="u in s.unknownEvents" :key="`${u.projectId}|${u.type}|${u.v}`">
              <td class="mono">{{ u.type ?? '—' }}</td><td class="num">{{ u.v === null ? '—' : `v${u.v}` }}</td><td class="mono">{{ u.projectId }}</td><td class="num">{{ num(u.count) }}</td><td><RelTime :iso="u.lastAt" /></td>
            </tr>
          </tbody>
        </Table>
        <p class="muted small foot-note">Stored raw, not shown in runs: an app sends an event type or version this Console doesn't know yet. Upgrade the Console.</p>
      </template>
    </section>
    <section class="sys-sec" aria-labelledby="sys-b" data-budget-rows>
      <h2 id="sys-b" class="h-sec">Budgets and webhooks</h2>
      <dl class="kvs bu-sys">
        <div class="kv"><dt>Secret key</dt><dd :class="{ 't-warning': br!.secretKey.warn }" data-secret-key>{{ br!.secretKey.text }}<template v-if="br!.secretKey.rotate"> — run <span class="mono">steward-console secrets rotate</span></template></dd></div>
        <div class="kv"><dt>Webhook sender</dt><dd :class="{ 't-warning': br!.sender.warn }" data-sender>{{ br!.sender.text }}</dd></div>
        <div class="kv"><dt>Budget query</dt><dd data-budget-query>{{ br!.budgetQuery }}</dd></div>
      </dl>
      <div class="kpis bu-sys-k" data-deliveries-24h>
        <div class="kpi" data-tile="delivered"><span class="kpi-label">Delivered (24 h)</span><span class="kpi-value">{{ num(s.webhooks.deliveries24h.delivered) }}</span><span class="kpi-sub muted small">all projects</span></div>
        <div class="kpi" data-tile="failed"><span class="kpi-label">Failed (24 h)</span><span class="kpi-value" :class="{ 't-danger': s.webhooks.deliveries24h.failed > 0 }">{{ num(s.webhooks.deliveries24h.failed) }}</span>
          <span class="kpi-sub muted small"><template v-if="s.webhooks.deliveries24h.failedProjects.length"><template v-for="(p, i) in s.webhooks.deliveries24h.failedProjects" :key="p"><template v-if="i">, </template><RouterLink class="link" :to="`/p/${encodeURIComponent(p)}/budgets`">{{ p }}</RouterLink></template></template><template v-else>all projects</template></span></div>
        <div class="kpi" data-tile="pending"><span class="kpi-label">Pending</span><span class="kpi-value">{{ num(s.webhooks.pending) }}</span><span class="kpi-sub muted small">{{ s.webhooks.pendingUnknownKey ? `${num(s.webhooks.pendingUnknownKey)} under an unknown key id` : 'waiting to send' }}</span></div>
      </div>
    </section>
    <!-- 8.3 (sketch evals.js:408-414, S12): the eval purge queue, admins only -->
    <section v-if="isAdmin" class="sys-sec ev-sys" aria-labelledby="sys-ev" data-eval-purge>
      <h2 id="sys-ev" class="h-sec">Eval data purge</h2>
      <Table>
        <tbody><tr>
          <th scope="row">Case results of deleted suites and projects</th>
          <td data-eval-purge-line>
            <template v-for="l in [purgeLine(s.evalPurge)]" :key="l.kind">
              <span v-if="l.kind === 'idle'" class="muted">idle · nothing to remove</span>
              <template v-else-if="l.kind === 'running'"><strong>running</strong> · {{ l.left }}<template v-if="l.startedAt"> · started <RelTime :iso="l.startedAt" /></template></template>
              <template v-else-if="l.kind === 'off'"><StatusPill status="warn" label="waiting" /> {{ l.left }} · waiting: background jobs are off (<span class="mono">STEWARD_CONSOLE_JOBS=off</span>)</template>
              <template v-else><StatusPill status="warn" label="retrying" /> {{ l.left }} · last batch failed: <span class="mono">{{ l.code }}</span>, <RelTime :iso="l.at" /></template>
            </template>
          </td>
        </tr></tbody>
      </Table>
      <p class="small muted">Runs disappear at once on delete; their case rows are removed here in batches, about a minute per year of eval data.</p>
    </section>
    <!-- 9.4 (contract §21.7, sketch reach.js:283-292): after "Eval data purge" -->
    <SystemReach :otlp="s.otlp" :purge="s.projectPurge" />
  </template>
</template>
