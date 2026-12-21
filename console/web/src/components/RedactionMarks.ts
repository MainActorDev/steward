/** Stored content text as typed pieces (sketch content.js:132-135): plain text, redaction markers, image placeholders
 *  and U+FFFD. The Content tab renders each piece as a text node inside its own element, so nothing in the text is
 *  ever parsed as HTML (K21: never rendered as markup). Markers: `[REDACTED:<class>]` from the app's and the Console's built-ins,
 *  `[REDACTED:rule:<name>]` from this project's rules. */
import { defineComponent, h, type PropType, type VNode } from 'vue';

export type Piece =
  | { t: 'text'; text: string }
  | { t: 'mark'; text: string; cls: string; rule: boolean }
  | { t: 'img'; text: string }
  | { t: 'fffd' };

const RE = /\[REDACTED:(rule:)?([a-z0-9_-]+)\]|\[image: ([^\]]+)\]|\uFFFD/g;

export function pieces(text: string): Piece[] {
  const out: Piece[] = [];
  let at = 0;
  for (const m of text.matchAll(RE)) {
    const i = m.index;
    if (i > at) out.push({ t: 'text', text: text.slice(at, i) });
    if (m[0] === '\uFFFD') out.push({ t: 'fffd' });
    else if (m[3] !== undefined) out.push({ t: 'img', text: m[0] });
    else out.push({ t: 'mark', text: m[0], cls: m[2]!, rule: m[1] !== undefined });
    at = i + m[0].length;
  }
  if (at < text.length) out.push({ t: 'text', text: text.slice(at) });
  return out;
}

/** characters stored as U+FFFD because they could not be stored as sent (the item's "replaced" line) */
export const fffdCount = (text: string): number => (text.match(/\uFFFD/g) ?? []).length;

function piece(p: Piece): VNode | string {
  if (p.t === 'text') return p.text;
  if (p.t === 'fffd') return h('span', { class: 'c-fffd', title: 'A character that could not be stored as sent (U+FFFD)' }, '\uFFFD');
  if (p.t === 'img') return h('span', { class: 'c-img', title: 'Pictures are never stored; this is a placeholder' }, p.text);
  return h('mark', {
    class: 'redact',
    title: p.rule ? `Removed by this project's rule ${p.cls} (Console)` : `Removed by the built-in ${p.cls} pattern (in the app and again here)`,
    'aria-label': `redacted ${p.rule ? 'rule ' : ''}${p.cls}`,
  }, p.text);
}

/** `<Marked :text="…" />`: the pieces as text nodes, `<mark>`, and two spans */
export const Marked = defineComponent({
  name: 'Marked',
  props: { text: { type: String as PropType<string>, required: true } },
  setup(props) { return () => pieces(props.text).map(piece); },
});
