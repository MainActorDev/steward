<script setup lang="ts">
/** Projects & keys (sketch variant-a.js:134, admin.js:9-16; contract §12): Project, Id, Active keys, Last event,
 *  Retention, Created; a row opens the project. Admins create projects; members read. */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRouter } from 'vue-router';
import { Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { fetchProjects, keys } from '@/api/queries';
import type { Me, ProjectRow } from '@/api/types';
import EmptyState from '@/components/EmptyState.vue';
import MemberNote from '@/components/MemberNote.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import RelTime from '@/components/RelTime.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';
import CreateProjectDialog from '@/components/CreateProjectDialog.vue';

const props = defineProps<{ me: Me }>();
const router = useRouter();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const q = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const creating = ref(false);
const href = (p: ProjectRow): string => `/admin/projects/${encodeURIComponent(p.id)}`;
const retention = (p: ProjectRow): string => `spans ${p.retentionSpansDays} d · usage ${p.retentionUsageDays === null ? 'forever' : `${p.retentionUsageDays} d`}`;
</script>

<template>
  <PageHeader>
    Projects &amp; keys
    <template v-if="!isAdmin" #sub><MemberNote /></template>
    <template v-if="isAdmin" #actions><Button data-action="new-project" @click="creating = true"><Plus class="ic" :size="14" aria-hidden="true" />Create project</Button></template>
  </PageHeader>
  <SkeletonRows v-if="q.isPending.value" :rows="6" :cols="6" />
  <ProblemBlock v-else-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
  <EmptyState v-else-if="!q.data.value?.projects.length" title="No projects yet">
    <template v-if="isAdmin">A project groups one app’s runs, cost and keys. Its id is what the app passes as <span class="mono">projectId</span>.</template>
    <template v-else>An admin creates projects.</template>
    <template v-if="isAdmin" #actions><Button @click="creating = true"><Plus class="ic" :size="14" aria-hidden="true" />Create project</Button></template>
  </EmptyState>
  <Table v-else class="tbl-click" data-table="projects">
    <TableHeader><TableRow>
      <TableHead scope="col">Project</TableHead><TableHead scope="col">Id</TableHead><TableHead scope="col" class="num">Active keys</TableHead>
      <TableHead scope="col">Last event</TableHead><TableHead scope="col">Retention</TableHead><TableHead scope="col">Created</TableHead>
    </TableRow></TableHeader>
    <TableBody>
      <TableRow v-for="p in q.data.value.projects" :key="p.id" tabindex="0" :data-project="p.id" @click="router.push(href(p))" @keydown.enter.self="router.push(href(p))">
        <TableCell class="c-name"><RouterLink class="link trunc" :to="href(p)" :title="p.name" @click.stop>{{ p.name }}</RouterLink></TableCell>
        <TableCell><span class="mono">{{ p.id }}</span></TableCell>
        <TableCell class="num">{{ p.activeKeys }}</TableCell>
        <TableCell><RelTime :iso="p.lastEventAt" empty="never" /></TableCell>
        <TableCell class="small">{{ retention(p) }}</TableCell>
        <TableCell><RelTime :iso="p.createdAt" /></TableCell>
      </TableRow>
    </TableBody>
  </Table>
  <CreateProjectDialog v-if="isAdmin" v-model:open="creating" />
</template>
