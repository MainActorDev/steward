/** Light / dark (DESIGN.md: both themes, same role names). Read from `localStorage` else `prefers-color-scheme` and
 *  set as the `dark` class on <html> by the entry module before mount (P12: no inline script in index.html). */
import { ref } from 'vue';

export type Theme = 'light' | 'dark';
export const THEME_KEY = 'steward-theme';

function stored(): Theme | null {
  try {
    const v = localStorage.getItem(THEME_KEY);
    return v === 'light' || v === 'dark' ? v : null;
  } catch { return null; }
}

export function initialTheme(): Theme {
  return stored() ?? (typeof matchMedia === 'function' && matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
}

export const theme = ref<Theme>('light');

export function applyTheme(t: Theme): void {
  theme.value = t;
  document.documentElement.classList.toggle('dark', t === 'dark');
}

export function setTheme(t: Theme): void {
  try { localStorage.setItem(THEME_KEY, t); } catch { /* private mode: the choice lasts this page */ }
  applyTheme(t);
}
