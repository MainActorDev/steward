/** steward — the Node version gate the `steward` bin runs BEFORE it imports anything else.
 *
 *  The range comes from `package.json` `engines.node` (one source). Keep this file free of newer syntax and of imports
 *  beyond `node:fs`: on an unsupported Node it must still load and print its one line (`SERVE_NODE_UNSUPPORTED`). */

import { readFileSync } from 'node:fs';

export type NodeCheck = { ok: true } | { ok: false; message: string };

function parts(v: string): number[] {
  return v.replace(/^v/, '').split('.').map((x) => Number.parseInt(x, 10) || 0);
}

/** `version` is `process.version` (`v24.12.0`); `range` must be `>=X`, `>=X.Y` or `>=X.Y.Z` */
export function checkNodeVersion(version: string, range: string): NodeCheck {
  const m = /^>=\s*(\d+(?:\.\d+){0,2})$/.exec(range.trim());
  if (!m || m[1] === undefined) throw new Error(`package.json engines.node must be ">=X[.Y[.Z]]", got "${range}"`);
  const want = parts(m[1]);
  const have = parts(version);
  for (let i = 0; i < 3; i++) {
    const a = have[i] ?? 0;
    const b = want[i] ?? 0;
    if (a > b) return { ok: true };
    if (a < b) return { ok: false, message: `Node ${version} is not supported; steward needs Node ${range.trim()}` };
  }
  return { ok: true };
}

/** the gate against this package's own `engines.node` */
export function nodeSupport(version: string): NodeCheck {
  const pkg = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { engines?: { node?: string } };
  const range = pkg.engines?.node;
  if (typeof range !== 'string') throw new Error('package.json has no engines.node');
  return checkNodeVersion(version, range);
}
