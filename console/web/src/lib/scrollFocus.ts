/** `v-scroll-focus`: a scroll container (a wide table's wrapper, a code block) gets `tabindex="0"` while its content
 *  overflows, so a keyboard user can scroll it (WCAG 2.1.1; axe `scrollable-region-focusable`), and loses it when it
 *  fits, so a table that fits adds no Tab stop. Sizes are watched with a ResizeObserver. */
import type { Directive } from 'vue';

const observers = new WeakMap<HTMLElement, ResizeObserver>();

export function updateScrollFocus(el: HTMLElement): void {
  const scrolls = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  if (scrolls) el.setAttribute('tabindex', '0');
  else el.removeAttribute('tabindex');
}

export const vScrollFocus: Directive<HTMLElement> = {
  mounted(el) {
    updateScrollFocus(el);
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(() => updateScrollFocus(el));
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    observers.set(el, ro);
  },
  updated(el) { updateScrollFocus(el); },
  beforeUnmount(el) { observers.get(el)?.disconnect(); observers.delete(el); },
};
