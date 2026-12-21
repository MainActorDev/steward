<script setup lang="ts">
/** Redaction rules, variant A1 (sketch content.js:290-315, 339-347): the ordered table (name, pattern, flags; an
 *  admin moves a rule up or down, edits or removes it) with an inline form under it for a new or edited rule, and
 *  "Test" on sample text (`POST …/redaction-rules/test`, stores nothing). Every change saves the full list
 *  (`PUT …/redaction-rules`, audited); a refused rule shows its code under the pattern (K13). Members read. */
import { computed, nextTick, ref } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { ChevronDown, CircleX, Plus, TriangleAlert } from '@lucide/vue';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { Project, RedactionRule, RuleTestResponse } from '@/api/types';
import ConfirmDialog from './ConfirmDialog.vue';
import FormAlert from './FormAlert.vue';
import { Marked } from './RedactionMarks';
import StatusPill from './StatusPill.vue';
import { vScrollFocus } from '@/lib/scrollFocus';

const props = defineProps<{ project: Project; isAdmin: boolean }>();
const qc = useQueryClient();
const RULE_CODES = new Set(['RULE_INVALID', 'RULE_MATCHES_EMPTY', 'RULE_TOO_SLOW']);
const rules = computed(() => props.project.redactionRules);
const editing = ref<number | 'new' | null>(null);
const name = ref('');
const pattern = ref('');
const flags = ref<'' | 'i'>('');
const sample = ref('');
const result = ref<RuleTestResponse | null>(null);
const patErr = ref<{ text: string; code: string } | null>(null);
const nameErr = ref<string | null>(null);
const formErr = ref<{ message: string; fix?: string | null; code: string } | null>(null);
const busy = ref(false);
const removing = ref<number | null>(null);
const removeOpen = ref(false);
const removeErr = ref<{ message: string; fix?: string | null; code: string } | null>(null);
const editName = computed(() => (typeof editing.value === 'number' ? rules.value[editing.value]?.name ?? '' : ''));

function open(i: number | 'new'): void {
  editing.value = i;
  const r = typeof i === 'number' ? rules.value[i]! : { name: '', pattern: '', flags: '' as const };
  name.value = r.name; pattern.value = r.pattern; flags.value = r.flags;
  sample.value = ''; result.value = null; patErr.value = null; nameErr.value = null; formErr.value = null;
  void nextTick(() => document.getElementById(i === 'new' ? 'rf-name' : 'rf-pat')?.focus());
}
function cancel(): void { editing.value = null; }
const formRule = (): RedactionRule => ({ name: name.value.trim(), pattern: pattern.value, flags: flags.value });
const asProblem = (e: unknown): { message: string; fix?: string | null; code: string } | null =>
  (e instanceof ApiProblem ? { message: problemText(e).title, fix: e.detail ?? problemText(e).fix, code: `${e.status} ${e.code}` } : null);

/** saves the full list; a K13 code lands under the pattern of the form, anything else above the form */
async function put(list: RedactionRule[], done: string): Promise<boolean> {
  try {
    await api(`/api/projects/${encodeURIComponent(props.project.id)}/redaction-rules`, { method: 'PUT', body: { rules: list } });
    await Promise.all([qc.invalidateQueries({ queryKey: keys.project(props.project.id) }), qc.invalidateQueries({ queryKey: keys.projects }), qc.invalidateQueries({ queryKey: keys.system })]);
    toast(done);
    return true;
  } catch (e) {
    if (e instanceof ApiProblem && RULE_CODES.has(e.code) && editing.value !== null) {
      const t = problemText(e);
      patErr.value = { text: `${t.title}. ${t.fix ?? ''}`.trim(), code: `${e.status} ${e.code}` };
    } else if (editing.value !== null) formErr.value = asProblem(e);
    else toast(asProblem(e)?.message ?? "Couldn't save the rules");
    return false;
  }
}

async function save(): Promise<void> {
  nameErr.value = name.value.trim() ? null : 'Enter a name.';
  patErr.value = pattern.value ? null : { text: 'Enter a pattern.', code: '' };
  formErr.value = null;
  if (nameErr.value || patErr.value) return;
  const list = [...rules.value];
  if (editing.value === 'new') list.push(formRule()); else if (typeof editing.value === 'number') list[editing.value] = formRule();
  busy.value = true;
  try { if (await put(list, 'Rules saved. The change is in the audit log.')) editing.value = null; } finally { busy.value = false; }
}

async function move(i: number, d: -1 | 1): Promise<void> {
  const list = [...rules.value];
  if (i + d < 0 || i + d >= list.length) return;
  [list[i], list[i + d]] = [list[i + d]!, list[i]!];
  busy.value = true;
  try { if (await put(list, 'Rules saved. The change is in the audit log.')) await nextTick(() => document.querySelector<HTMLButtonElement>(`[data-rule="${CSS.escape(list[i + d]!.name)}"] [data-move="${d}"]:not(:disabled)`)?.focus()); } finally { busy.value = false; }
}

function askRemove(i: number): void { removing.value = i; removeErr.value = null; removeOpen.value = true; }
async function remove(): Promise<void> {
  if (removing.value === null) return;
  const list = rules.value.filter((_, j) => j !== removing.value);
  busy.value = true;
  try {
    await api(`/api/projects/${encodeURIComponent(props.project.id)}/redaction-rules`, { method: 'PUT', body: { rules: list } });
    await Promise.all([qc.invalidateQueries({ queryKey: keys.project(props.project.id) }), qc.invalidateQueries({ queryKey: keys.projects })]);
    removeOpen.value = false; editing.value = null;
    toast('Rule removed. The change is in the audit log.');
  } catch (e) { removeErr.value = asProblem(e); } finally { busy.value = false; }
}

async function test(): Promise<void> {
  result.value = null; patErr.value = null;
  if (!pattern.value) { patErr.value = { text: 'Enter a pattern.', code: '' }; return; }
  try {
    result.value = await api<RuleTestResponse>(`/api/projects/${encodeURIComponent(props.project.id)}/redaction-rules/test`, { method: 'POST', body: { rules: [{ ...formRule(), name: formRule().name || 'name' }], sample: sample.value } });
  } catch (e) {
    if (e instanceof ApiProblem && RULE_CODES.has(e.code)) { const t = problemText(e); patErr.value = { text: `${t.title}. ${t.fix ?? ''}`.trim(), code: `${e.status} ${e.code}` }; } else formErr.value = asProblem(e);
  }
}
</script>

<template>
  <div id="rc-rules" class="rc-sub" data-rules>
    <div class="rc-sub-h">
      <h3 class="c-sec-h">Redaction rules <span class="muted">· {{ rules.length }} of 50, run in this order</span></h3>
      <button v-if="isAdmin && editing === null" type="button" class="btn btn-secondary btn-sm" data-action="rule-add" @click="open('new')"><Plus class="ic" :size="14" aria-hidden="true" />Add rule</button>
    </div>
    <div class="callout callout-warning rc-note" data-rules-note><TriangleAlert class="ic" :size="16" aria-hidden="true" /><div><strong>Never put a real secret in a rule.</strong><p>Rules are visible to members and kept in the audit log.</p></div></div>
    <p class="small muted rc-builtin">Always on, before these rules: API keys, bearer and basic credentials, private keys, JWTs, password-style assignments, card numbers.</p>
    <div v-scroll-focus class="table-wrap">
      <table class="tbl tbl-rules" data-table="rules">
        <thead><tr><th scope="col"><span class="sr">Order</span>#</th><th scope="col">Name</th><th scope="col">Pattern</th><th scope="col">Flags</th><th v-if="isAdmin" scope="col"><span class="sr">Actions</span></th></tr></thead>
        <tbody>
          <tr v-for="(r, i) in rules" :key="r.name" :data-rule="r.name" :aria-selected="editing === i ? 'true' : undefined">
            <td class="c-ord">
              <span v-if="isAdmin" class="rc-ord">
                <button type="button" class="btn btn-ghost btn-icon-sm" data-move="-1" :aria-label="`Move ${r.name} up`" :disabled="i === 0 || busy" @click="move(i, -1)"><ChevronDown class="ic rot180" :size="14" aria-hidden="true" /></button>
                <button type="button" class="btn btn-ghost btn-icon-sm" data-move="1" :aria-label="`Move ${r.name} down`" :disabled="i === rules.length - 1 || busy" @click="move(i, 1)"><ChevronDown class="ic" :size="14" aria-hidden="true" /></button>
              </span>
              <span v-else class="muted">{{ i + 1 }}</span>
            </td>
            <td><span class="mono">{{ r.name }}</span><template v-if="project.redactionFailedAt && project.redactionFailedRule === r.name">{{ ' ' }}<StatusPill status="error" label="Timed out" /></template></td>
            <td class="c-pat"><span class="mono trunc" :title="r.pattern">{{ r.pattern }}</span></td>
            <td class="small"><template v-if="r.flags === 'i'">ignore case</template><span v-else class="muted">none</span></td>
            <td v-if="isAdmin" class="c-act"><span class="rc-act"><button type="button" class="btn btn-ghost btn-sm" data-action="rule-edit" @click="open(i)">Edit</button><button type="button" class="btn btn-ghost btn-sm t-danger" data-action="rule-remove" @click="askRemove(i)">Remove</button></span></td>
          </tr>
          <tr v-if="!rules.length"><td :colspan="isAdmin ? 5 : 4" class="muted small">No rules yet.</td></tr>
        </tbody>
      </table>
    </div>
    <div v-if="isAdmin && editing !== null" class="rc-inline">
      <form id="rc-form" class="rc-form" novalidate :aria-label="editing === 'new' ? 'New rule' : `Edit rule ${editName}`" data-rule-form @submit.prevent="save">
        <h3 class="c-sec-h"><template v-if="editing === 'new'">New rule</template><template v-else>Edit rule <span class="mono">{{ editName }}</span></template></h3>
        <FormAlert v-if="formErr" :message="formErr.message" :fix="formErr.fix" :code="formErr.code" />
        <div class="rc-form-grid">
          <div class="field" :class="{ 'field-err': nameErr }">
            <label for="rf-name">Name</label>
            <input id="rf-name" v-model="name" class="mono" autocomplete="off" spellcheck="false" :aria-invalid="nameErr ? 'true' : undefined" :aria-describedby="nameErr ? 'rf-name-e' : 'rf-name-h'">
            <p v-if="nameErr" id="rf-name-e" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" /><span>{{ nameErr }}</span></p>
            <p v-else id="rf-name-h" class="field-hint">Shows in the text as <span class="mono">[REDACTED:rule:{{ name.trim() || 'name' }}]</span>.</p>
          </div>
          <div class="field">
            <label for="rf-flags">Flags</label>
            <span class="select-wrap"><select id="rf-flags" v-model="flags"><option value="">none</option><option value="i">ignore case</option></select><ChevronDown class="ic select-chev" :size="14" aria-hidden="true" /></span>
          </div>
          <div class="field rf-pat" :class="{ 'field-err': patErr }">
            <label for="rf-pat">Pattern (JavaScript regular expression)</label>
            <input id="rf-pat" v-model="pattern" class="mono" autocomplete="off" spellcheck="false" maxlength="512" :aria-invalid="patErr ? 'true' : undefined" :aria-describedby="patErr ? 'rf-pat-e' : 'rf-pat-h'">
            <p v-if="patErr" id="rf-pat-e" class="field-msg" data-rule-error><CircleX class="ic" :size="12" aria-hidden="true" /><span>{{ patErr.text }}<template v-if="patErr.code">{{ ' ' }}<span class="mono">{{ patErr.code }}</span></template></span></p>
            <p v-else id="rf-pat-h" class="field-hint">Up to 512 characters. A pattern that matches empty text is refused.</p>
          </div>
          <div class="field rf-test">
            <label for="rf-sample">Try it on sample text</label>
            <textarea id="rf-sample" v-model="sample" rows="2" maxlength="4096" aria-describedby="rf-res"></textarea>
            <p id="rf-res" class="rf-res small" aria-live="polite" data-rule-result>
              <span v-if="patErr && patErr.code" class="muted">Not tested: the pattern was refused.</span>
              <template v-else-if="result">Result: <span class="mono"><Marked :text="result.text" /></span></template>
            </p>
            <div class="row-gap"><button type="button" class="btn btn-secondary btn-sm" data-action="rule-test" :disabled="!sample" @click="test">Test</button><span class="small muted">The sample is not stored.</span></div>
          </div>
        </div>
        <div class="row-gap"><button type="submit" class="btn btn-primary" :disabled="busy" :aria-busy="busy || undefined">Save rule</button><button type="button" class="btn btn-ghost" @click="cancel">Cancel</button></div>
      </form>
    </div>
    <ConfirmDialog v-if="isAdmin" v-model:open="removeOpen" title="Remove this rule?" confirm-label="Remove rule" :busy="busy" :error="removeErr" @confirm="remove">
      <p v-if="removing !== null && rules[removing]">Rule <span class="mono">{{ rules[removing]!.name }}</span> stops redacting content that arrives from now on. Content stored before keeps its <span class="mono">[REDACTED:rule:{{ rules[removing]!.name }}]</span> markers.</p>
    </ConfirmDialog>
  </div>
</template>
