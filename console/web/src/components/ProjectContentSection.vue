<script setup lang="ts">
/** The project page's "Run content" section, variant A1 (sketch content.js:276-347): the failure banner while this
 *  project's redaction is limited (OD1: rule, age and the 24-hour counts), the switch with its consequences and a
 *  confirm on both directions, "Keep content N days" (at most the run details days; checked here and by the server's
 *  400), the redaction rules, and the app snippet. Members see it read-only. */
import { computed, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem, api } from '@/api/client';
import { fetchProjectContentPreview, fetchSystem, keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { Project } from '@/api/types';
import { num, rel } from '@/format';
import { refusedLine } from '@/system';
import { useNow } from '@/lib/now';
import { vScrollFocus } from '@/lib/scrollFocus';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';
import RedactionRulesEditor from './RedactionRulesEditor.vue';

const props = defineProps<{ project: Project; isAdmin: boolean }>();
const qc = useQueryClient();
const now = useNow();
const p = computed(() => props.project);
const system = useQuery({ queryKey: keys.system, queryFn: fetchSystem });
const stored = useQuery({ queryKey: computed(() => keys.contentPreview(p.value.id, 'project', p.value.id)), queryFn: () => fetchProjectContentPreview(p.value.id) });
const limited = computed(() => {
  const s = system.data.value;
  if (!s) return null;
  const b = s.banners.find((x) => x.code === 'REDACTION_LIMITED');
  const ids = Array.isArray(b?.detail['projects']) ? (b!.detail['projects'] as unknown[]) : [];
  if (!ids.includes(p.value.id)) return null;
  const r = s.redaction.find((x) => x.projectId === p.value.id) ?? null;
  return { rule: r?.rule ?? p.value.redactionFailedRule, at: r?.failedAt ?? p.value.redactionFailedAt, counts: r ? r.refused24h : null };
});
const failTitle = computed(() => {
  const l = limited.value;
  if (!l) return '';
  return l.rule ? `${l.at ? ` timed out ${rel(l.at, now.value).text}` : ' timed out'}` : '';
});

// the switch: a confirm on both directions (13.5)
const confirmOpen = ref(false);
const switchBusy = ref(false);
const switchErr = ref<{ message: string; fix?: string | null; code: string } | null>(null);
const asProblem = (e: unknown): { message: string; fix?: string | null; code: string } | null =>
  (e instanceof ApiProblem ? { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` } : null);
async function patch(body: Record<string, unknown>): Promise<void> {
  await api(`/api/projects/${encodeURIComponent(p.value.id)}`, { method: 'PATCH', body });
  await Promise.all([qc.invalidateQueries({ queryKey: keys.project(p.value.id) }), qc.invalidateQueries({ queryKey: keys.projects }), qc.invalidateQueries({ queryKey: ['content', p.value.id] })]);
}
async function setSwitch(): Promise<void> {
  const to = !p.value.contentEnabled;
  switchBusy.value = true; switchErr.value = null;
  try {
    await patch({ contentEnabled: to });
    confirmOpen.value = false;
    toast(to ? 'Run content is on' : 'Run content is off');
  } catch (e) { switchErr.value = asProblem(e); } finally { switchBusy.value = false; }
}
watch(confirmOpen, (o) => { if (o) switchErr.value = null; });

// keep content N days: at most the run details days (D7)
const days = ref('');
watch(() => p.value.retentionContentDays, (d) => { days.value = String(d); }, { immediate: true });
const daysErr = ref<{ text: string; code: string | null } | null>(null);
const daysBusy = ref(false);
const tooLong = (): string => `Content can't be kept longer than run details (${num(p.value.retentionSpansDays)} days).`;
async function saveDays(): Promise<void> {
  const v = String(days.value).trim(); // a number input's v-model can hold a number
  const n = Number(v);
  daysErr.value = null;
  if (!/^\d+$/.test(v) || n < 1) { daysErr.value = { text: `Use a whole number of days from 1 to ${num(p.value.retentionSpansDays)}.`, code: null }; return; }
  if (n > p.value.retentionSpansDays) { daysErr.value = { text: tooLong(), code: null }; return; }
  daysBusy.value = true;
  try {
    await patch({ retentionContentDays: n });
    toast('Saved. The change is in the audit log.');
  } catch (e) {
    if (e instanceof ApiProblem && e.code === 'RETENTION_CONTENT_TOO_LONG') daysErr.value = { text: tooLong(), code: `${e.status} ${e.code}` };
    else { const pr = asProblem(e); daysErr.value = pr ? { text: `${pr.message}.`, code: pr.code } : null; }
  } finally { daysBusy.value = false; }
}

const url = computed(() => `${window.location.origin}/v1/events`);
const snippet = computed(() => `const exporter = consoleExporter({
  url: '${url.value}',
  key: process.env.STEWARD_CONSOLE_KEY,
  content: true,
});
createTelemetry({
  projectId: '${p.value.id}',
  observers: [exporter.observe],
  interceptors: [...yourInterceptors, ...exporter.interceptors],
});`);
function gotoRules(): void { document.getElementById('rc-rules')?.scrollIntoView({ block: 'start' }); }
</script>

<template>
  <section id="run-content" class="a-sec rc" aria-labelledby="rc-h" data-run-content>
    <h2 id="rc-h" class="h-sec">Run content</h2>
    <div v-if="limited" class="callout callout-danger" role="alert" data-redaction-failing>
      <CircleX class="ic" :size="16" aria-hidden="true" />
      <div>
        <strong v-if="limited.rule">Rule <span class="mono">{{ limited.rule }}</span>{{ failTitle }}</strong>
        <strong v-else>Redaction is limited for this project</strong>
        <p><template v-if="limited.counts">Content of {{ num(refusedLine({ refused24h: limited.counts }).total) }} batches was not stored in the last 24 h: {{ num(limited.counts.failed) }} timed out, {{ num(limited.counts.busy) }} waited too long for a worker, {{ num(limited.counts.budget) }} were over this project's redaction time. </template>Spans, tokens and cost were stored. Fix or remove the rule; saving the rules clears this.</p>
        <p><a class="link" href="#rc-rules" data-action="goto-rules" @click.prevent="gotoRules">Go to the rules</a></p>
      </div>
    </div>
    <div class="rc-card">
      <div class="rc-switch">
        <div class="rc-switch-t">
          <span id="rc-sw-l" class="rc-switch-l">Store run content</span>
          <p id="rc-sw-d" class="muted small">Model messages and replies, tool arguments and results, from apps that also pass <span class="mono">content: true</span>. Off by default.</p>
        </div>
        <span class="rc-switch-c">
          <button type="button" role="switch" class="switch" :aria-checked="p.contentEnabled" aria-labelledby="rc-sw-l" aria-describedby="rc-sw-d" :disabled="!isAdmin" data-action="content-switch" @click="confirmOpen = true"><span class="switch-knob"></span></button>
          <span class="small" data-switch-word>{{ p.contentEnabled ? 'On' : 'Off' }}</span>
        </span>
      </div>
      <ul class="rc-facts small">
        <li><strong>Redacted twice.</strong> Keys, tokens, passwords and card numbers are removed in the app and again here, then this project's rules run. Pictures are never stored.</li>
        <li><strong>Who sees it.</strong> Every member, in a span's Content tab. Reading is not recorded.</li>
        <li><strong>Turning it off</strong> refuses new content. What is stored stays until it is {{ num(p.retentionContentDays) }} days old or an admin deletes it.</li>
      </ul>
      <div class="field rc-ret" :class="{ 'field-err': daysErr }">
        <label for="rc-days">Keep content</label>
        <div class="input-suffix">
          <input id="rc-days" v-model="days" type="number" min="1" :max="p.retentionSpansDays" :disabled="!isAdmin" :aria-invalid="daysErr ? 'true' : undefined" :aria-describedby="daysErr ? 'rc-days-e' : 'rc-days-h'" @keydown.enter.prevent="saveDays">
          <span>days</span>
          <Button v-if="isAdmin" variant="secondary" data-action="content-days-save" :disabled="daysBusy" @click="saveDays">Save</Button>
        </div>
        <p v-if="daysErr" id="rc-days-e" class="field-msg" data-days-error><CircleX class="ic" :size="12" aria-hidden="true" /><span>{{ daysErr.text }}<template v-if="daysErr.code">{{ ' ' }}<span class="mono">{{ daysErr.code }}</span></template></span></p>
        <p v-else id="rc-days-h" class="field-hint">At most as long as run details ({{ num(p.retentionSpansDays) }} days).</p>
      </div>
    </div>
    <RedactionRulesEditor :project="p" :is-admin="isAdmin" />
    <div class="rc-sub">
      <h3 class="c-sec-h">Turn it on in the app</h3>
      <p class="small muted">Both switches are needed: this one, and <span class="mono">content: true</span> in the app. Until the Console answers that content is on, the app sends none.</p>
      <pre v-scroll-focus class="code" data-content-snippet><code>{{ snippet }}</code></pre>
    </div>
    <AppDialog v-if="isAdmin" v-model:open="confirmOpen" :title="p.contentEnabled ? 'Stop storing run content?' : 'Store run content for this project?'" data-switch-confirm>
      <FormAlert v-if="switchErr" :message="switchErr.message" :fix="switchErr.fix" :code="switchErr.code" />
      <p v-if="p.contentEnabled">New content from this project's apps is refused from now on, and apps stop sending it after their next batch. The {{ num(stored.data.value?.items ?? 0) }} items already stored stay until they are {{ num(p.retentionContentDays) }} days old; delete them in the danger zone below if they must go now.</p>
      <p v-else>Apps that pass <span class="mono">content: true</span> start sending model messages, tool arguments and results with their next call. They are redacted in the app and again here, kept {{ num(p.retentionContentDays) }} days, and every member can read them.</p>
      <p class="small muted">The change is recorded in the audit log.</p>
      <template #actions>
        <Button variant="ghost" type="button" @click="confirmOpen = false">Cancel</Button>
        <Button type="button" data-confirm :disabled="switchBusy" :aria-busy="switchBusy || undefined" @click="setSwitch">{{ p.contentEnabled ? 'Turn off' : 'Turn on' }}</Button>
      </template>
    </AppDialog>
  </section>
</template>
