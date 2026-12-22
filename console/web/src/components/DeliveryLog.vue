<script setup lang="ts">
/** The delivery log (sketch budgets.js:117-122; contract §18.7): "Deliveries · kept 30 days", newest first — Time ·
 *  Threshold (Soft / Hard / Test) · Attempt n/3 · Status (+ "next in …" while retrying) · HTTP · Error class · Message id.
 *  Never the receiver's host, URL path or answer body. "Load more" by the server's cursor. */
import { computed, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { Button } from '@/components/ui/button';
import { Table } from '@/components/ui/table';
import { fetchDeliveries, keys } from '@/api/queries';
import type { DeliveryRow } from '@/api/types';
import { DELIVERY_PILL, deliveryThreshold, messageId } from '@/budget';
import { rel } from '@/format';
import ProblemBlock from './ProblemBlock.vue';
import SkeletonRows from './SkeletonRows.vue';
import StatusPill from './StatusPill.vue';

const props = defineProps<{ pid: string }>();
const q = useQuery({ queryKey: computed(() => keys.deliveries(props.pid)), queryFn: () => fetchDeliveries(props.pid, null) });
// later pages, appended below the first (a refetch of the first page starts over)
const more = ref<DeliveryRow[]>([]);
const nextCursor = ref<string | null>(null);
const loadingMore = ref(false);
const moreError = ref<unknown>(null);
watch(() => q.data.value, (d) => { more.value = []; nextCursor.value = d?.next ?? null; moreError.value = null; }, { immediate: true });
const rows = computed(() => [...(q.data.value?.deliveries ?? []), ...more.value]);
async function loadMore(): Promise<void> {
  if (!nextCursor.value) return;
  loadingMore.value = true;
  moreError.value = null;
  try {
    const page = await fetchDeliveries(props.pid, nextCursor.value);
    more.value = [...more.value, ...page.deliveries];
    nextCursor.value = page.next;
  } catch (err) { moreError.value = err; } finally { loadingMore.value = false; }
}
const nextIn = (iso: string): string => `next ${rel(iso).text.replace(/ ago$/, '')}`;
</script>

<template>
  <section class="bu-sub" aria-labelledby="bu-dl" data-deliveries>
    <h2 id="bu-dl" class="h-sub">Deliveries <span class="muted small">· kept 30 days</span></h2>
    <SkeletonRows v-if="q.isPending.value" :rows="3" :cols="7" />
    <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
    <p v-else-if="rows.length === 0" class="muted small bu-none" data-no-deliveries>No deliveries yet.</p>
    <template v-else>
      <Table data-table="deliveries">
        <thead><tr><th scope="col">Time</th><th scope="col">Threshold</th><th scope="col" class="num">Attempt</th><th scope="col">Status</th><th scope="col" class="num">HTTP</th><th scope="col">Error</th><th scope="col">Message id</th></tr></thead>
        <tbody>
          <tr v-for="d in rows" :key="d.id" :data-delivery="d.id">
            <td :title="rel(d.createdAt).title ?? undefined">{{ rel(d.createdAt).text }}</td>
            <td>{{ deliveryThreshold(d) }}</td>
            <td class="num">{{ d.attempt }}/3</td>
            <td><StatusPill :status="DELIVERY_PILL[d.status].status" :label="DELIVERY_PILL[d.status].label" /><template v-if="d.status === 'pending' && d.nextAttemptAt">{{ ' ' }}<span class="muted small" data-next>{{ nextIn(d.nextAttemptAt) }}</span></template></td>
            <td class="num mono">{{ d.httpStatus ?? '—' }}</td>
            <td class="mono">{{ d.errorClass ?? '—' }}</td>
            <td class="mono muted">{{ messageId(d.id) }}</td>
          </tr>
        </tbody>
      </Table>
      <ProblemBlock v-if="moreError" :error="moreError" :retry="loadMore" />
      <div v-if="nextCursor" class="row-gap bu-more"><Button variant="secondary" size="sm" :disabled="loadingMore" :aria-busy="loadingMore || undefined" data-load-more @click="loadMore">Load more</Button></div>
    </template>
  </section>
</template>
