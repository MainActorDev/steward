/** How much to shorten an open popover so its bottom edge does not cross a row of links under it (the project
 *  switcher over the nav): an edge inside a row would leave a sliver of a live link exposed below it (axe
 *  target-size, WCAG 2.5.8). Returns the whole pixels (rounded down) to take off so the popover ends on that row's top (rows touch,
 *  so ending any higher would cut into the row above); 0 when the edge sits between rows, on a boundary or below
 *  them all. */
export function listCut(popBottom: number, rows: readonly { top: number; bottom: number }[]): number {
  const hit = rows.find((r) => r.top < popBottom && r.bottom > popBottom);
  return hit ? Math.floor(popBottom - hit.top) : 0;
}
