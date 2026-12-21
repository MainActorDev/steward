<script setup lang="ts">
/** The "Run content" box of the run peek and the session drawer (sketch content.js:258-274), filled from the delete
 *  preview route (counts, values redacted, the delete that already ran) and the project's content settings: deleted
 *  ("Deleted by … on …"), off ("Content capture is off for this project", an admin's settings link), or what is
 *  stored with an admin's "Delete content" (the run's subtree, or every run of the session). */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { RouterLink } from 'vue-router';
import { fetchProjects, fetchRunContentPreview, fetchSessionContentPreview, keys } from '@/api/queries';
import { abs, bytes, num } from '@/format';
import DeleteContentDialog from './DeleteContentDialog.vue';

const props = defineProps<{ scope: 'run' | 'session'; projectId: string; id: string; isAdmin: boolean; startedAt?: string | null }>();
const projects = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const preview = useQuery({
  queryKey: computed(() => keys.contentPreview(props.projectId, props.scope, props.id)),
  queryFn: () => (props.scope === 'run' ? fetchRunContentPreview(props.projectId, props.id) : fetchSessionContentPreview(props.projectId, props.id)),
});
const project = computed(() => projects.data.value?.projects.find((p) => p.id === props.projectId) ?? null);
const pv = computed(() => preview.data.value ?? null);
const deleting = ref(false);
const hid = computed(() => (props.scope === 'run' ? 'pk-c' : 'ss-c'));
const keptUntil = computed(() => (props.startedAt && project.value ? abs(new Date(Date.parse(props.startedAt) + project.value.retentionContentDays * 86_400_000).toISOString()).slice(0, 10) : null));
</script>

<template>
  <section v-if="pv && project" class="c-box" :aria-labelledby="hid" data-content-box :data-scope="scope">
    <h3 :id="hid" class="h-sec a-mt">Run content</h3>
    <p v-if="pv.deleted" class="muted small" data-content-box-deleted>Deleted by {{ pv.deleted.by }} on {{ abs(pv.deleted.at) }}.</p>
    <p v-else-if="!project.contentEnabled" class="muted small" data-content-box-off>Content capture is off for this project.{{ isAdmin && scope === 'run' ? ' ' : '' }}<RouterLink v-if="isAdmin && scope === 'run'" class="link" :to="`/admin/projects/${encodeURIComponent(projectId)}?section=content`">Run content settings</RouterLink></p>
    <template v-else-if="scope === 'run'">
      <dl class="kvs">
        <div class="kv"><dt>Stored</dt><dd>{{ num(pv.items) }} items · {{ bytes(pv.bytes) }}{{ pv.runs > 1 ? ' ' : '' }}<span v-if="pv.runs > 1" class="muted small">incl. {{ pv.runs - 1 }} sub-runs</span></dd></div>
        <div class="kv"><dt>Redacted</dt><dd>{{ num(pv.redactions) }} values</dd></div>
        <div v-if="keptUntil" class="kv"><dt>Kept until</dt><dd>{{ keptUntil }} <span class="muted small">({{ num(project.retentionContentDays) }} days)</span></dd></div>
      </dl>
      <div v-if="isAdmin" class="row-gap c-box-act"><button type="button" class="btn btn-secondary btn-sm t-danger" data-action="content-delete" @click="deleting = true">Delete content</button></div>
    </template>
    <template v-else>
      <p class="small">{{ num(pv.items) }} items from {{ num(pv.runs) }} runs · {{ bytes(pv.bytes) }}</p>
      <div v-if="isAdmin" class="row-gap c-box-act"><button type="button" class="btn btn-secondary btn-sm t-danger" data-action="content-delete" @click="deleting = true">Delete content</button></div>
    </template>
    <DeleteContentDialog v-if="isAdmin" v-model:open="deleting" :scope="scope" :project-id="projectId" :id="id" />
  </section>
</template>
