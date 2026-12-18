/** The local edits of the copied shadcn-vue components that a regression would silently undo (PROVENANCE.md). */
import { describe, expect, it } from 'vitest';
import { defineComponent, h, nextTick } from 'vue';
import { mount } from '@vue/test-utils';
import { Command, CommandItem, CommandList } from './command';
import { updateScrollFocus } from '@/lib/scrollFocus';

describe('command', () => {
  it('items render directly in the list, without a CommandGroup (the stock item throws there)', async () => {
    const C = defineComponent({
      render: () => h(Command, null, { default: () => h(CommandList, null, { default: () => ['support-bot', 'docs-search'].map((v) => h(CommandItem, { value: v, class: 'opt' }, { default: () => v })) }) }),
    });
    const w = mount(C, { attachTo: document.body });
    await nextTick();
    expect(w.findAll('.opt').map((o) => o.text())).toEqual(['support-bot', 'docs-search']);
    w.unmount();
  });
});

describe('v-scroll-focus', () => {
  const box = (sw: number, cw: number): HTMLElement => {
    const el = document.createElement('div');
    Object.defineProperty(el, 'scrollWidth', { value: sw });
    Object.defineProperty(el, 'clientWidth', { value: cw });
    Object.defineProperty(el, 'scrollHeight', { value: 10 });
    Object.defineProperty(el, 'clientHeight', { value: 10 });
    return el;
  };
  it('a container that scrolls is a Tab stop; one that fits is not', () => {
    const wide = box(900, 375); updateScrollFocus(wide);
    expect(wide.getAttribute('tabindex')).toBe('0');
    const fits = box(375, 375); fits.setAttribute('tabindex', '0'); updateScrollFocus(fits);
    expect(fits.hasAttribute('tabindex')).toBe(false);
  });
});
