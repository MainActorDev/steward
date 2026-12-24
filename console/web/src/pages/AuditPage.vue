<script setup lang="ts">
/** Audit log (sketch variant-a.js:144, admin.js:53-70; contract §14): When, Who, What (words + the action code),
 *  Target, Details (a summary line; the JSON on expand). "Older" pages by `before` (in the URL); no "Newer" (not
 *  drawn). Filters are in the contract but not drawn, so not built (S1). */
import { computed } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter } from 'vue-router';
import { ChevronRight } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fetchAudit, keys } from '@/api/queries';
import type { Me } from '@/api/types';
import { actionWords, auditSummary, auditTarget } from '@/audit';
import { nameOnly } from '@/keyHealth';
import EmptyState from '@/components/EmptyState.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import { vScrollFocus } from '@/lib/scrollFocus';

defineProps<{ me: Me }>();
const route = useRoute();
const router = useRouter();
const before = computed(() => (typeof route.query['before'] === 'string' && /^\d+$/.test(route.query['before']) ? route.query['before'] : null));
const q = useQuery({ queryKey: computed(() => keys.audit(before.value)), queryFn: () => fetchAudit(before.value) });
const older = (): void => { const n = q.data.value?.next; if (n) void router.push({ query: { ...route.query, before: n } }); };
</script>

<template>
  <PageHeader>
    Audit log
    <template #sub><span class="muted">Changes to users, keys and projects. Sign-ins are kept separately for 90 days.</span></template>
  </PageHeader>
  <SkeletonRows v-if="q.isPending.value" :rows="8" :cols="5" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <EmptyState v-else-if="!q.data.value?.entries.length" title="Nothing changed yet">Changes to users, keys and projects are recorded here with who made them.</EmptyState>
  <template v-else>
    <Table class="tbl-audit" data-table="audit">
      <TableHeader><TableRow>
        <TableHead scope="col">When</TableHead><TableHead scope="col">Who</TableHead><TableHead scope="col">What</TableHead><TableHead scope="col">Target</TableHead><TableHead scope="col">Details</TableHead>
      </TableRow></TableHeader>
      <TableBody>
        <TableRow v-for="a in q.data.value.entries" :key="a.id" :data-audit="a.action">
          <TableCell><RelTime :iso="a.at" /></TableCell>
          <TableCell class="c-name"><span class="trunc" :title="a.actorLabel">{{ nameOnly(a.actorLabel) }}</span></TableCell>
          <TableCell>{{ actionWords(a.action) }} <span class="mono muted small">{{ a.action }}</span></TableCell>
          <TableCell><span class="muted small">{{ auditTarget(a).type }}</span> <span class="mono">{{ auditTarget(a).id }}</span></TableCell>
          <TableCell class="c-detail">
            <details>
              <summary><span v-if="auditSummary(a)" class="trunc">{{ auditSummary(a) }}</span><span v-else class="trunc"><span class="muted">—</span></span></summary>
              <pre v-scroll-focus class="code small">{{ JSON.stringify(a.detail, null, 2) }}</pre>
            </details>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
    <div class="pager"><span class="muted small">Newest first · 50 per page</span><Button variant="secondary" size="sm" :disabled="!q.data.value.next" data-action="older" @click="older">Older<ChevronRight class="ic" :size="14" aria-hidden="true" /></Button></div>
  </template>
</template>
