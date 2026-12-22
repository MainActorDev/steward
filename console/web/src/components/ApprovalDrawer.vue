<script setup lang="ts">
/** A waiting tool call in the right drawer (owner pick A1; sketch approvals.js:141-145, the run peek's grammar):
 *  title (tool icon, name, "App not waiting" pill), the admin actions (Approve · Deny · Edit arguments, Edit off with
 *  its reason on redacted or cut arguments), the app-gone line (§11.1 row 3a), the facts (time left on the server's
 *  clock, waiting, run, session) and the verbatim arguments. Members get no action controls (Done-when 4). */
import { computed } from 'vue';
import { RouterLink } from 'vue-router';
import { Check, CirclePause, Info, Wrench, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import type { ApprovalRow } from '@/api/types';
import { editWhy, isSoon, mmss, timeLeft } from '@/approvals';
import { abs, dur, mid, rel } from '@/format';
import ArgsBlock from './ArgsBlock.vue';
import SideDrawer from './SideDrawer.vue';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ approval: ApprovalRow; projectId: string; isAdmin: boolean; nowServer: number }>();
const emit = defineEmits<{ close: []; approve: [id: string]; deny: [id: string]; edit: [id: string] }>();
const a = computed(() => props.approval);
const left = computed(() => timeLeft(a.value, props.nowServer));
const why = computed(() => editWhy(a.value));
const pid = computed(() => encodeURIComponent(props.projectId));
const lastCheck = computed(() => rel(a.value.lastPolledAt ?? a.value.createdAt, props.nowServer).text);
const returnTo = computed(() => `[data-table=approvals] tr[data-ap="${CSS.escape(a.value.id)}"]`);
</script>

<template>
  <SideDrawer :label="`Approval: ${a.tool}`" wide :return-to="returnTo" class="ap-drawer" data-ap-drawer @close="emit('close')">
    <div class="detail-head">
      <div class="detail-title"><Wrench class="ic" :size="16" aria-hidden="true" /><h2 class="mono trunc" :title="a.tool">{{ a.tool }}</h2><StatusPill v-if="a.appGone" status="app-gone" /></div>
      <button type="button" class="btn btn-ghost btn-icon-sm" aria-label="Close" data-action="ap-close" @click="emit('close')"><X class="ic" :size="16" aria-hidden="true" /></button>
    </div>
    <div class="detail-body">
      <template v-if="isAdmin">
        <div class="row-gap ap-act" data-ap-actions>
          <Button size="sm" data-autofocus data-ap-approve @click="emit('approve', a.id)"><Check class="ic" :size="14" aria-hidden="true" />Approve</Button>
          <Button variant="secondary" size="sm" data-ap-deny @click="emit('deny', a.id)">Deny</Button>
          <Button variant="secondary" size="sm" :disabled="!a.editable" :aria-describedby="a.editable ? undefined : `d-why-${a.id}`" data-ap-edit @click="emit('edit', a.id)">Edit arguments</Button>
        </div>
        <p v-if="!a.editable && why" :id="`d-why-${a.id}`" class="small muted ap-why" data-ap-why><Info class="ic" :size="12" aria-hidden="true" />{{ why }}</p>
      </template>
      <div v-if="a.appGone" class="callout callout-warning ap-gone" role="status" data-ap-gone>
        <CirclePause class="ic" :size="16" aria-hidden="true" />
        <div><strong>App not waiting</strong><p>The app stopped checking {{ lastCheck }}; a decision will probably not be used. It expires in {{ mmss(left) }}.</p></div>
      </div>
      <dl class="kvs ap-kvs">
        <div class="kv"><dt>Time left</dt><dd><span class="mono" :class="{ 'ap-soon': isSoon(left) }" :title="`expires ${abs(a.expiresAt)} (server clock)`" data-ap-left>{{ mmss(left) }}</span><span v-if="isSoon(left)" class="sr-only"> (under a minute)</span></dd></div>
        <div class="kv"><dt>Waiting</dt><dd data-elapsed>{{ dur(Math.max(0, nowServer - Date.parse(a.createdAt))) }}</dd></div>
        <div class="kv"><dt>Run</dt><dd><RouterLink class="link mono" :to="`/p/${pid}/runs?run=${encodeURIComponent(a.runId)}`" :title="a.runId">{{ mid(a.runId, 6) }}</RouterLink></dd></div>
        <div class="kv"><dt>Session</dt><dd><RouterLink v-if="a.sessionId" class="link mono" :to="`/p/${pid}/sessions/${encodeURIComponent(a.sessionId)}`" :title="a.sessionId">{{ mid(a.sessionId, 8) }}</RouterLink><template v-else>—</template></dd></div>
      </dl>
      <ArgsBlock :approval="a" :label-id="`ap-dl-${a.id}`" />
    </div>
  </SideDrawer>
</template>
