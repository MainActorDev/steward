<script setup lang="ts">
/** The keys of one project (sketch admin.js:29-37): Label, Key id, Status, Last used, Ingest health, Created by, and
 *  the admin's Revoke. Empty: what a key is for and who creates one. 8.3 (sketch evals.js:397-404, S11): a Scope column
 *  (`ingest` / `evals`) after Key id; an active `evals` key's health cell reads "posts eval runs only" (it never ingests).
 *  9.4 (contract §21.3, sketch reach.js:205-213): a `serve` key's health cell is "last checked {rel(lastUsedAt)}" (its
 *  last check is `lastUsedAt`, stamped by `POST /v1/serve/authorize`); revoked, or never checked: "—". */
import { Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { KeyRow } from '@/api/types';
import { healthCell, nameOnly } from '@/keyHealth';
import EmptyState from './EmptyState.vue';
import RelTime from './RelTime.vue';
import StatusPill from './StatusPill.vue';

defineProps<{ keys: KeyRow[]; isAdmin: boolean }>();
const emit = defineEmits<{ create: []; revoke: [k: KeyRow] }>();
</script>

<template>
  <EmptyState v-if="!keys.length" title="No keys for this project">
    An app needs a key to send events. Each key is shown once when it is created.
    <template #actions>
      <Button v-if="isAdmin" @click="emit('create')"><Plus class="ic" :size="14" aria-hidden="true" />Create key</Button>
      <span v-else class="muted small">An admin creates keys.</span>
    </template>
  </EmptyState>
  <Table v-else data-table="keys">
    <TableHeader><TableRow>
      <TableHead scope="col">Label</TableHead><TableHead scope="col">Key id</TableHead><TableHead scope="col">Scope</TableHead><TableHead scope="col">Status</TableHead><TableHead scope="col">Last used</TableHead>
      <TableHead scope="col">Ingest health</TableHead><TableHead scope="col">Created by</TableHead><TableHead v-if="isAdmin" scope="col"><span class="sr">Actions</span></TableHead>
    </TableRow></TableHeader>
    <TableBody>
      <TableRow v-for="k in keys" :key="k.id" :data-key="k.id">
        <TableCell class="c-name"><span class="trunc" :title="k.label">{{ k.label }}</span></TableCell>
        <TableCell><span class="mono">{{ k.id }}</span></TableCell>
        <TableCell class="mono small" data-scope>{{ k.scope }}</TableCell>
        <TableCell><StatusPill v-if="k.revokedAt" status="revoked" :label="`Revoked ${k.revokedAt.slice(0, 10)}`" /><StatusPill v-else status="active" /></TableCell>
        <TableCell><RelTime :iso="k.lastUsedAt" empty="never" /></TableCell>
        <TableCell class="c-health" data-health>
          <span v-if="k.scope === 'evals' && !k.revokedAt" class="muted small">posts eval runs only</span>
          <template v-else-if="k.scope === 'serve'">
            <span v-if="!k.revokedAt && k.lastUsedAt" class="muted small" data-serve-checked>last checked <RelTime :iso="k.lastUsedAt" /></span>
            <span v-else class="muted">—</span>
          </template>
          <template v-for="h in [healthCell(k)]" v-else :key="h.kind">
            <span v-if="h.kind === 'none'" class="muted">—</span>
            <StatusPill v-else-if="h.kind === 'warn'" status="warn" :label="h.text" />
            <span v-else class="muted small">{{ h.text }}</span>
          </template>
        </TableCell>
        <TableCell class="small c-created"><span class="c-cr-name" :title="k.createdBy">{{ nameOnly(k.createdBy) }}</span>{{ ' ' }}<span class="c-cr-at">· <RelTime :iso="k.createdAt" /></span></TableCell>
        <TableCell v-if="isAdmin" class="c-act"><Button v-if="!k.revokedAt" variant="ghost" size="sm" class="t-danger" data-action="revoke-key" @click="emit('revoke', k)">Revoke</Button></TableCell>
      </TableRow>
    </TableBody>
  </Table>
</template>
