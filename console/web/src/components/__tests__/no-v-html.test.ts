/** K21 (phase-4 plan §13.2-6): no Vue template in the app renders HTML from a string. Content is shown as text nodes
 *  (`RedactionMarks.ts`), so a `v-html` anywhere would be the one way stored content could become markup. */
import { describe, expect, it } from 'vitest';

const SOURCES = import.meta.glob(['../../**/*.vue', '../../**/*.ts', '!../../**/*.test.ts'], { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

describe('no v-html (K21)', () => {
  it('no .vue file uses v-html, and no script sets innerHTML', () => {
    const all = Object.entries(SOURCES);
    expect(all.length).toBeGreaterThan(50);
    expect(all.some(([f]) => f.endsWith('ContentItem.vue'))).toBe(true);
    const hits = all.filter(([, src]) => /v-html|innerHTML\s*=|insertAdjacentHTML/.test(src)).map(([f]) => f);
    expect(hits).toEqual([]);
  });
});
