/** Where an open popover's bottom edge crosses a row of links under it (7.3 E2): the switcher's list must not end
 *  across a nav row, which would leave a few pixels of a live link exposed (axe target-size, WCAG 2.5.8). */
import { describe, expect, it } from 'vitest';
import { listCut } from './overlap';

describe('listCut', () => {
  const rows = [{ top: 306, bottom: 338 }, { top: 338, bottom: 370 }, { top: 370, bottom: 402 }, { top: 442, bottom: 474 }];
  it('an edge across a row: shrink by the covered part, so the popover ends exactly on that row\'s top', () => {
    // the 375 px main menu with 34 projects: popover 106–397, Agents 370–402 → end at 370. Rows touch, so any gap
    // would cut into the row above instead (a first try with 4 px left 4 px of Budgets exposed)
    expect(listCut(397, rows)).toBe(27);
    // a fraction rounds down: the popover keeps < 1 px of the row (still 31 px of target) rather than exposing a sliver above
    expect(listCut(396.6, rows)).toBe(26);
  });
  it('an edge between rows, on a row boundary, or below every row: nothing to cut', () => {
    expect(listCut(420, rows)).toBe(0);
    expect(listCut(370, rows)).toBe(0);
    expect(listCut(600, rows)).toBe(0);
    expect(listCut(397, [])).toBe(0);
  });
});
