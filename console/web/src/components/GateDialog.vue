<script setup lang="ts">
/** The gate dialog (admin; sketch evals.js:312-350; screen contract §20.5, §20.9 E2): "Edit the gate of <suite>" or, for
 *  a suite without a gate, "Add a gate to <suite>" with its intro line. Body in the drawn order: callouts (412, 400
 *  GATE_INVALID, cannot resolve), Minimum pass rate, Minimum score means (optional), Baseline (approvals' checkbox-row
 *  grammar, a radio group for "When no baseline run exists"), then E2 "Test this gate" (read-only, the server's own
 *  verdict function). Footer (sticky): "Clear gate" (not on a first gate) · Cancel · "Save gate" / "Add gate".
 *  Concurrency: every save and clear sends `If-Match: "<the ETag the page read>"` — a suite without a gate too: the suite
 *  exists (its runs created it) and answers the ETag of the null gate (D25); `If-None-Match: *` creates a suite that does
 *  not exist yet, which no page shows (e2e finding, 8.3). After a 412 the next save sends THEIR ETag, never `*`. */
import { computed, nextTick, ref, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { ChevronDown, CircleCheck, CircleX, Plus, TriangleAlert, X } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem } from '@/api/client';
import { fetchAgent, keys, putEvalGate, testEvalGate, type GatePrecondition } from '@/api/queries';
import type { EvalGate, EvalGateTestResponse, GateChangedProblem } from '@/api/types';
import { personName } from '@/approvals';
import { gateSummaryText } from '@/evals';
import { rel } from '@/format';
import { checkForm, errorCount, fieldOfPath, formOf, gateInputOf, serverFieldText, type GateErrors, type GateForm } from '@/gateForm';
import AppDialog from './AppDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const props = defineProps<{
  pid: string;
  suite: string;
  gate: EvalGate | null;
  gateEtag: string;
  agentId: string | null;
  /** the suite's score names (the score rule select) */
  scoreNames: string[];
  /** the suite's last run had no agent id while the gate has a baseline rule (W3) */
  cannotResolve: boolean;
  /** E2: the run "Test this gate" checks */
  lastRun: { receivedAt: string; gitSha: string | null } | null;
}>();
const qc = useQueryClient();
const first = ref(props.gate === null);
const pre = ref<GatePrecondition>({ etag: props.gateEtag });
const agentQ = useQuery({ queryKey: computed(() => keys.agent(props.pid, props.agentId ?? '', null)), queryFn: () => fetchAgent(props.pid, props.agentId ?? ''), enabled: computed(() => open.value && props.agentId !== null) });
const aliases = computed(() => (agentQ.data.value?.aliases ?? []).map((a) => a.alias));
const form = ref<GateForm>(formOf(props.gate, aliases.value));
watch(aliases, (a) => { if (first.value && form.value.alias === '' && a.length) form.value = { ...form.value, ...formOf(null, a), minPassRate: form.value.minPassRate }; });
const errors = ref<GateErrors>({});
const invalid = ref(false);
const race = ref<{ first: boolean; current: GateChangedProblem['current'] } | null>(null);
const saving = ref(false);
const step = ref<'edit' | 'clear'>('edit');
const clearing = ref(false);
const tested = ref<EvalGateTestResponse | null>(null);
const testing = ref(false);
const resEl = ref<HTMLElement | null>(null);
watch(open, (o) => {
  if (!o) return;
  first.value = props.gate === null; pre.value = { etag: props.gateEtag };
  form.value = formOf(props.gate, aliases.value); errors.value = {}; invalid.value = false; race.value = null; step.value = 'edit'; tested.value = null;
});
const title = computed(() => (step.value === 'clear' ? 'Clear the gate?' : first.value ? `Add a gate to ${props.suite}` : `Edit the gate of ${props.suite}`));

function applyProblem(e: unknown): boolean {
  if (!(e instanceof ApiProblem)) return false;
  if (e.status === 412 && e.code === 'GATE_CHANGED') {
    const current = (e.body as unknown as GateChangedProblem).current;
    race.value = { first: first.value, current };
    if (current.gateEtag) pre.value = { etag: current.gateEtag }; // the next save replaces THEIR gate
    step.value = 'edit';
    return true;
  }
  if (e.status === 400 && e.code === 'GATE_INVALID') {
    const own = checkForm(form.value);
    const f = fieldOfPath(String(e.body['path'] ?? ''));
    if (f === 'scores') { if (!own.scoreRows) own.scoreRows = { 0: serverFieldText(e.detail) ?? '' }; } else if (f && !own[f]) own[f] = serverFieldText(e.detail) ?? '';
    errors.value = own; invalid.value = true;
    return true;
  }
  return false;
}
async function save(): Promise<void> {
  if (saving.value) return;
  saving.value = true; invalid.value = false; errors.value = {};
  try {
    await putEvalGate(props.pid, props.suite, gateInputOf(form.value), pre.value);
    await qc.invalidateQueries({ queryKey: ['eval-suite', props.pid, props.suite] });
    await qc.invalidateQueries({ queryKey: keys.evals(props.pid) });
    open.value = false;
    toast('Gate saved');
  } catch (e) { if (!applyProblem(e)) throw e; } finally { saving.value = false; }
}
async function clearGate(): Promise<void> {
  if (clearing.value || pre.value === 'first') return;
  clearing.value = true;
  try {
    await putEvalGate(props.pid, props.suite, null, pre.value);
    await qc.invalidateQueries({ queryKey: ['eval-suite', props.pid, props.suite] });
    await qc.invalidateQueries({ queryKey: keys.evals(props.pid) });
    open.value = false;
    toast('Gate cleared');
  } catch (e) { if (!applyProblem(e)) throw e; } finally { clearing.value = false; }
}
async function test(): Promise<void> {
  if (testing.value) return;
  testing.value = true; invalid.value = false; errors.value = {};
  try {
    tested.value = await testEvalGate(props.pid, props.suite, gateInputOf(form.value));
    await nextTick();
    // the result scrolls into view above the sticky footer (sketch evals.js:340-343)
    const foot = resEl.value?.closest('[data-dialog]')?.querySelector<HTMLElement>('.dlg-foot');
    if (resEl.value) { resEl.value.style.scrollMarginBottom = `${(foot?.offsetHeight ?? 0) + 8}px`; resEl.value.scrollIntoView?.({ block: 'nearest' }); }
  } catch (e) { if (!applyProblem(e)) throw e; } finally { testing.value = false; }
}
const storedLine = (r: NonNullable<EvalGateTestResponse['lastRun']>): string => {
  if (r.storedVerdict === 'none') return 'With the saved gate it was recorded only.';
  const word = r.storedVerdict === 'fail' ? 'failed' : 'passed';
  return r.storedVerdict === r.verdict ? `With the saved gate it ${word} too.` : `With the saved gate it ${word}.`;
};
const addScore = (): void => { const used = new Set(form.value.scores.map((s) => s.name)); const name = props.scoreNames.find((n) => !used.has(n)) ?? props.scoreNames[0]!; form.value.scores.push({ name, min: '0.80' }); };
const who = (c: GateChangedProblem['current']): string => (c.gateUpdatedBy ? personName(c.gateUpdatedBy) : '');
</script>

<template>
  <AppDialog v-model:open="open" :title="title" :wide="step === 'edit'">
    <template v-if="step === 'clear'">
      <p>Runs of <span class="mono">{{ suite }}</span> will be recorded only: nothing fails CI. Stored runs keep their verdicts. The audit log keeps the old rule.</p>
      <p class="small muted" data-ev-clear-current>Current gate: {{ gateSummaryText(gate) }}</p>
    </template>
    <template v-else>
      <div v-if="race && !race.first" class="callout callout-warning" role="alert" data-ev-g-412>
        <TriangleAlert class="ic" :size="16" aria-hidden="true" />
        <div><strong>{{ who(race.current) }} saved this gate {{ race.current.gateUpdatedAt ? rel(race.current.gateUpdatedAt).text : '' }}</strong><p>Their gate: {{ gateSummaryText(race.current.gate) }}. Your edits are kept below; check them and save again to replace it. <span class="mono small">412 GATE_CHANGED</span></p></div>
      </div>
      <div v-if="race && race.first" class="callout callout-warning" role="alert" data-ev-g-412>
        <TriangleAlert class="ic" :size="16" aria-hidden="true" />
        <div><strong>A gate was added meanwhile</strong><p>{{ who(race.current) }} added a gate to {{ suite }} {{ race.current.gateUpdatedAt ? rel(race.current.gateUpdatedAt).text : '' }}: {{ gateSummaryText(race.current.gate) }}. Your rule is kept below; save again to replace theirs. <span class="mono small">412 GATE_CHANGED</span></p></div>
      </div>
      <div v-if="invalid" id="ev-g-err" class="callout callout-danger" role="alert" data-ev-g-invalid>
        <CircleX class="ic" :size="16" aria-hidden="true" />
        <div><strong>{{ errorCount(errors) === 1 ? '1 field is not valid' : `${errorCount(errors)} fields are not valid` }}</strong><p>Fix the marked fields and save again. <span class="mono small">400 GATE_INVALID</span></p></div>
      </div>
      <div v-if="cannotResolve" class="callout callout-warning" role="status" data-ev-g-noagent>
        <TriangleAlert class="ic" :size="16" aria-hidden="true" />
        <div><strong>The baseline rule cannot resolve yet</strong><p>The suite's last run carried no agent id, so an alias has nothing to point at. Runs need <span class="mono">agent</span> set (the SDK's <span class="mono">writeResults</span> option), or leave the baseline off.</p></div>
      </div>
      <p v-if="first" class="small muted" data-ev-g-intro>A gate decides pass or fail for each new run of this suite; the CI step exits non-zero on fail. Runs already stored keep their verdict.</p>
      <div class="field">
        <label for="ev-g-min">Minimum pass rate</label>
        <span class="ev-g-pct"><input id="ev-g-min" v-model="form.minPassRate" class="mono" inputmode="decimal" :aria-invalid="errors.minPassRate ? 'true' : undefined" :aria-describedby="errors.minPassRate ? 'ev-g-min-m' : 'ev-g-min-h'" data-ev-g-min><span class="muted">%</span></span>
        <p v-if="errors.minPassRate" id="ev-g-min-m" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errors.minPassRate }}</p>
        <p v-else id="ev-g-min-h" class="field-hint">Share of cases that must pass.</p>
      </div>
      <fieldset class="field ev-g-set" data-ev-g-scores>
        <legend>Minimum score means <span class="muted">(optional)</span></legend>
        <template v-for="(r, i) in form.scores" :key="i">
          <div class="ev-g-row">
            <span class="select-wrap"><select v-model="r.name" :aria-label="`Score ${i + 1}`"><option v-for="n in scoreNames" :key="n" :value="n">{{ n }}</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></span>
            <input v-model="r.min" :aria-label="`Minimum ${r.name} mean`" class="mono" :aria-invalid="errors.scoreRows?.[i] ? 'true' : undefined" :aria-describedby="errors.scoreRows?.[i] ? `ev-g-s-m-${i}` : undefined" data-ev-g-score-min>
            <Button type="button" variant="ghost" size="icon-sm" :aria-label="`Remove score rule ${i + 1}`" @click="form.scores.splice(i, 1)"><X class="ic" :size="14" aria-hidden="true" /></Button>
          </div>
          <p v-if="errors.scoreRows?.[i]" :id="`ev-g-s-m-${i}`" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errors.scoreRows[i] }}</p>
        </template>
        <p v-if="!form.scores.length && scoreNames.length" class="muted small">No score rules.</p>
        <Button v-if="scoreNames.length" type="button" variant="ghost" size="sm" data-ev-g-add-score @click="addScore"><Plus class="ic" :size="14" aria-hidden="true" />Add score rule</Button>
        <p v-else class="muted small">This suite's runs carry no scores.</p>
      </fieldset>
      <fieldset class="ap-ev ev-g-base" data-ev-g-base>
        <legend class="h-sub">Baseline</legend>
        <label class="ap-ev-row" for="ev-g-b-on"><input id="ev-g-b-on" v-model="form.baselineOn" type="checkbox"><span><span>Compare with a baseline</span><span class="block muted small">The gate also compares each run with the last passing run of the version the alias points at.</span></span></label>
        <div class="ev-g-grid">
          <div class="field ev-g-f-al">
            <label for="ev-g-al">Alias</label>
            <span class="select-wrap"><select id="ev-g-al" v-model="form.alias" :aria-invalid="errors.alias ? 'true' : undefined"><option v-for="a in aliases.length ? aliases : (form.alias ? [form.alias] : [])" :key="a" :value="a">{{ a }}</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></span>
            <p v-if="errors.alias" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errors.alias }}</p>
          </div>
          <div class="field ev-g-f-ref">
            <label for="ev-g-ref">On git ref</label>
            <input id="ev-g-ref" v-model="form.ref" class="mono" :aria-invalid="errors.ref ? 'true' : undefined" :aria-describedby="errors.ref ? 'ev-g-ref-m' : 'ev-g-ref-h'" data-ev-g-ref>
            <p v-if="errors.ref" id="ev-g-ref-m" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errors.ref }}</p>
            <p v-else id="ev-g-ref-h" class="field-hint">Full ref name, e.g. <span class="mono">refs/heads/main</span>.</p>
          </div>
          <div class="field ev-g-f-drop">
            <label for="ev-g-drop">Max pass-rate drop</label>
            <span class="ev-g-pct"><input id="ev-g-drop" v-model="form.maxDrop" class="mono" :aria-invalid="errors.maxDrop ? 'true' : undefined"><span class="muted">pts</span></span>
            <p v-if="errors.maxDrop" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errors.maxDrop }}</p>
          </div>
        </div>
        <label class="ap-ev-row" for="ev-g-nnf"><input id="ev-g-nnf" v-model="form.noNewFailures" type="checkbox"><span><span>No new failures</span><span class="block muted small">A case that passed on the baseline must pass.</span></span></label>
        <fieldset class="radios ev-g-miss"><legend>When no baseline run exists</legend><label><input v-model="form.onMissing" type="radio" name="ev-g-miss" value="pass"> Skip the baseline rules</label><label><input v-model="form.onMissing" type="radio" name="ev-g-miss" value="fail"> Fail the run</label></fieldset>
      </fieldset>
      <template v-if="lastRun">
        <div class="ev-g-test" data-ev-g-test>
          <Button type="button" variant="secondary" size="sm" :disabled="testing" :aria-busy="testing || undefined" data-ev-g-test-go @click="test">Test this gate</Button>
          <span class="muted small">Checks the rule above against the last run ({{ rel(lastRun.receivedAt).text }}<template v-if="lastRun.gitSha">, <span class="mono">{{ lastRun.gitSha }}</span></template>); nothing is saved.</span>
        </div>
        <div v-if="tested?.lastRun" ref="resEl" class="callout ev-g-res" :class="tested.lastRun.verdict === 'fail' ? 'callout-danger' : 'callout-success'" role="status" data-ev-g-res>
          <CircleX v-if="tested.lastRun.verdict === 'fail'" class="ic" :size="16" aria-hidden="true" /><CircleCheck v-else class="ic" :size="16" aria-hidden="true" />
          <div>
            <strong>{{ tested.lastRun.verdict === 'fail' ? 'The last run would fail this gate' : 'The last run would pass this gate' }}</strong>
            <ul v-if="tested.lastRun.reasons.length" class="ev-reasons"><li v-for="(r, i) in tested.lastRun.reasons" :key="i">{{ r }}</li></ul>
            <p class="small">{{ storedLine(tested.lastRun) }} The {{ tested.previous.runs }} runs before it: {{ tested.previous.wouldPass }} would pass, {{ tested.previous.wouldFail }} would fail.</p>
          </div>
        </div>
      </template>
    </template>
    <template #actions>
      <template v-if="step === 'clear'">
        <Button variant="ghost" @click="step = 'edit'">Cancel</Button>
        <Button variant="destructive" :disabled="clearing" :aria-busy="clearing || undefined" data-ev-g-clear-go @click="clearGate">Clear gate</Button>
      </template>
      <template v-else>
        <Button v-if="!first" variant="ghost" class="t-danger ev-g-clear" data-ev-g-clear @click="step = 'clear'">Clear gate</Button>
        <Button variant="ghost" @click="open = false">Cancel</Button>
        <Button :disabled="saving" :aria-busy="saving || undefined" data-ev-g-save @click="save">{{ saving ? 'Saving…' : first ? 'Add gate' : 'Save gate' }}</Button>
      </template>
    </template>
  </AppDialog>
</template>
