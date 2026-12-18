<script setup lang="ts">
/** The 232 px sidebar (brand, project switcher, the enabled nav groups, the user menu), docked from 1024 px and an
 *  off-canvas drawer below it under a 48 px top bar (Esc closes; no shortcut, no cookie: D8), and the page in `main`
 *  (variant-a.js:24-57, :171). Starts the browser-wide live client (P26) once the session is known. */
import { computed, onBeforeUnmount, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { RouterLink, RouterView, useRoute } from 'vue-router';
import { Menu, Share2, X } from '@lucide/vue';
import { Sidebar, useSidebar } from '@/components/ui/sidebar';
import { notifyUnauthorized } from '@/api/client';
import { fetchMe, fetchProjects, keys } from '@/api/queries';
import { lastProject } from '@/session';
import { visibleNav } from '@/nav';
import { startLive, type LiveClient } from '@/live/client';
import { liveState } from '@/live/state';
import ProjectSwitcher from '@/components/ProjectSwitcher.vue';
import UserMenu from '@/components/UserMenu.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';

const route = useRoute();
const qc = useQueryClient();
const { isMobile, openMobile, setOpenMobile } = useSidebar();
const me = useQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 30_000 });
const projects = useQuery({ queryKey: keys.projects, queryFn: fetchProjects });
const isAdmin = computed(() => me.data.value?.actor.role === 'admin');
const groups = visibleNav();
// the top bar names the current project as the switcher does: the remembered one, else the first (below 1024 px the
// switcher lives in the closed drawer and is not mounted, so the top bar cannot wait for it to remember one)
const currentName = computed(() => {
  const list = projects.data.value?.projects ?? [];
  return (list.find((p) => p.id === lastProject.value) ?? list[0])?.name ?? '';
});
const isCurrent = (matches: string[]): boolean => typeof route.name === 'string' && matches.includes(route.name);
const closeDrawer = (): void => { if (isMobile.value) setOpenMobile(false); };

// one live stream per browser (P26): refetch what the page shows on `hello`, and the lists of a project a batch names
let live: LiveClient | null = null;
watch(() => me.data.value, (m) => {
  if (!m || live) return;
  live = startLive({
    onEvent: (e) => {
      if (e.type === 'signed-out') { notifyUnauthorized(); return; }
      if (e.type === 'hello') { void qc.invalidateQueries(); return; }
      void qc.invalidateQueries({ queryKey: keys.projects });
      for (const pid of Object.keys(e.projects)) void qc.invalidateQueries({ queryKey: keys.keys(pid) });
    },
    onState: (s) => { liveState.value = s; },
  });
}, { immediate: true });
onBeforeUnmount(() => { live?.stop(); live = null; });
</script>

<template>
  <Sidebar id="a-side" aria-label="Main" data-shell-sidebar>
    <div class="a-brand">
      <Share2 class="ic" :size="18" aria-hidden="true" /><span>Steward Console</span>
      <button v-if="isMobile" type="button" class="btn btn-ghost btn-icon-sm a-only-narrow" aria-label="Close menu" @click="setOpenMobile(false)"><X class="ic" :size="16" aria-hidden="true" /></button>
    </div>
    <ProjectSwitcher :is-admin="isAdmin" @picked="closeDrawer" />
    <nav class="a-nav">
      <div v-for="g in groups" :key="g.group" class="a-nav-group" :data-nav-group="g.group">
        <div class="a-nav-h">{{ g.group }}</div>
        <RouterLink v-for="item in g.items" :key="item.id" :to="item.path(lastProject)" class="a-nav-item" :aria-current="isCurrent(item.matches) ? 'page' : undefined" :data-nav="item.id" @click="closeDrawer">
          <component :is="item.icon" class="ic" :size="16" aria-hidden="true" /><span>{{ item.label }}</span>
        </RouterLink>
      </div>
    </nav>
    <UserMenu v-if="me.data.value" :me="me.data.value" />
  </Sidebar>
  <div class="a-main">
    <header class="a-top" data-topbar>
      <button type="button" class="btn btn-ghost btn-icon-sm" aria-label="Open menu" aria-controls="a-side" :aria-expanded="openMobile" @click="setOpenMobile(true)"><Menu class="ic" :size="18" aria-hidden="true" /></button>
      <span class="a-top-brand"><Share2 class="ic" :size="16" aria-hidden="true" /></span>
      <span class="a-top-proj trunc">{{ currentName }}</span>
    </header>
    <main id="main" class="a-content" tabindex="-1">
      <ProblemBlock v-if="me.isError.value" :error="me.error.value" :retry="() => me.refetch()" />
      <RouterView v-else-if="me.data.value" v-slot="{ Component }">
        <component :is="Component" :me="me.data.value" />
      </RouterView>
    </main>
  </div>
</template>
