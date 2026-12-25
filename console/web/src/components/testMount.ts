/** Test-only: mount a component the way the app runs it — a memory router at `path` and a TanStack QueryClient with no
 *  retries — and answer `fetch` from a route table (`'GET /api/…' → body | (url) => body | [status, body]`). */
import { vi } from 'vitest';
import { flushPromises, mount } from '@vue/test-utils';
import { QueryClient, VueQueryPlugin } from '@tanstack/vue-query';
import { createMemoryHistory, createRouter, type Router } from 'vue-router';
import { defineComponent, type Component } from 'vue';

export type Answer = unknown | [number, unknown] | ((url: URL, init: RequestInit | undefined) => unknown);
export interface Call { method: string; url: URL; body: unknown }

export function stubFetch(routes: Record<string, Answer>): Call[] {
  const calls: Call[] = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = new URL(input, 'http://console.test');
    const method = init?.method ?? 'GET';
    calls.push({ method, url, body: init?.body instanceof Blob ? init.body : init?.body ? JSON.parse(String(init.body)) : undefined }); // a Blob: a raw upload (9.4 price import)
    const key = Object.keys(routes).find((k) => {
      const [m, p] = k.split(' ');
      return m === method && (p === url.pathname || (p!.endsWith('*') && url.pathname.startsWith(p!.slice(0, -1))));
    });
    if (!key) return new Response(JSON.stringify({ status: 404, code: 'NOT_FOUND', title: 'not stubbed' }), { status: 404, headers: { 'content-type': 'application/problem+json' } });
    let a = routes[key];
    if (typeof a === 'function') a = (a as (u: URL, i: RequestInit | undefined) => unknown)(url, init);
    if (a instanceof Promise) a = await a;
    const [status, body] = Array.isArray(a) && a.length === 2 && typeof a[0] === 'number' ? a as [number, unknown] : [200, a];
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': status >= 400 ? 'application/problem+json' : 'application/json' } });
  }));
  return calls;
}

/** `pattern`: the route record's path when the component reads route params (a page: `/p/:projectId/budgets`) */
export async function mountApp(c: Component, o: { props?: Record<string, unknown>; path?: string; pattern?: string } = {}): Promise<{ w: ReturnType<typeof mount>; router: Router; qc: QueryClient }> {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: o.pattern ?? '/:p(.*)*', component: defineComponent({ render: () => null }) }] });
  await router.push(o.path ?? '/');
  await router.isReady();
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const w = mount(c, { props: o.props ?? {}, global: { plugins: [router, [VueQueryPlugin, { queryClient: qc }]] }, attachTo: document.body });
  await flushPromises();
  return { w, router, qc };
}
