/** G4 (plan §10.8): every screen × drawn state × role at 1600 / 1280 / 760 / 375 × light / dark (states other than
 *  `normal` at 1280 and 375): axe 4.14.1 (wcag2a … wcag22aa) 0 serious/critical, 0 horizontal overflow, computed text
 *  contrast ≥ 4.5:1 (≥ 3:1 large) with the five worst pairs written to test-results/contrast/, every form control's
 *  boundary ≥ 3:1 (WCAG 1.4.11, `border-control`), status = icon + word.
 *  Then the keyboard walks (focus outline on every stop, dialog trap, menu, combobox, table) and reduced motion. */
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { ON_URL } from './fixtures/env.ts';
import { SCREENS, THEMES, WIDTHS, baseFor, pathOf, storageFor } from './fixtures/screens.ts';
import { AS_ADMIN, axe, contrastPairs, controlBorders, expect, noOverflow, test } from './fixtures/test.ts';

/** the least number of enabled form controls each screen with fields shows (so the 3:1 check cannot pass empty) */
const FIELDS: Record<string, number> = {
  setup: 5, login: 2, invite: 2, reset: 2, project: 3, 'project-delete': 1, 'users-add': 3, 'projects-create-409': 2,
  runs: 2, 'runs-member': 2, 'runs-off': 2, 'runs-filtered': 2, 'runs-filtered-empty': 2, 'switcher-open': 1,
};

async function ready(page: Page): Promise<void> {
  await page.locator('h1, [data-dialog], [role="menu"]').first().waitFor({ state: 'visible' });
  await page.waitForTimeout(250); // dialog and popover enter animations (150 ms)
}

for (const s of SCREENS) {
  const widths = s.full ? WIDTHS : ([1280, 375] as const);
  for (const width of widths) {
    for (const theme of THEMES) {
      const label = `${s.id} ${width} ${theme}`;
      test(`G4 ${label}`, async ({ browser }) => {
        const storage = storageFor(s.role);
        const ctx = await browser.newContext({ baseURL: baseFor(s.role), viewport: { width, height: 800 }, colorScheme: theme, ...(storage ? { storageState: storage } : {}) });
        const page = await ctx.newPage();
        const errors: string[] = [];
        page.on('pageerror', (e) => errors.push(e.message));
        page.on('console', (m) => { if (m.type() === 'error' && !/^Failed to load resource: the server responded with a status of \d{3}/.test(m.text())) errors.push(`console.error: ${m.text()}`); });
        await page.addInitScript(() => { window.__csp = []; document.addEventListener('securitypolicyviolation', (e) => window.__csp.push(e.violatedDirective)); });
        await s.before?.(page);
        await page.goto(pathOf(s));
        await expect(page.locator('html')).toHaveClass(theme === 'dark' ? /dark/ : /^(?!.*dark)/);
        await s.after?.(page);
        await ready(page);
        await axe(page, label);
        await noOverflow(page, label);
        const pairs = await contrastPairs(page);
        const failing = pairs.filter((p) => p.ratio < (p.large ? 3 : 4.5));
        mkdirSync('test-results/contrast', { recursive: true });
        writeFileSync(`test-results/contrast/${label.replace(/ /g, '_')}.json`, JSON.stringify({ label, worst: pairs.slice(0, 5), count: pairs.length, fieldBorders: (await controlBorders(page)).sort((a, b) => a.ratio - b.ratio).slice(0, 3) }, null, 1));
        expect(failing, `contrast ${label}`).toEqual([]);
        // WCAG 1.4.11: every enabled form control's boundary ≥ 3:1 against the surface around it and its own fill
        // (border-control; owner decision 2026-12-18, DESIGN.md "Colors"), and the screens with fields really have them
        const borders = await controlBorders(page);
        expect(borders.filter((b) => b.ratio < 3), `control boundaries below 3:1 ${label}`).toEqual([]);
        expect(borders.length, `form controls measured on ${label}`).toBeGreaterThanOrEqual(FIELDS[s.id] ?? 0);
        // status is never colour alone: every pill has its icon and its word
        for (const pill of await page.locator('[data-status]').all()) {
          await expect(pill.locator('svg')).toHaveCount(1);
          // the word is on screen, not only for screen readers: a visible text box of real width
          const word = await pill.evaluate((el) => {
            const spans = [...el.querySelectorAll('span')].filter((s) => (s.textContent ?? '').trim().length > 1);
            return spans.map((s) => { const r = s.getBoundingClientRect(); const cs = getComputedStyle(s); return { w: r.width, h: r.height, clip: cs.clip, pos: cs.position }; });
          });
          expect(word.some((w) => w.w >= 8 && w.h >= 8 && w.pos !== 'absolute'), `${label}: pill word visible`).toBe(true);
        }
        expect(await page.evaluate(() => window.__csp)).toEqual([]);
        expect(errors).toEqual([]);
        await ctx.close();
      });
    }
  }
}

test.describe('keyboard walks', () => {
  test.use(AS_ADMIN);

  test('every Tab stop shows a ≥ 2 px focus outline in border-focus', async ({ page }) => {
    await page.goto('/admin/projects/support-bot');
    await page.locator('[data-table="keys"]').waitFor();
    const focus = await page.evaluate(() => { const d = document.createElement('div'); d.style.color = 'var(--border-focus)'; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; });
    const seen: string[] = [];
    for (let i = 0; i < 40; i++) {
      await page.keyboard.press('Tab');
      const f = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        if (!el || el === document.body) return null;
        const cs = getComputedStyle(el);
        return { tag: `${el.tagName.toLowerCase()}${el.id ? '#' + el.id : ''} ${(el.textContent ?? '').trim().slice(0, 20)}`, w: parseFloat(cs.outlineWidth), style: cs.outlineStyle, color: cs.outlineColor };
      });
      if (!f) continue;
      seen.push(f.tag);
      expect(f.style, f.tag).not.toBe('none');
      expect(f.w, f.tag).toBeGreaterThanOrEqual(2);
      expect(f.color, f.tag).toBe(focus);
    }
    expect(seen.length).toBeGreaterThan(15);
  });

  for (const theme of THEMES) {
    test(`form controls (${theme}): resting boundary in border-control, focus adds the 2 px border-focus outline`, async ({ browser }) => {
      const ctx = await browser.newContext({ ...AS_ADMIN, baseURL: ON_URL, colorScheme: theme });
      const page = await ctx.newPage();
      const role = async (name: string): Promise<string> => page.evaluate((n) => { const d = document.createElement('div'); d.style.color = `var(--${n})`; document.body.append(d); const c = getComputedStyle(d).color; d.remove(); return c; }, name);
      // a text field (project settings), a native select and the search field (Runs filters)
      for (const [path, sel, boxSel] of [['/admin/projects/support-bot', '#p-name', '#p-name'], ['/p/support-bot/runs', '[data-filter-agent]', '[data-filter-agent]'], ['/p/support-bot/runs', '[data-filter-q]', 'label.search']] as const) {
        await page.goto(path);
        const el = page.locator(sel);
        await el.waitFor();
        const control = await role('border-control'); const focus = await role('border-focus'); const dflt = await role('border-default');
        expect(control).not.toBe(dflt);
        const look = (): Promise<{ border: string; outline: string; ow: number }> => page.locator(boxSel).evaluate((b) => { const cs = getComputedStyle(b); return { border: cs.borderTopColor, outline: cs.outlineStyle, ow: parseFloat(cs.outlineWidth) }; });
        const rest = await look();
        expect(rest.border, `${sel} at rest`).toBe(control);
        expect(rest.outline === 'none' || rest.ow === 0, `${sel} has no outline at rest`).toBe(true);
        await el.focus();
        const focused = await page.locator(boxSel).evaluate((b) => { const cs = getComputedStyle(b); return { outline: cs.outlineStyle, ow: parseFloat(cs.outlineWidth), oc: cs.outlineColor }; });
        expect(focused.outline, `${sel} focused`).not.toBe('none');
        expect(focused.ow, `${sel} focused`).toBeGreaterThanOrEqual(2);
        expect(focused.oc, `${sel} focused`).toBe(focus);
      }
      await ctx.close();
    });
  }

  test('dialog: focus moves in, is trapped, Esc closes, focus returns to the opener', async ({ page }) => {
    await page.goto('/admin/projects');
    const opener = page.locator('[data-action="new-project"]');
    await opener.focus();
    await page.keyboard.press('Enter');
    const dlg = page.getByRole('dialog', { name: 'Create project' });
    await expect(dlg.getByLabel('Name')).toBeFocused();
    // past the last stop and back past the first: focus never leaves the dialog (6 stops; 10 each way)
    for (const key of [...Array(10).fill('Tab'), ...Array(20).fill('Shift+Tab')]) {
      await page.keyboard.press(key);
      expect(await dlg.evaluate((d) => d.contains(document.activeElement)), `after ${key}`).toBe(true);
    }
    await page.keyboard.press('Escape');
    await expect(dlg).toBeHidden();
    await expect(opener).toBeFocused();
  });

  test('menu button: Enter opens, arrows move, Esc closes and returns focus', async ({ page }) => {
    await page.goto('/admin/users');
    const trigger = page.getByRole('button', { name: 'Actions for Chen Wei' });
    await trigger.focus();
    await page.keyboard.press('Enter');
    const menu = page.getByRole('menu');
    await expect(menu).toBeVisible();
    await expect(page.getByRole('menuitem', { name: 'Change role' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(page.getByRole('menuitem', { name: 'Reset password' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(menu).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('combobox (switcher): type, arrows, Enter picks; Esc returns focus', async ({ page }) => {
    await page.goto('/admin/projects');
    const btn = page.locator('[data-switcher]');
    await btn.focus();
    await page.keyboard.press('Enter');
    await expect(page.getByPlaceholder('Find a project')).toBeFocused();
    await page.keyboard.type('docs');
    await page.keyboard.press('Enter');
    await expect(btn).toContainText('Docs search');
    await btn.focus();
    await page.keyboard.press('Enter');
    await page.keyboard.press('Escape');
    await expect(btn).toBeFocused();
    await page.evaluate(() => localStorage.removeItem('steward-last-project'));
  });

  test('table: rows reachable by Tab, Enter opens', async ({ page }) => {
    await page.goto('/admin/projects');
    await page.locator('[data-table="projects"]').waitFor();
    for (let i = 0; i < 30; i++) {
      await page.keyboard.press('Tab');
      if (await page.evaluate(() => document.activeElement?.getAttribute('data-project') === 'code-review')) break;
    }
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/\/admin\/projects\/code-review$/);
  });

  test('drawer: keyboard open, focus inside, Esc closes and returns focus', async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto('/admin/projects');
    const opener = page.getByRole('button', { name: 'Open menu' });
    await opener.focus();
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog', { name: 'Main menu' });
    await expect(drawer).toBeVisible();
    expect(await drawer.evaluate((d) => d.contains(document.activeElement))).toBe(true);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  });
});

test.describe('reduced motion', () => {
  test.use({ ...AS_ADMIN, reducedMotion: 'reduce' });
  test('dialogs, drawers and popovers: 0 ms transitions, no animation', async ({ page }) => {
    await page.goto('/admin/projects');
    await page.locator('[data-action="new-project"]').click();
    const d = page.getByRole('dialog');
    await expect(d).toBeVisible();
    const m = await page.evaluate(() => [...document.querySelectorAll('*')].map((e) => getComputedStyle(e)).filter((cs) => cs.animationName !== 'none' || cs.transitionDuration.split(',').some((t) => parseFloat(t) > 0)).length);
    expect(m).toBe(0);
  });
});
