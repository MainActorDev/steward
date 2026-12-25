/** Routes (phase-3 plan §10.3; history mode, the server's SPA fallback serves index.html for each, P13). URL state
 *  lives in the query (`?before=` on the audit log; filters, `cursor`, `run`, `span` and `range` on the monitoring
 *  screens). */
import type { QueryClient } from '@tanstack/vue-query';
import { createRouter, createWebHistory, type Router } from 'vue-router';
import { ApiProblem, loginUrl } from './api/client';
import { fetchMe, fetchProjects, keys } from './api/queries';
import { pickCurrent } from './currentProject';
import { landingPath } from './nav';
import { lastProject } from './session';

export function makeRouter(queryClient: QueryClient): Router {
  const router = createRouter({
    history: createWebHistory(),
    routes: [
      { path: '/setup', name: 'setup', component: () => import('./pages/SetupPage.vue'), meta: { public: true, title: 'Create the first admin' } },
      { path: '/login', name: 'login', component: () => import('./pages/LoginPage.vue'), meta: { public: true, title: 'Sign in' } },
      { path: '/invite', name: 'invite', component: () => import('./pages/TokenPasswordPage.vue'), props: { kind: 'invite' }, meta: { public: true, title: 'Set a password to join' } },
      { path: '/reset', name: 'reset', component: () => import('./pages/TokenPasswordPage.vue'), props: { kind: 'reset' }, meta: { public: true, title: 'Choose a new password' } },
      {
        path: '/',
        component: () => import('./layouts/AppShell.vue'),
        children: [
          // `/` lands on the last project's Runs, else the first project's, else Projects (plan §11.2 item 6)
          { path: '', name: 'home', component: { render: () => null }, beforeEnter: async () => {
            try {
              const list = await queryClient.fetchQuery({ queryKey: keys.projects, queryFn: fetchProjects, staleTime: 5_000 });
              return landingPath(pickCurrent(list.projects, null, lastProject.value)?.id ?? null);
            } catch { return landingPath(null); }
          } },
          { path: 'p/:projectId/runs', name: 'runs', component: () => import('./pages/RunsPage.vue'), meta: { title: 'Runs' } },
          { path: 'p/:projectId/runs/:runId', name: 'trace', component: () => import('./pages/TracePage.vue'), meta: { title: 'Run' } },
          { path: 'p/:projectId/sessions', name: 'sessions', component: () => import('./pages/SessionsPage.vue'), meta: { title: 'Sessions' } },
          { path: 'p/:projectId/sessions/:sessionId', name: 'session', component: () => import('./pages/SessionsPage.vue'), meta: { title: 'Session' } },
          { path: 'p/:projectId/errors', name: 'errors', component: () => import('./pages/ErrorsPage.vue'), meta: { title: 'Errors' } },
          { path: 'p/:projectId/usage', name: 'usage', component: () => import('./pages/UsagePage.vue'), meta: { title: 'Usage' } },
          // 6.3: the Approvals inbox; the `approval.requested` webhook's `inboxUrl` points here (6.2)
          { path: 'p/:projectId/approvals', name: 'approvals', component: () => import('./pages/ProjectApprovals.vue'), meta: { title: 'Approvals' } },
          { path: 'p/:projectId/budgets', name: 'budgets', component: () => import('./pages/ProjectBudget.vue'), meta: { title: 'Budgets' } },
          // 7.3 (owner pick A1, contract §19.1): the agents list and the agent page (`?tab=versions|aliases|history`,
          // `&alias=`); a version page (`?compare=<other>` = the diff <other> → :version)
          { path: 'p/:projectId/agents', name: 'agents', component: () => import('./pages/ProjectAgents.vue'), meta: { title: 'Agents' } },
          { path: 'p/:projectId/agents/:agentId', name: 'agent', component: () => import('./pages/AgentPage.vue'), meta: { title: 'Agent' } },
          { path: 'p/:projectId/agents/:agentId/versions/:version', name: 'agent-version', component: () => import('./pages/AgentVersionPage.vue'), meta: { title: 'Agent version' } },
          // 8.3 (owner pick E1, contract §20.1): the suites list, a suite (`?range=`, `?ver=`, `?tbl=1`), a run (`?failing=1`)
          // and a case's history (`?id=<caseId>`: a case id is never a path part, plan p9)
          { path: 'p/:projectId/evals', name: 'evals', component: () => import('./pages/ProjectEvals.vue'), meta: { title: 'Evals' } },
          { path: 'p/:projectId/evals/:suite', name: 'eval-suite', component: () => import('./pages/EvalSuitePage.vue'), meta: { title: 'Eval suite' } },
          { path: 'p/:projectId/evals/:suite/runs/:runId', name: 'eval-run', component: () => import('./pages/EvalRunPage.vue'), meta: { title: 'Eval run' } },
          { path: 'p/:projectId/evals/:suite/cases', name: 'eval-case', component: () => import('./pages/EvalCasePage.vue'), meta: { title: 'Eval case' } },
          { path: 'admin/system', name: 'system', component: () => import('./pages/SystemPage.vue'), meta: { title: 'System' } },
          // 9.4 S5 (contract §21.6, variant A): install-wide model prices
          { path: 'admin/prices', name: 'prices', component: () => import('./pages/PricesPage.vue'), meta: { title: 'Model prices' } },
          { path: 'admin/projects', name: 'projects', component: () => import('./pages/ProjectsPage.vue'), meta: { title: 'Projects & keys' } },
          { path: 'admin/projects/:id', name: 'project', component: () => import('./pages/ProjectPage.vue'), props: true, meta: { title: 'Project' } },
          { path: 'admin/users', name: 'users', component: () => import('./pages/UsersPage.vue'), meta: { title: 'Users' } },
          { path: 'admin/audit', name: 'audit', component: () => import('./pages/AuditPage.vue'), meta: { title: 'Audit log' } },
          { path: ':rest(.*)*', name: 'not-found', component: () => import('./pages/NotFoundPage.vue'), meta: { title: 'Not found' } },
        ],
      },
    ],
  });

  // every non-public page needs a session (or logins off): the first `me` decides; a 401 here is a first visit,
  // not an expired session, so no "You were signed out" callout
  router.beforeEach(async (to) => {
    if (to.meta['public']) return true;
    try {
      await queryClient.fetchQuery({ queryKey: keys.me, queryFn: fetchMe, staleTime: 30_000 });
    } catch (err) {
      if (err instanceof ApiProblem && err.status === 401) return loginUrl(to.fullPath, false);
    }
    return true;
  });
  router.afterEach((to) => {
    const t = to.meta['title'];
    document.title = typeof t === 'string' ? `${t} · Steward Console` : 'Steward Console';
  });
  return router;
}
