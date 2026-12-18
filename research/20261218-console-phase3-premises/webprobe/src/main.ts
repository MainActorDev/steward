import { createApp, defineComponent, h } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import { QueryClient, VueQueryPlugin, useQuery } from '@tanstack/vue-query';
import './style.css';
import App from './App.vue';

const Probe = defineComponent({
  setup() {
    const q = useQuery({ queryKey: ['me'], queryFn: async () => ({ ok: true }) });
    return () => h('span', { 'data-testid': 'query' }, q.data.value?.ok ? 'query ok' : 'loading');
  },
});
const router = createRouter({ history: createWebHistory(), routes: [{ path: '/p/:projectId/runs', component: Probe }, { path: '/:rest(.*)*', component: Probe }] });
createApp(App).use(router).use(VueQueryPlugin, { queryClient: new QueryClient() }).mount('#app');
