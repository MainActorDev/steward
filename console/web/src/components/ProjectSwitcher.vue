<script setup lang="ts">
/** The project switcher (sketch variant-a.js:39-53): a button with the project's name and mono id; a popover with
 *  "Find a project", the list (name + mono id, a check on the current one) and, for admins, "Create or manage
 *  projects". Picking a project keeps the page (plan §10.7 row 4) and is remembered per browser. */
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, useRouter, type RouteLocationRaw } from 'vue-router';
import { Check, ChevronDown, Plus } from '@lucide/vue';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Skeleton } from '@/components/ui/skeleton';
import { fetchProjects, keys } from '@/api/queries';
import { useCurrentProject } from '@/currentProject';
import { switchTarget } from '@/agents';
import { listCut } from '@/lib/overlap';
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
// the open list must not end across a nav row under it (the 375 px menu: a sliver of a live link left below the edge,
// axe target-size): while open, whenever the popover's size changes (the projects arrive, a search filters them),
// measure where it would end at its own height and shorten the list so it ends above that row
const visible = (e: Element): boolean => (e as HTMLElement).offsetParent !== null;
let ro: ResizeObserver | null = null;
watch(open, (o) => { if (!o) { ro?.disconnect(); ro = null; } });
// the content's own "opened" moment (mounted and placed): set the watch on the list there
async function fitWatch(): Promise<void> {
  ro?.disconnect(); ro = null;
  if (typeof ResizeObserver === 'undefined') return;
  await nextTick();
  const pop = [...document.querySelectorAll('.a-switch-pop')].find(visible);
  const list = pop?.querySelector<HTMLElement>('[role="listbox"]');
  if (!pop || !list) return;
  let applied = 0; // px taken off the list's own height
  const fit = (): void => {
    const p = pop.getBoundingClientRect();
    const rows = [...document.querySelectorAll('[data-nav]')].filter((e) => visible(e) && !pop.contains(e)).map((e) => e.getBoundingClientRect())
      .filter((r) => r.left < p.right && r.right > p.left && r.top > p.top);
    const cut = listCut(p.bottom + applied, rows);
    if (cut === applied) return;
    const natural = list.getBoundingClientRect().height + applied;
    applied = cut;
    list.style.maxHeight = cut ? `${Math.max(64, natural - cut)}px` : '';
  };
  ro = new ResizeObserver(fit);
  ro.observe(list);
  fit();
}
onBeforeUnmount(() => ro?.disconnect());
function manage(): void {
  open.value = false;
  emit('picked');
  void router.push('/admin/projects');
}
</script>

<template>
  <div class="a-switch">
    <Popover v-model:open="open">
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
      <PopoverContent class="a-switch-pop" align="start" :side-offset="4" aria-label="Switch project" @open-auto-focus="fitWatch">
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
