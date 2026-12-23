<script setup lang="ts">
/** The project switcher (sketch variant-a.js:39-53): a button with the project's name and mono id; a popover with
 *  "Find a project", the list (name + mono id, a check on the current one) and, for admins, "Create or manage
 *  projects". Picking a project keeps the page (plan §10.7 row 4) and is remembered per browser. */
import { computed, ref } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { Check, ChevronDown, Plus } from '@lucide/vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchProjects, keys } from '@/api/queries';
import { useCurrentProject } from '@/currentProject';
import { switchTarget } from '@/agents';
import { rememberProject } from '@/session';
import ProblemBlock from './ProblemBlock.vue';

const props = defineProps<{ isAdmin: boolean }>();
const emit = defineEmits<{ picked: [] }>();
const route = useRoute();
const router = useRouter();
const open = ref(false);
const q = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const projects = computed(() => q.data.value?.projects ?? []);
// the page's project, else the remembered one, else the first (one rule with the narrow top bar; it also remembers it)
const { current } = useCurrentProject();

function pick(id: string): void {
  rememberProject(id);
  open.value = false;
  emit('picked');
  // a page about a project keeps its page for the new project; global admin pages stay as they are
  const pid = route.params['projectId'];
  if (typeof pid === 'string' && pid !== id) void router.push(switchTarget(route.name, route.params, id) as RouteLocationRaw);
  else if (route.name === 'project' && route.params['id'] !== id) void router.push({ name: 'project', params: { id } });
}
function manage(): void {
  open.value = false;
  emit('picked');
  void router.push('/admin/projects');
}
</script>

<template>
  <div class="a-switch">
    <!-- modal: the page behind is inert while the list is open (its edge must not leave half-covered nav targets live) -->
    <Popover v-model:open="open" modal>
      <PopoverTrigger as-child>
        <!-- the accessible name starts with the visible text's words (WCAG 2.5.3): "Project:" is screen-reader text -->
        <button type="button" class="a-switch-btn" data-switcher>
          <span class="sr">Project: </span>
          <span v-if="q.isPending.value" class="a-switch-txt" aria-busy="true"><Skeleton class="w-[70%]" /><Skeleton class="w-[45%]" /></span>
          <span v-else-if="current" class="a-switch-txt"><span class="trunc" :title="current.name">{{ current.name }}</span><span class="mono muted trunc">{{ current.id }}</span></span>
          <span v-else class="a-switch-txt"><span class="trunc muted">No project yet</span></span>
          <ChevronDown class="ic" :size="14" aria-hidden="true" />
        </button>
      </PopoverTrigger>
      <PopoverContent class="a-switch-pop" align="start" :side-offset="4" aria-label="Switch project">
        <ProblemBlock v-if="q.isError.value" :error="q.error.value" :retry="() => q.refetch()" />
        <Command v-else :model-value="current?.id ?? ''">
          <CommandInput placeholder="Find a project" aria-label="Find a project" />
          <CommandList aria-label="Projects">
            <CommandItem v-for="p in projects" :key="p.id" :value="p.id" class="a-switch-opt" :data-project="p.id" @select.prevent="pick(p.id)">
              <span class="trunc">{{ p.name }}</span><span class="mono muted small trunc">{{ p.id }}</span>
              <Check v-if="p.id === current?.id" class="ic" :size="14" aria-hidden="true" />
            </CommandItem>
          </CommandList>
          <CommandEmpty>No project matches.</CommandEmpty>
        </Command>
        <a v-if="props.isAdmin" class="pop-foot" href="/admin/projects" @click.prevent="manage"><Plus class="ic" :size="14" aria-hidden="true" />Create or manage projects</a>
      </PopoverContent>
    </Popover>
  </div>
</template>
