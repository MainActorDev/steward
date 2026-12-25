<script setup lang="ts">
import { vScrollFocus } from '@/lib/scrollFocus';
/** Import prices (contract §21.6; sketch reach.js:254-290): pick LiteLLM's model_prices_and_context_window.json (the
 *  web refuses a file over 32 MB before uploading), "Check file" → `POST /api/model-prices/import?dryRun=1` → the
 *  preview (Added / Changed / Unchanged / Skipped, the changed models' Input / Output, the note) → "Apply {n} prices"
 *  → `POST /api/model-prices/import`. Each failure is one danger alert; nothing is written until Apply. */
import { computed, ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { ImportPreview } from '@/api/types';
import { num } from '@/format';
import { changeCell, IMPORT_MAX_BYTES, importAlert, mb, TOO_BIG, zeroAlert, type ImportAlert } from '@/prices';
import AppDialog from './AppDialog.vue';

const open = defineModel<boolean>('open', { required: true });
const qc = useQueryClient();
const file = ref<File | null>(null);
const alert = ref<ImportAlert | null>(null);
const preview = ref<ImportPreview | null>(null);
const busy = ref(false);
const input = ref<HTMLInputElement | null>(null);
const reset = (): void => { file.value = null; alert.value = null; preview.value = null; };
watch(open, (o) => { if (o) reset(); });

function pick(e: Event): void {
  const f = (e.target as HTMLInputElement).files?.[0] ?? null;
  preview.value = null;
  file.value = f;
  alert.value = f && f.size > IMPORT_MAX_BYTES ? TOO_BIG : null;
}
function another(): void { reset(); }
const writes = computed(() => (preview.value ? preview.value.added + preview.value.changed : 0));
const canCheck = computed(() => file.value !== null && alert.value === null && !busy.value);

async function send(dryRun: boolean): Promise<ImportPreview> {
  return api<ImportPreview>(`/api/model-prices/import${dryRun ? '?dryRun=1' : ''}`, { method: 'POST', rawBody: file.value! });
}
function fail(e: unknown): void {
  const a = importAlert(e);
  if (a) alert.value = a;
  else if (e instanceof ApiProblem) alert.value = { title: problemText(e).title, body: `${e.detail ?? problemText(e).fix ?? ''} (${e.status} ${e.code})`.trim() };
}
async function check(): Promise<void> {
  if (!canCheck.value) return;
  busy.value = true; alert.value = null;
  try {
    const p = await send(true);
    const z = zeroAlert(p);
    if (z) alert.value = z; else preview.value = p;
  } catch (e) { fail(e); } finally { busy.value = false; }
}
async function apply(): Promise<void> {
  busy.value = true; alert.value = null;
  try {
    const r = await send(false);
    void qc.invalidateQueries({ queryKey: keys.prices });
    void qc.invalidateQueries({ queryKey: keys.audit(null) });
    open.value = false;
    toast(`Imported prices: ${num(r.added)} added, ${num(r.changed)} changed, ${num(r.skipped)} skipped`);
  } catch (e) { preview.value = null; fail(e); } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" title="Import prices" wide>
    <!-- straight in .dlg-body (its flex gap spaces the parts, as the sketch's body does) -->
    <p class="muted" data-import>LiteLLM’s <span class="mono">model_prices_and_context_window.json</span>, up to 32 MB. You see what changes before anything is written.</p>
      <div v-if="file" class="field">
        <label for="rc-file-x">Price file</label>
        <div class="rc-file" data-file><span class="mono trunc" :title="file.name">{{ file.name }}</span><span class="muted small" data-file-size>{{ mb(file.size) }}</span><Button id="rc-file-x" variant="ghost" size="sm" type="button" :disabled="busy" data-action="another" @click="another">Choose another file</Button></div>
      </div>
      <div v-else class="field">
        <label for="rc-file">Price file</label>
        <input id="rc-file" ref="input" type="file" accept="application/json,.json" data-file-input @change="pick">
      </div>
      <div v-if="alert" class="callout callout-danger" role="alert" data-import-alert><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong>{{ alert.title }}</strong><p>{{ alert.body }}</p></div></div>
      <div v-if="preview" class="rc-preview" role="status" data-preview>
        <h3 class="h-sub">Preview</h3>
        <dl class="rc-counts">
          <div><dt>Added</dt><dd>{{ num(preview.added) }}</dd></div>
          <div><dt>Changed</dt><dd>{{ num(preview.changed) }}</dd></div>
          <div><dt>Unchanged</dt><dd>{{ num(preview.unchanged) }}</dd></div>
          <div><dt>Skipped</dt><dd>{{ num(preview.skipped) }}</dd></div>
        </dl>
        <div v-if="preview.changes?.length" v-scroll-focus class="table-wrap">
          <table class="tbl" data-table="changes">
            <thead><tr><th scope="col">Changed model</th><th scope="col" class="num">Input</th><th scope="col" class="num">Output</th></tr></thead>
            <tbody>
              <tr v-for="c in preview.changes" :key="c.model"><td class="mono">{{ c.model }}</td><td class="num">{{ changeCell(c.from, c.to, 'inputPerMTok') }}</td><td class="num">{{ changeCell(c.from, c.to, 'outputPerMTok') }}</td></tr>
            </tbody>
          </table>
        </div>
        <p class="muted small">Only the added and changed models are written. Models not in the file keep their price. Skipped: {{ num(preview.skipped) }} names or prices the Console refuses.</p>
      </div>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button v-if="preview" type="button" :disabled="busy" :aria-busy="busy || undefined" data-action="apply" @click="apply">Apply {{ num(writes) }} prices</Button>
      <Button v-else type="button" :disabled="!canCheck" :aria-busy="busy || undefined" data-action="check" @click="check">Check file</Button>
    </template>
  </AppDialog>
</template>
