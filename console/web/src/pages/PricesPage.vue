<script setup lang="ts">
import { vScrollFocus } from '@/lib/scrollFocus';
/** Model prices (S5, contract §21.6; sketch reach.js:228-240, variant A `#/admin/prices`): the install-wide price table
 *  (keyset pages of 100 by model name, "Load more" while there is a next page), the admin's Add / Import / Edit /
 *  Delete, and the "Unpriced models (30 days)" list (X3). `?add={model}` (the trace's "Add a price for {model}") opens
 *  the add dialog with the model filled in. */
import { computed, ref, watch } from 'vue';
import { useInfiniteQuery, useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { Plus, Upload } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { fetchPrices, fetchUnpriced, keys } from '@/api/queries';
import type { Me, ModelPrice } from '@/api/types';
import { num, tok, usd } from '@/format';
import { nameOnly } from '@/keyHealth';
import { NOTE, UNPRICED_EMPTY, UNPRICED_NOTE, updatedByText } from '@/prices';
import DeletePriceDialog from '@/components/DeletePriceDialog.vue';
import EmptyState from '@/components/EmptyState.vue';
import ImportPricesDialog from '@/components/ImportPricesDialog.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import PriceDialog from '@/components/PriceDialog.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

const props = defineProps<{ me: Me }>();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const route = useRoute();
const router = useRouter();
const q = useInfiniteQuery({
  queryKey: keys.prices, initialPageParam: null as string | null,
  queryFn: ({ pageParam }) => fetchPrices(pageParam), getNextPageParam: (last) => last.next,
});
const rows = computed<ModelPrice[]>(() => q.data.value?.pages.flatMap((p) => p.items) ?? []);
const total = computed(() => q.data.value?.pages[0]?.total ?? 0);
const uq = useQuery({ queryKey: keys.unpriced, queryFn: fetchUnpriced });

const addOpen = ref(false);
const addModel = ref('');
const editRow = ref<ModelPrice | null>(null);
const editOpen = ref(false);
const delModel = ref('');
const delOpen = ref(false);
const impOpen = ref(false);
const add = (model = ''): void => { addModel.value = model; addOpen.value = true; };
const edit = (r: ModelPrice): void => { editRow.value = r; editOpen.value = true; };
const del = (r: ModelPrice): void => { delModel.value = r.model; delOpen.value = true; };
// `?add={model}`: open the add dialog once (admins), then drop the parameter so a reload does not reopen it
watch(() => route.query['add'], (m) => {
  if (typeof m !== 'string' || !isAdmin.value) return;
  add(m);
  const { add: _drop, ...rest } = route.query; void _drop;
  void router.replace({ query: rest });
}, { immediate: true });
const p6 = (v: number | null): string | null => (v === null ? null : usd(v));
</script>

<template>
  <PageHeader>
    Model prices
    <template #sub><span class="muted">What OpenTelemetry model calls cost, per 1M tokens</span></template>
    <template v-if="isAdmin" #actions>
      <Button variant="secondary" data-action="import" @click="impOpen = true"><Upload class="ic" :size="14" aria-hidden="true" />Import LiteLLM file</Button>
      <Button data-action="add-price" @click="add()"><Plus class="ic" :size="14" aria-hidden="true" />Add price</Button>
    </template>
  </PageHeader>
  <SkeletonRows v-if="q.isPending.value" :rows="6" :cols="7" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <template v-else-if="!rows.length">
    <EmptyState title="No prices yet">
      OTLP calls show cost unknown until a price exists. Steward apps send their own cost and are not affected.
      <template v-if="isAdmin" #actions>
        <Button variant="secondary" @click="impOpen = true"><Upload class="ic" :size="14" aria-hidden="true" />Import LiteLLM file</Button>
        <Button @click="add()"><Plus class="ic" :size="14" aria-hidden="true" />Add price</Button>
      </template>
    </EmptyState>
    <p class="muted small rc-apply" data-prices-note>{{ NOTE }}</p>
  </template>
  <template v-else>
    <p class="muted small rc-apply" data-prices-note>{{ NOTE }}</p>
    <MemberNote v-if="!isAdmin" />
    <div v-scroll-focus class="table-wrap">
      <table class="tbl tbl-prices" data-table="prices">
        <thead><tr>
          <th scope="col">Model</th><th scope="col" class="num">Input</th><th scope="col" class="num">Output</th><th scope="col" class="num">Cache read</th><th scope="col" class="num">Cache write</th>
          <th scope="col">Updated by</th><th scope="col">When</th><th v-if="isAdmin" scope="col"><span class="sr">Actions</span></th>
        </tr></thead>
        <tbody>
          <tr v-for="r in rows" :key="r.model" :data-price="r.model">
            <td class="c-model"><span class="mono trunc" :title="r.model">{{ r.model }}</span></td>
            <td v-for="(v, i) in [r.inputPerMTok, r.outputPerMTok, r.cacheReadPerMTok, r.cacheWritePerMTok]" :key="i" class="num"><template v-if="p6(v) !== null">{{ p6(v) }}</template><span v-else class="muted">—</span></td>
            <td class="c-by"><span v-if="r.updatedBy" class="trunc" :title="r.updatedBy">{{ updatedByText(r.updatedBy, r.updatedVia, nameOnly) }}</span><span v-else class="muted">—</span></td>
            <td class="c-when"><RelTime :iso="r.updatedAt" /></td>
            <td v-if="isAdmin" class="c-act">
              <Button variant="ghost" size="sm" data-action="edit" @click="edit(r)">Edit</Button>
              <Button variant="ghost" size="sm" class="t-danger" data-action="delete" @click="del(r)">Delete</Button>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <div class="pager">
      <span class="muted small" data-prices-count>{{ num(total) }} models · by name</span>
      <Button v-if="q.hasNextPage.value" variant="secondary" size="sm" :disabled="q.isFetchingNextPage.value" :aria-busy="q.isFetchingNextPage.value || undefined" data-more @click="q.fetchNextPage()">Load more</Button>
    </div>
  </template>

  <section v-if="!q.isPending.value && !q.isError.value && rows.length" class="a-sec" aria-labelledby="rc-unp" data-unpriced>
    <h2 id="rc-unp" class="h-sec">Unpriced models (30 days)</h2>
    <SkeletonRows v-if="uq.isPending.value" :rows="2" :cols="isAdmin ? 5 : 4" />
    <ProblemBlock v-else-if="uq.isError.value" :error="uq.error.value" :retry="() => uq.refetch()" />
    <p v-else-if="!uq.data.value?.items.length" class="muted" data-unpriced-empty>{{ UNPRICED_EMPTY }}</p>
    <template v-else>
      <div v-scroll-focus class="table-wrap">
        <table class="tbl tbl-unp" data-table="unpriced">
          <thead><tr><th scope="col">Model</th><th scope="col" class="num">Calls</th><th scope="col" class="num">Tokens</th><th scope="col">Last seen</th><th v-if="isAdmin" scope="col"><span class="sr">Actions</span></th></tr></thead>
          <tbody>
            <tr v-for="u in uq.data.value.items" :key="u.model" :data-unpriced-model="u.model">
              <td class="c-model"><span class="mono trunc" :title="u.model">{{ u.model }}</span></td>
              <td class="num">{{ num(u.calls) }}</td>
              <td class="num"><span :title="tok(u.tokens).title ?? undefined">{{ tok(u.tokens).text }}</span></td>
              <td><RelTime :iso="u.lastSeen" /></td>
              <td v-if="isAdmin" class="c-act"><Button variant="ghost" size="sm" data-action="add-unpriced" @click="add(u.model)">Add price</Button></td>
            </tr>
          </tbody>
        </table>
      </div>
      <p class="muted small">{{ UNPRICED_NOTE }}</p>
    </template>
  </section>

  <PriceDialog v-model:open="addOpen" :model="addModel" />
  <PriceDialog v-if="editRow" v-model:open="editOpen" :price="editRow" />
  <DeletePriceDialog v-model:open="delOpen" :model="delModel" />
  <ImportPricesDialog v-if="isAdmin" v-model:open="impOpen" />
</template>
