/** The project switcher's popover is modal (7.3 E2): while it is open the rest of the page is hidden from assistive
 *  technology and takes no pointer, so nav links it half covers are not live targets beside it (axe target-size at
 *  375 px, where the open list's edge crossed the Agents nav item). */
import { afterEach, describe, expect, it } from 'vitest';
import { defineComponent, h } from 'vue';
import { flushPromises } from '@vue/test-utils';
import ProjectSwitcher from './ProjectSwitcher.vue';
import { mountApp, stubFetch } from './testMount';

const Page = defineComponent({ render: () => h('div', [h(ProjectSwitcher, { isAdmin: true }), h('nav', { 'data-outside': '' }, [h('a', { href: '/p/support-bot/agents' }, 'Agents')])]) });

describe('project switcher popover', () => {
  afterEach(() => { document.body.innerHTML = ''; });
  it('hides the page behind it while open, and gives it back when it closes', async () => {
    stubFetch({ 'GET /api/projects': { projects: [{ id: 'support-bot', name: 'Support assistant' }, { id: 'shop', name: 'Shop' }] } });
    const { w } = await mountApp(Page, { path: '/p/support-bot/runs', pattern: '/p/:projectId/runs' });
    const outside = (): Element => document.querySelector('[data-outside]')!.closest('[data-v-app], body > div') ?? document.querySelector('[data-outside]')!;
    expect(outside().getAttribute('aria-hidden')).toBeNull();
    await w.find('[data-switcher]').trigger('click');
    await flushPromises();
    expect(document.querySelector('[data-project="shop"]')).not.toBeNull();
    expect(outside().getAttribute('aria-hidden')).toBe('true');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    await flushPromises();
    expect(outside().getAttribute('aria-hidden')).toBeNull();
  });
});
