<script setup lang="ts">
/** The 232 px sidebar (brand, project switcher, the enabled nav groups, the user menu), docked from 1024 px and an
 *  off-canvas drawer below it under a 48 px top bar (Esc closes; no shortcut, no cookie: D8), and the page in `main`
 *  (variant-a.js:24-57, :171). Starts the browser-wide live client (P26) once the session is known. */
import { computed, onBeforeUnmount, watch } from 'vue';
import { useQuery, useQueryClient } from '@tanstack/vue-query';
import { RouterLink, RouterView, useRoute } from 'vue-router';
import { Menu, Share2, X } from '@lucide/vue';
import { Sidebar, useSidebar } from '@/components/ui/sidebar';
import { fetchAgents, fetchApprovals, fetchBudget, fetchEvalSuites, fetchMe, keys } from '@/api/queries';
import { agentsAvailable } from '@/agents';
import { EVAL_ROUTES, evalsAvailable } from '@/evals';
import { badgeCount } from '@/approvals';
import { budgetsAvailable } from '@/budget';
import { useCurrentProject } from '@/currentProject';
import { lastProject } from '@/session';
import { visibleNav, type NavFeature } from '@/nav';
import { startAppLive, stopAppLive } from '@/live/useLive';
import ProjectSwitcher from '@/components/ProjectSwitcher.vue';
import UserMenu from '@/components/UserMenu.vue';
import ProblemBlock from '@/components/ProblemBlock.vue';
import ProjectBudgetBanner from '@/components/ProjectBudgetBanner.vue';
import { vScrollFocus } from '@/lib/scrollFocus';

const route = useRoute();
const qc = useQueryClient();
const { isMobile, openMobile, setOpenMobile } = useSidebar();
const me = useQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 30_000 });
const isAdmin = computed(() => me.data.value?.actor.role === 'admin');
// the top bar names the current project by the switcher's own rule (the page's project, else the remembered one, else
// the first; currentProject.ts): below 1024 px the switcher lives in the closed drawer and is not mounted
const { current } = useCurrentProject();
// Budgets is shown once the current project's budget answers (plan 13b break: never while the server has no budget
// routes); the Budgets page reads the same query
const budgetPid = computed(() => current.value?.id ?? '');
const budget = useQuery({ queryKey: computed(() => keys.budget(budgetPid.value)), queryFn: () => fetchBudget(budgetPid.value), enabled: computed(() => budgetPid.value !== '') });
// Agents (7.3 D3) is shown once the project's agents answer carries `versioned` (a 0.4.x server answers the route
// without it); the agents list reads the same query
const agents = useQuery({ queryKey: computed(() => keys.agents(budgetPid.value)), queryFn: () => fetchAgents(budgetPid.value), enabled: computed(() => budgetPid.value !== '') });
// Evals (8.3, contract §20.1) is shown once the project's suites list answers (a 0.5.x server has no eval routes:
// `404 no route`); the suites list reads the same query
const evals = useQuery({ queryKey: computed(() => keys.evals(budgetPid.value)), queryFn: () => fetchEvalSuites(budgetPid.value), enabled: computed(() => budgetPid.value !== '') });
const features = computed<Set<NavFeature>>(() => new Set<NavFeature>([
  ...(budgetsAvailable(budget.isSuccess.value, budget.error.value) ? ['budgets' as const] : []),
  ...(agentsAvailable(agents.data.value, agents.error.value, ['agents', 'agent', 'agent-version'].includes(String(route.name))) ? ['agents' as const] : []),
  ...(evalsAvailable(evals.isSuccess.value, evals.error.value, EVAL_ROUTES.includes(String(route.name))) ? ['evals' as const] : []),
]));
const groups = computed(() => visibleNav(undefined, features.value));
// extra E1 (owner yes): the Approvals item's waiting count, from the inbox's own query (the page reads the same key;
// the live `approvals` event refetches it). Hidden at 0 and while there is no answer (loading, a failed first read); a
// failed refetch keeps the last count, as the page keeps the last list under its "database busy" callout.
const inbox = useQuery({ queryKey: computed(() => keys.approvals(budgetPid.value, 'pending')), queryFn: () => fetchApprovals(budgetPid.value, 'pending'), enabled: computed(() => budgetPid.value !== '') });
const waiting = computed(() => badgeCount(inbox.data.value));
// the project budget banner (§18.8) on every /p/:projectId page, from the same budget query
const routePid = computed(() => (typeof route.params['projectId'] === 'string' ? route.params['projectId'] : ''));
const currentName = computed(() => current.value?.name ?? '');
const isCurrent = (matches: string[]): boolean => typeof route.name === 'string' && matches.includes(route.name);
const closeDrawer = (): void => { if (isMobile.value) setOpenMobile(false); };

// one live stream per browser (P26): refetch what the page shows on `hello`, and the queries of the projects a batch
// names (src/live/useLive.ts)
watch(() => me.data.value, (m) => { if (m) startAppLive(qc); }, { immediate: true });
onBeforeUnmount(() => { stopAppLive(); });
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
        <RouterLink v-for="item in g.items" :key="item.id" :to="item.path(current?.id ?? lastProject)" class="a-nav-item" :aria-current="isCurrent(item.matches) ? 'page' : undefined" :data-nav="item.id" @click="closeDrawer">
          <component :is="item.icon" class="ic" :size="16" aria-hidden="true" /><span>{{ item.label }}</span>
          <span v-if="item.id === 'approvals' && waiting !== null" class="ap-badge" :title="`${waiting} waiting`" data-nav-badge>{{ waiting }}<span class="sr-only"> waiting</span></span>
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
    <main id="main" v-scroll-focus.target class="a-content" tabindex="-1">
      <ProblemBlock v-if="me.isError.value" :error="me.error.value" :retry="() => me.refetch()" />
      <template v-else-if="me.data.value">
        <ProjectBudgetBanner v-if="routePid && budgetPid === routePid" :pid="routePid" :data="budget.data.value ?? null" :is-admin="isAdmin" :on-budgets="route.name === 'budgets'" />
        <RouterView v-slot="{ Component }">
          <component :is="Component" :me="me.data.value" />
        </RouterView>
      </template>
    </main>
  </div>
</template>
