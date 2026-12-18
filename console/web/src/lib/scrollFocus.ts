/** `v-scroll-focus`: a scroll container (a wide table's wrapper, a code block) gets `tabindex="0"` while its content
 *  overflows, so a keyboard user can scroll it (WCAG 2.1.1; axe `scrollable-region-focusable`), and loses it when it
 *  fits, so a table that fits adds no Tab stop. Sizes are watched with a ResizeObserver. With `.target` (the shell's
 *  `<main>`, the skip link's target) it falls back to `tabindex="-1"` instead of none: a long page without a control
 *  of its own (System when healthy) is still scrollable by keyboard. */
import type { Directive } from 'vue';

const observers = new WeakMap<HTMLElement, { disconnect(): void }[]>();

export function updateScrollFocus(el: HTMLElement, target = false): void {
  const scrolls = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1;
  if (scrolls) el.setAttribute('tabindex', '0');
  else if (target) el.setAttribute('tabindex', '-1');
  else el.removeAttribute('tabindex');
}

export const vScrollFocus: Directive<HTMLElement> = {
  mounted(el, b) {
    const target = !!b.modifiers['target'];
    updateScrollFocus(el, target);
    if (typeof ResizeObserver !== 'function') return;
    const ro = new ResizeObserver(() => updateScrollFocus(el, target));
    ro.observe(el);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    const obs: { disconnect(): void }[] = [ro];
    // the shell's <main> holds the routed page: its content changes without <main> itself resizing
    if (target && typeof MutationObserver === 'function') {
      let queued = false;
      const mo = new MutationObserver(() => { if (queued) return; queued = true; requestAnimationFrame(() => { queued = false; updateScrollFocus(el, true); }); });
      mo.observe(el, { childList: true, subtree: true });
      obs.push(mo);
    }
    observers.set(el, obs);
  },
  updated(el, b) { updateScrollFocus(el, !!b.modifiers['target']); },
  beforeUnmount(el) { for (const o of observers.get(el) ?? []) o.disconnect(); observers.delete(el); },
};
