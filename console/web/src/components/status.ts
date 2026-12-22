/** Status → tone, icon, word (sketch core.js:120-125); the pill always shows icon + word (DESIGN.md). */
export type Tone = 'success' | 'danger' | 'warning' | 'info' | 'neutral';

export const STATUS: Record<string, [Tone, string, string]> = {
  ok: ['success', 'ok', 'OK'], running: ['info', 'running', 'Running'], error: ['danger', 'error', 'Error'], denied: ['warning', 'denied', 'Denied'],
  aborted: ['neutral', 'aborted', 'Aborted'], abandoned: ['warning', 'abandoned', 'Abandoned'], paused: ['info', 'paused', 'Paused'],
  active: ['success', 'ok', 'Active'], revoked: ['neutral', 'denied', 'Revoked'], invited: ['info', 'info', 'Invited'], disabled: ['neutral', 'denied', 'Disabled'],
  failed: ['danger', 'error', 'Failed'], skipped: ['neutral', 'info', 'Skipped'], warn: ['warning', 'warn', 'Warning'],
  // 6.3: a waiting approval whose app stopped polling (approvals.js:69, neutral with the pause icon)
  'app-gone': ['neutral', 'paused', 'App not waiting'],
};
