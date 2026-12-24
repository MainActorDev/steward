<script setup lang="ts">
/** Add / edit price (contract §21.6; sketch reach.js:242-250): Model (mono, disabled when editing), Input, Output,
 *  Cache read (optional), Cache write (optional), each "USD / 1M"; a refused save shows "Check the highlighted fields."
 *  with the field messages. `PUT /api/model-prices/:model`. */
import { computed, ref, watch } from 'vue';
import { useQueryClient } from '@tanstack/vue-query';
import { toast } from 'vue-sonner';
import { CircleX } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ApiProblem, api } from '@/api/client';
import { keys } from '@/api/queries';
import { problemText } from '@/api/problems';
import type { ModelPrice } from '@/api/types';
import { checkPrice, priceText } from '@/prices';
import AppDialog from './AppDialog.vue';
import FormAlert from './FormAlert.vue';

const open = defineModel<boolean>('open', { required: true });
/** `price` set: edit that row; else add, with `model` filled in (the unpriced list, the trace's "Add a price" link) */
const props = withDefaults(defineProps<{ price?: ModelPrice | null; model?: string }>(), { price: null, model: '' });
const qc = useQueryClient();
const edit = computed(() => props.price !== null);
const FIELDS = [
  { id: 'rc-in', k: 'inputPerMTok', label: 'Input', optional: false, hint: null },
  { id: 'rc-out', k: 'outputPerMTok', label: 'Output', optional: false, hint: null },
  { id: 'rc-cr', k: 'cacheReadPerMTok', label: 'Cache read (optional)', optional: true, hint: 'Empty: cache reads are priced as input.' },
  { id: 'rc-cw', k: 'cacheWritePerMTok', label: 'Cache write (optional)', optional: true, hint: 'Empty: cache writes are priced as input.' },
] as const;
type K = (typeof FIELDS)[number]['k'];
const model = ref('');
const vals = ref<Record<K, string>>({ inputPerMTok: '', outputPerMTok: '', cacheReadPerMTok: '', cacheWritePerMTok: '' });
const errs = ref<Partial<Record<K, string>>>({});
const modelErr = ref<string | null>(null);
const checkFailed = ref(false);
const failed = ref<ApiProblem | null>(null);
const busy = ref(false);
watch(open, (o) => {
  if (!o) return;
  const p = props.price;
  model.value = p?.model ?? props.model;
  vals.value = { inputPerMTok: priceText(p?.inputPerMTok), outputPerMTok: priceText(p?.outputPerMTok), cacheReadPerMTok: priceText(p?.cacheReadPerMTok), cacheWritePerMTok: priceText(p?.cacheWritePerMTok) };
  errs.value = {}; modelErr.value = null; checkFailed.value = false; failed.value = null;
}, { immediate: true });

async function submit(): Promise<void> {
  const out: Partial<Record<K, number>> = {};
  const e: Partial<Record<K, string>> = {};
  for (const f of FIELDS) { const r = checkPrice(vals.value[f.k], f.optional); if (r.error) e[f.k] = r.error; else if (r.value !== null) out[f.k] = r.value; }
  const m = model.value.trim();
  modelErr.value = m ? null : 'Enter the model name.';
  errs.value = e; failed.value = null;
  checkFailed.value = Object.keys(e).length > 0 || modelErr.value !== null;
  if (checkFailed.value) return;
  busy.value = true;
  try {
    await api(`/api/model-prices/${encodeURIComponent(m)}`, { method: 'PUT', body: out });
    void qc.invalidateQueries({ queryKey: keys.prices });
    open.value = false;
    toast('Price saved. New spans use it.');
  } catch (x) {
    if (x instanceof ApiProblem && x.status === 400 && x.code === 'INVALID_REQUEST') checkFailed.value = true;
    else failed.value = x instanceof ApiProblem ? x : null;
  } finally { busy.value = false; }
}
</script>

<template>
  <AppDialog v-model:open="open" :title="edit ? `Edit price: ${price!.model}` : 'Add price'" wide>
    <div v-if="checkFailed" class="callout callout-danger" role="alert" data-form-alert data-code="400 INVALID_REQUEST"><CircleX class="ic" :size="16" aria-hidden="true" /><div><strong>Check the highlighted fields.</strong><p>Prices are numbers from 0 to 1,000,000 USD per 1M tokens (400 INVALID_REQUEST).</p></div></div>
    <FormAlert v-else-if="failed" :message="problemText(failed).title" :fix="failed.detail ?? problemText(failed).fix" :code="`${failed.status} ${failed.code}`" />
    <form id="rc-pf" class="rc-pf" novalidate @submit.prevent="submit">
      <div class="field" :class="{ 'field-err': !!modelErr }">
        <label for="rc-m">Model</label>
        <Input id="rc-m" v-model="model" class="mono" autocomplete="off" :disabled="edit || busy" :aria-invalid="modelErr ? 'true' : undefined" :aria-describedby="modelErr ? 'rc-m-e' : 'rc-m-h'" />
        <p v-if="modelErr" id="rc-m-e" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ modelErr }}</p>
        <p v-else id="rc-m-h" class="field-hint">Exact model name the app sends (<span class="mono">gen_ai.response.model</span>), or <span class="mono">provider/model</span>.</p>
      </div>
      <div class="rc-grid">
        <div v-for="f in FIELDS" :key="f.id" class="field" :class="{ 'field-err': !!errs[f.k] }" :data-price-field="f.k">
          <label :for="f.id">{{ f.label }}</label>
          <div class="input-suffix"><Input :id="f.id" v-model="vals[f.k]" class="num" inputmode="decimal" autocomplete="off" :disabled="busy" :aria-invalid="errs[f.k] ? 'true' : undefined" :aria-describedby="errs[f.k] ? `${f.id}-e` : f.hint ? `${f.id}-h` : undefined" /><span>USD / 1M</span></div>
          <p v-if="errs[f.k]" :id="`${f.id}-e`" class="field-msg"><CircleX class="ic" :size="12" aria-hidden="true" />{{ errs[f.k] }}</p>
          <p v-else-if="f.hint" :id="`${f.id}-h`" class="field-hint">{{ f.hint }}</p>
        </div>
      </div>
      <p class="muted small">Applies to spans received after you save. Stored costs are not changed.</p>
    </form>
    <template #actions>
      <Button variant="ghost" type="button" @click="open = false">Cancel</Button>
      <Button type="submit" form="rc-pf" :disabled="busy" :aria-busy="busy || undefined" data-save>{{ edit ? 'Save price' : 'Add price' }}</Button>
    </template>
  </AppDialog>
</template>
