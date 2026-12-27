<script setup lang="ts">
/** The keys of one project (sketch admin.js:29-37): Label, Key id, Status, Last used, Ingest health, Created by, and
 *  the admin's Revoke. Empty: what a key is for and who creates one. 8.3 (sketch evals.js:397-404, S11): a Scope column
 *  (`ingest` / `evals`) after Key id; an active `evals` key's health cell reads "posts eval runs only" (it never ingests).
 *  9.4 (contract §21.3, sketch reach.js:205-213): a `serve` key's health cell is "last checked {rel(lastUsedAt)}" (its
 *  last check is `lastUsedAt`, stamped by `POST /v1/serve/authorize`); revoked, or never checked: "—".
 *  steward serve S5 (contract §22.4, sketch serve.js `?v10=a`): "Spend this month" after Status; a serve key's limits
 *  summary under its label; its budget pill ("Over soft limit"; "Hard limit reached" + "runs refused until {day}");
 *  the health cell truncates at 110 px with the full text in the title; admins get "Edit limits" above Revoke (disabled
 *  on a revoked serve key); a line under the table says what the spend counts. */
import { Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { KeyRow } from '@/api/types';
import { healthCell, nameOnly } from '@/keyHealth';
import { dayMonYear, healthText, keyPill, limitsLines, spendAmount } from '@/serveKeys';
import EmptyState from './EmptyState.vue';
import RelTime from './RelTime.vue';
import StatusPill from './StatusPill.vue';

defineProps<{ keys: KeyRow[]; isAdmin: boolean }>();
const emit = defineEmits<{ create: []; revoke: [k: KeyRow]; editLimits: [k: KeyRow] }>();
const isServe = (k: KeyRow): boolean => k.scope === 'serve';
</script>

<template>
  <EmptyState v-if="!keys.length" title="No keys for this project">
    An app needs a key to send events. Each key is shown once when it is created.
    <template #actions>
      <Button v-if="isAdmin" @click="emit('create')"><Plus class="ic" :size="14" aria-hidden="true" />Create key</Button>
      <span v-else class="muted small">An admin creates keys.</span>
    </template>
  </EmptyState>
  <template v-else>
    <Table data-table="keys" class="sv-keys">
      <TableHeader><TableRow>
        <TableHead scope="col">Label</TableHead><TableHead scope="col">Key id</TableHead><TableHead scope="col">Scope</TableHead><TableHead scope="col">Status</TableHead>
        <TableHead scope="col">Last used</TableHead>
        <TableHead scope="col" class="sv-c-health">Ingest health</TableHead><TableHead scope="col">Created by</TableHead><TableHead v-if="isAdmin" scope="col"><span class="sr">Actions</span></TableHead>
      </TableRow></TableHeader>
      <TableBody>
        <TableRow v-for="k in keys" :key="k.id" :data-key="k.id">
          <TableCell class="c-name" :class="{ 'sv-c-label': isServe(k) }">
            <span class="trunc" :title="k.label">{{ k.label }}</span>
            <span v-if="isServe(k)" class="small sv-lim" data-limits :title="`Limits: ${limitsLines(k).join(' · ')}`"><span v-for="l in limitsLines(k)" :key="l" class="trunc">{{ l }}</span></span>
          </TableCell>
          <TableCell><span class="mono">{{ k.id }}</span></TableCell>
          <TableCell class="mono small" data-scope>{{ k.scope }}</TableCell>
          <TableCell data-status-cell>
            <StatusPill v-if="k.revokedAt" status="revoked" :label="`Revoked ${k.revokedAt.slice(0, 10)}`" />
            <template v-for="p in [keyPill(k)]" v-else :key="p?.label ?? 'active'">
              <span v-if="p && p.until" class="sv-hard"><StatusPill :status="p.status" :label="p.label" />{{ ' ' }}<span class="small muted" :title="k.refusedUntil ? `New runs are refused until ${dayMonYear(k.refusedUntil)}, 00:00 UTC, when the next budget month starts.` : undefined" data-until>{{ p.until.replace(/\d+ \S+ \d{4}$/, '') }}<span class="sv-nowrap">{{ p.until.match(/\d+ \S+ \d{4}$/)?.[0] ?? '' }}</span></span></span>
              <StatusPill v-else-if="p" :status="p.status" :label="p.label" />
              <StatusPill v-else status="active" />
            </template>
            <!-- owner ruling STACK (D33 extended): the month spend is the cell's last line, no Spend column -->
            <template v-for="a in [spendAmount(k)]" :key="a ?? ''"><template v-if="a !== null">{{ ' ' }}<span class="small muted sv-spend-under" data-spend>Spend this month: <span class="mono">{{ a }}</span></span></template></template>
          </TableCell>
          <TableCell><RelTime :iso="k.lastUsedAt" empty="never" /></TableCell>
          <TableCell class="c-health sv-c-health" data-health>
            <span class="trunc" :title="healthText(k)">
              <span v-if="k.scope === 'evals' && !k.revokedAt" class="muted small">posts eval runs only</span>
              <template v-else-if="isServe(k)">
                <span v-if="!k.revokedAt && k.lastUsedAt" class="muted small" data-serve-checked>last checked <RelTime :iso="k.lastUsedAt" /></span>
                <span v-else class="muted">—</span>
              </template>
              <template v-for="h in [healthCell(k)]" v-else :key="h.kind">
                <span v-if="h.kind === 'none'" class="muted">—</span>
                <StatusPill v-else-if="h.kind === 'warn'" status="warn" :label="h.text" />
                <span v-else class="muted small">{{ h.text }}</span>
              </template>
            </span>
          </TableCell>
          <TableCell class="small c-created"><span class="c-cr-name" :title="k.createdBy">{{ nameOnly(k.createdBy) }}</span>{{ ' ' }}<span class="c-cr-at">· <RelTime :iso="k.createdAt" /></span></TableCell>
          <TableCell v-if="isAdmin" class="c-act">
            <span v-if="isServe(k)" class="sv-acts">
              <Button v-if="k.revokedAt" variant="ghost" size="sm" disabled title="A revoked key's limits can't be changed" :aria-label="`Edit limits for ${k.label}`" data-action="edit-limits">Edit limits</Button>
              <Button v-else variant="ghost" size="sm" :aria-label="`Edit limits for ${k.label}`" data-action="edit-limits" @click="emit('editLimits', k)">Edit limits</Button>
              <Button v-if="!k.revokedAt" variant="ghost" size="sm" class="t-danger" :aria-label="`Revoke ${k.label}`" data-action="revoke-key" @click="emit('revoke', k)">Revoke</Button>
            </span>
            <Button v-else-if="!k.revokedAt" variant="ghost" size="sm" class="t-danger" :aria-label="`Revoke ${k.label}`" data-action="revoke-key" @click="emit('revoke', k)">Revoke</Button>
          </TableCell>
        </TableRow>
      </TableBody>
    </Table>
    <!-- the note explains the spend line, which only serve rows carry: shown when the table has one (owner ruling) -->
    <p v-if="keys.some(isServe)" class="muted small sv-hint" data-keys-hint>Spend this month (UTC) counts the runs each serve key started. A key at its hard limit gets new runs refused until the month ends.</p>
  </template>
</template>
