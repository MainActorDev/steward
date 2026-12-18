/** Per-browser session state: the last project (sketch A: "last project remembered", variant-a.js:15). */
import { ref } from 'vue';

export const LAST_PROJECT_KEY = 'steward-last-project';

function read(): string | null {
  try { return localStorage.getItem(LAST_PROJECT_KEY); } catch { return null; }
}

export const lastProject = ref<string | null>(read());

export function rememberProject(id: string | null): void {
  lastProject.value = id;
  try {
    if (id) localStorage.setItem(LAST_PROJECT_KEY, id);
    else localStorage.removeItem(LAST_PROJECT_KEY);
  } catch { /* private mode */ }
}
