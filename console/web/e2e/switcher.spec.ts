/** The project switcher with more projects than fit (5.3 E2): the list is capped and scrolls inside the popover, so the
 *  popover never grows over the Admin nav below it; the keyboard still reaches every project; axe has nothing serious.
 *  The projects answer is stubbed (34 projects), so the check never depends on how many projects other specs made. */
import { ADMIN_STATE, ON_URL } from './fixtures/env.ts';
import { axe, expect, test } from './fixtures/test.ts';

for (const [w, h] of [[375, 812], [1280, 800]] as const) {
  test(`switcher with 34 projects at ${w}: the list scrolls, the Admin nav stays clear, the keyboard reaches the last one`, async ({ browser }) => {
    const ctx = await browser.newContext({ baseURL: ON_URL, viewport: { width: w, height: h }, storageState: ADMIN_STATE });
    const p = await ctx.newPage();
    await p.route((u) => u.pathname === '/api/projects', async (r) => {
      const res = await r.fetch();
      const b = (await res.json()) as { projects: Record<string, unknown>[] };
      const many = Array.from({ length: 34 - b.projects.length }, (_, i) => ({ ...b.projects[0], id: `zz-many-${String(i).padStart(2, '0')}`, name: `Many ${i}` }));
      await r.fulfill({ response: res, json: { ...b, projects: [...b.projects, ...many] } });
    });
    await p.goto('/admin/projects');
    const open = p.getByRole('button', { name: 'Open menu' });
    await open.or(p.locator('[data-user-menu]')).filter({ visible: true }).first().waitFor();
    if (await open.isVisible()) { await open.click(); await p.getByRole('dialog', { name: 'Main menu' }).waitFor(); }
    await p.locator('[data-switcher]').filter({ visible: true }).click();
    await p.getByPlaceholder('Find a project').waitFor();
    const g = await p.evaluate(() => {
      const vis = (s: string): HTMLElement => [...document.querySelectorAll<HTMLElement>(s)].find((x) => x.offsetParent !== null)!;
      const list = vis('.a-switch-pop [role="listbox"]');
      return { scrolls: list.scrollHeight > list.clientHeight, popBottom: vis('.a-switch-pop').getBoundingClientRect().bottom, usersTop: vis('a[href$="/admin/users"]').getBoundingClientRect().top };
    });
    expect(g.scrolls).toBe(true);
    expect(g.popBottom).toBeLessThanOrEqual(g.usersTop);
    for (let i = 0; i < 40; i++) await p.keyboard.press('ArrowDown');
    const last = p.locator('.a-switch-opt[data-highlighted]');
    await expect(last).toHaveAttribute('data-project', (await p.locator('.a-switch-pop .a-switch-opt').last().getAttribute('data-project'))!);
    await expect(last).toHaveAttribute('data-project', /^zz-many-/);
    const inView = await last.evaluate((el) => { const l = el.closest('[role="listbox"]')!.getBoundingClientRect(); const r = el.getBoundingClientRect(); return r.top >= l.top - 1 && r.bottom <= l.bottom + 1; });
    expect(inView).toBe(true);
    await axe(p, `switcher 34 projects ${w}`);
    await ctx.close();
  });
}
