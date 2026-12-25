<script setup lang="ts">
import { vScrollFocus } from '@/lib/scrollFocus';
/** System, stage 9.4 (contract §21.7; sketch reach.js:265-292, variant A): "OpenTelemetry ingest" (rendered only when
 *  the answer has `otlp`) and "Project deletes in progress" (only when it has `projectPurge`). */
import { computed } from 'vue';
import { TriangleAlert } from '@lucide/vue';
import type { SystemResponse } from '@/api/types';
import { num, usd } from '@/format';
import { dailyLimit, decodeParts, leftText, otlpKpis, passText, purgePill, rejectedOf } from '@/systemReach';
import RelTime from './RelTime.vue';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ otlp?: SystemResponse['otlp']; purge?: SystemResponse['projectPurge'] }>();
const vacuum = computed(() => props.purge?.projects.some((r) => r.state === 'needs_manual_vacuum') ?? false);
</script>

<template>
  <section v-if="otlp" class="sys-sec rc-sys" aria-labelledby="rc-sys" data-sys-otlp>
    <h2 id="rc-sys" class="h-sec">OpenTelemetry ingest</h2>
    <div class="kpis kpis-6 rc-kpis">
      <div v-for="k in otlpKpis(otlp)" :key="k.key" class="kpi" :data-tile="k.key"><span class="kpi-label">{{ k.label }}</span><span class="kpi-value">{{ k.value }}</span><span class="kpi-sub muted small">{{ k.sub }}</span></div>
    </div>
    <p class="muted small rc-decode" data-decode><template v-for="(d, i) in decodeParts(otlp)" :key="i"><template v-if="i"> · </template><span :class="{ 't-warning': d.warn }">{{ d.text }}</span></template></p>
    <div v-if="otlp.projects.length" v-scroll-focus class="table-wrap">
      <table class="tbl tbl-otlp" data-table="otlp-projects">
        <thead><tr><th scope="col">Project</th><th scope="col" class="num">Spans today</th><th scope="col" class="num">Rejected</th><th scope="col">Daily limit</th><th scope="col" class="num">Waiting for a root</th><th scope="col" class="num">Cost waiting</th></tr></thead>
        <tbody>
          <tr v-for="p in otlp.projects" :key="p.projectId" :data-otlp-project="p.projectId">
            <td class="c-name"><span class="trunc" :title="p.projectId">{{ p.name }}</span></td>
            <td class="num">{{ num(p.spans) }}</td>
            <td class="num">{{ num(rejectedOf(p)) }}</td>
            <td><StatusPill v-if="dailyLimit(p)" status="warn" :label="dailyLimit(p)!" /><span v-else class="muted">—</span></td>
            <td class="num">{{ num(p.waitingForRoot) }}</td>
            <td class="num"><template v-if="p.waitingCostUsd > 0">{{ usd(p.waitingCostUsd) }}</template><span v-else class="muted">—</span></td>
          </tr>
        </tbody>
      </table>
    </div>
    <p class="small rc-sweep" data-sweep>
      <strong>Root sweep</strong> ·
      <template v-if="otlp.rootSweep.waiting === 'jobs_off'"><StatusPill status="warn" label="waiting" /> waiting: background jobs are off (<span class="mono">STEWARD_CONSOLE_JOBS=off</span>)</template>
      <template v-else>
        last run <RelTime :iso="otlp.rootSweep.lastRun" empty="—" /><template v-if="otlp.rootSweep.lastPass"> · {{ passText(otlp.rootSweep.lastPass) }}</template>
        <template v-if="otlp.rootSweep.lastError"> · last error <span class="mono t-danger">{{ otlp.rootSweep.lastError.code }}</span> <RelTime :iso="otlp.rootSweep.lastError.at" /></template>
      </template>
    </p>
  </section>
  <section v-if="purge" class="sys-sec rc-purge" aria-labelledby="rc-pq" data-sys-purge>
    <h2 id="rc-pq" class="h-sec">Project deletes in progress</h2>
    <p v-if="purge.waiting === 'jobs_off'" class="small" data-purge-waiting><StatusPill status="warn" label="waiting" /> waiting: background jobs are off (<span class="mono">STEWARD_CONSOLE_JOBS=off</span>)</p>
    <p v-if="!purge.projects.length" class="muted" data-purge-none>None.</p>
    <template v-else>
      <div v-if="vacuum" class="callout callout-warning" role="status" data-callout="vacuum"><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>A project delete needs a manual VACUUM.</strong><p>Run VACUUM on spans, usage and content as their owner; the project id stays reserved until then.</p></div></div>
      <div v-scroll-focus class="table-wrap">
        <table class="tbl" data-table="project-purge">
          <thead><tr><th scope="col">Project</th><th scope="col">State</th><th scope="col" class="num">Left</th><th scope="col">Queued</th><th scope="col">Last error</th></tr></thead>
          <tbody>
            <tr v-for="r in purge.projects" :key="r.projectId" :data-purge="r.projectId">
              <td class="c-name"><span class="trunc" :title="r.name">{{ r.name }}</span> <span class="mono muted small">{{ r.projectId }}</span></td>
              <td><span :title="purgePill(r).title"><StatusPill :status="purgePill(r).status" :label="purgePill(r).label" /></span></td>
              <td class="num"><template v-if="leftText(r)">{{ leftText(r) }}</template><span v-else class="muted">—</span></td>
              <td><RelTime :iso="r.queuedAt" /></td>
              <td><template v-if="r.lastError"><span class="t-danger mono small">{{ r.lastError.code }}</span> <span class="muted small"><RelTime :iso="r.lastError.at" /></span></template><span v-else class="muted">—</span></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted small">Large projects are deleted in the background, 20,000 rows per batch. The project is already gone from every list; its keys were revoked.</p>
    </template>
  </section>
</template>
