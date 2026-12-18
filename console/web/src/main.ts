import { createApp } from 'vue';
import { VueQueryPlugin } from '@tanstack/vue-query';
import './styles/app.css';
import App from './App.vue';
import { loginUrl, setUnauthorizedHandler } from './api/client';
import { makeQueryClient } from './api/queries';
import { makeRouter } from './router';
import { applyTheme, initialTheme } from './theme';

// the theme is set on <html> before mount (no inline script in index.html: CSP, P12)
applyTheme(initialTheme());

const queryClient = makeQueryClient();
const router = makeRouter(queryClient);

// a 401 on any call that expected a session: back to sign-in, then to this page (plan §10.3)
let leaving = false;
setUnauthorizedHandler(() => {
  if (leaving) return;
  leaving = true;
  const here = router.currentRoute.value;
  queryClient.clear();
  void router.replace(here.meta['public'] ? here.fullPath : loginUrl(here.fullPath, true)).finally(() => { leaving = false; });
});

createApp(App).use(router).use(VueQueryPlugin, { queryClient }).mount('#app');
