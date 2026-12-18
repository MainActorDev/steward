/** The current project (sketch variant-a.js:39-53, :15): the project the page is about when the route names one (the
 *  admin project page `/admin/projects/:id`, and the `/p/:projectId/…` pages of 3.3), and that one is remembered;
 *  otherwise the remembered project, else the first. The switcher and the narrow top bar read this one computed. */
import { computed, watch, type ComputedRef } from 'vue';
import { useQuery } from '@tanstack/vue-query';
import { useRoute, type RouteLocationNormalizedLoaded } from 'vue-router';
import { fetchProjects, keys } from './api/queries';
import type { ProjectRow } from './api/types';
import { lastProject, rememberProject } from './session';

/** the project id the route is about, if any */
export function routeProjectId(route: Pick<RouteLocationNormalizedLoaded, 'name' | 'params'>): string | null {
  const p = route.params['projectId'];
  if (typeof p === 'string' && p) return p;
  const id = route.params['id'];
  if (route.name === 'project' && typeof id === 'string' && id) return id;
  return null;
}

/** the rule, pure: the route's project when it exists, else the remembered one, else the first */
export function pickCurrent<T extends { id: string }>(list: readonly T[], fromRoute: string | null, remembered: string | null): T | null {
  return (fromRoute !== null ? list.find((p) => p.id === fromRoute) : undefined)
    ?? list.find((p) => p.id === remembered)
    ?? list[0]
    ?? null;
}

export function useCurrentProject(): { current: ComputedRef<ProjectRow | null>; isPending: ComputedRef<boolean>; isError: ComputedRef<boolean> } {
  const route = useRoute();
  const q = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
  const current = computed(() => pickCurrent(q.data.value?.projects ?? [], routeProjectId(route), lastProject.value));
  // the page's project (or the first, when none is remembered) becomes the remembered one
  watch(current, (c) => { if (c && c.id !== lastProject.value) rememberProject(c.id); }, { immediate: true });
  return { current, isPending: computed(() => q.isPending.value), isError: computed(() => q.isError.value) };
}
