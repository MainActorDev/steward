<script setup lang="ts">
/** One project (sketch variant-a.js:135-142, admin.js:18-41; contract §12): Keys with ingest health, Connect an app,
 *  Settings, Run content (4.3, sketch content.js:326), the danger zone ("Delete all run content", owner Q1, then "Delete
 *  project"). Admins create and revoke keys, save settings and delete; members read. While the keys load or fail, only
 *  the Keys section shows (as drawn). `?section=content` scrolls to Run content (the links from the Content tab, the
 *  run peek and the System banner). */
import { computed, nextTick, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink, useRoute } from 'vue-router';
import { ChevronRight, Plus } from '@lucide/vue';
import { Button } from '@/components/ui/button';
import { fetchBudget, fetchKeys, fetchProject, fetchProjectContentPreview, keys } from '@/api/queries';
import { bytes, num } from '@/format';
import type { CreatedKey, KeyRow, Me } from '@/api/types';
import ConnectSnippet from '@/components/ConnectSnippet.vue';
import CreateKeyDialog from '@/components/CreateKeyDialog.vue';
import DeleteContentDialog from '@/components/DeleteContentDialog.vue';
import DeleteProjectDialog from '@/components/DeleteProjectDialog.vue';
import KeyOnceDialog from '@/components/KeyOnceDialog.vue';
import KeysTable from '@/components/KeysTable.vue';
import MemberNote from '@/components/MemberNote.vue';
import OtlpSection from '@/components/OtlpSection.vue';
import PageHeader from '@/components/PageHeader.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import ProjectContentSection from '@/components/ProjectContentSection.vue';
import ProjectSettings from '@/components/ProjectSettings.vue';
import RevokeKeyDialog from '@/components/RevokeKeyDialog.vue';
import SkeletonRows from '@/components/SkeletonRows.vue';

const props = defineProps<{ me: Me; id: string }>();
const isAdmin = computed(() => props.me.actor.role === 'admin');
const project = useQuery({ queryKey: computed(() => keys.project(props.id)), queryFn: () => fetchProject(props.id) });
const keysQ = useQuery({ queryKey: computed(() => keys.keys(props.id)), queryFn: () => fetchKeys(props.id) });
const p = computed(() => project.data.value?.project ?? null);
// 9.4 (S1): the OpenTelemetry block (absent before 0.7.0) and the budget for its hard-limit callout
const otlp = computed(() => project.data.value?.otlp ?? null);
const budget = useQuery({ queryKey: computed(() => keys.budget(props.id)), queryFn: () => fetchBudget(props.id), enabled: computed(() => !!otlp.value?.enabled) });
const creating = ref(false);
const created = ref<CreatedKey | null>(null);
const createdOpen = ref(false);
const revoking = ref<KeyRow | null>(null);
const revokeOpen = ref(false);
const deleting = ref(false);
const purging = ref(false);
const route = useRoute();
const stored = useQuery({ queryKey: computed(() => keys.contentPreview(props.id, 'project', props.id)), queryFn: () => fetchProjectContentPreview(props.id), enabled: isAdmin });
const ready = computed(() => keysQ.isSuccess.value && !!p.value);
watch([ready, () => route.query['section']], ([r, s]) => {
  if (r && s === 'content') void nextTick(() => document.getElementById('run-content')?.scrollIntoView({ block: 'start' }));
}, { immediate: true });
function onCreated(k: CreatedKey): void { created.value = k; createdOpen.value = true; }
function onRevoke(k: KeyRow): void { revoking.value = k; revokeOpen.value = true; }
</script>

<template>
  <PageHeader>
    <span class="trunc" :title="p?.name ?? id">{{ p?.name ?? id }}</span>
    <template #crumbs><RouterLink to="/admin/projects">Projects</RouterLink><ChevronRight class="ic" :size="12" aria-hidden="true" /><span class="mono">{{ id }}</span></template>
    <template #sub><MemberNote v-if="!isAdmin" /><span v-else class="mono muted">{{ id }}</span></template>
    <template v-if="isAdmin && !project.isError.value" #actions><Button data-action="new-key" @click="creating = true"><Plus class="ic" :size="14" aria-hidden="true" />Create key</Button></template>
  </PageHeader>
  <ProblemBlock v-if="project.isError.value" :error="project.error.value" :retry="() => project.refetch()" />
  <template v-else>
    <section class="a-sec" aria-labelledby="sec-keys">
      <h2 id="sec-keys" class="h-sec">Keys</h2>
      <SkeletonRows v-if="keysQ.isPending.value" :rows="3" :cols="7" />
      <ProblemBlock v-else-if="keysQ.isError.value" :error="keysQ.error.value" :retry="() => keysQ.refetch()" />
      <KeysTable v-else :keys="keysQ.data.value?.keys ?? []" :is-admin="isAdmin" @create="creating = true" @revoke="onRevoke" />
    </section>
    <template v-if="keysQ.isSuccess.value && p">
      <section class="a-sec" aria-labelledby="sec-connect">
        <h2 id="sec-connect" class="h-sec">Connect an app</h2>
        <div class="connect"><p class="muted">Point an app at this project. The key goes in the app's environment.</p><ConnectSnippet :project-id="p.id" /></div>
      </section>
      <OtlpSection v-if="otlp" :otlp="otlp" :content-enabled="p.contentEnabled" :is-admin="isAdmin" :budget="budget.data.value?.budget ?? null" @create-key="creating = true" />
      <section class="a-sec" aria-labelledby="sec-settings">
        <h2 id="sec-settings" class="h-sec">Settings</h2>
        <ProjectSettings :project="p" :is-admin="isAdmin" />
      </section>
      <ProjectContentSection :project="p" :is-admin="isAdmin" />
      <section v-if="isAdmin" class="a-sec">
        <div class="danger-zone dz-list">
          <div class="dz-row">
            <div><strong>Delete all run content</strong><p class="muted small" data-purge-counts><template v-if="stored.data.value">{{ num(stored.data.value.items) }} items from {{ num(stored.data.value.runs) }} runs, {{ bytes(stored.data.value.bytes) }}. </template>Spans, cost rows and keys stay; content sent again for these runs is refused.</p></div>
            <Button variant="destructive" data-action="purge-content" @click="purging = true">Delete all content</Button>
          </div>
          <div class="dz-row">
            <div><strong>Delete project</strong><p class="muted small">Deletes its runs, cost rows and keys. Apps using its keys get 401.</p></div>
            <Button variant="destructive" data-action="delete-project" @click="deleting = true">Delete project</Button>
          </div>
        </div>
      </section>
    </template>
  </template>
  <template v-if="isAdmin">
    <CreateKeyDialog v-model:open="creating" :project-id="id" @created="onCreated" />
    <KeyOnceDialog v-if="created" v-model:open="createdOpen" :secret="created.secret" :key-id="created.key.id" :scope="created.key.scope" :project-id="id" />
    <RevokeKeyDialog v-if="revoking" v-model:open="revokeOpen" :project-id="id" :keyrow="revoking" />
    <DeleteProjectDialog v-model:open="deleting" :project-id="id" />
    <DeleteContentDialog v-model:open="purging" scope="project" :project-id="id" :id="id" :content-on="p?.contentEnabled ?? false" />
  </template>
</template>
