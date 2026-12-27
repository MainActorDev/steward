/** The SDK's own package root (steward serve S7): the nearest directory above a module whose `package.json` is named
 *  `@mainactordev/steward`. Files the SDK reads at run time (`engines.node`, the vendored swift grammar) are found
 *  from here, so they resolve the same from `src/` (the repo, git dependencies, the Console image) and from the
 *  published `dist/src/` (one level deeper). Only `node:fs` and URL arithmetic: the `steward` bin's Node gate loads this
 *  before anything else, so it must load on an unsupported Node too. */

import { readFileSync } from 'node:fs';

export const PACKAGE_NAME = '@mainactordev/steward';

/** the package root as a directory URL (with a trailing `/`); `from` defaults to this module */
export function packageRootUrl(from: string | URL = import.meta.url): URL {
  let dir = new URL('.', from);
  for (;;) {
    let name: unknown;
    try {
      name = (JSON.parse(readFileSync(new URL('package.json', dir), 'utf8')) as { name?: unknown }).name;
    } catch {
      name = undefined; // no manifest here, or one that isn't JSON: keep walking
    }
    if (name === PACKAGE_NAME) return dir;
    const up = new URL('..', dir);
    if (up.href === dir.href) throw new Error(`${PACKAGE_NAME}: package.json not found above ${String(from)}`);
    dir = up;
  }
}
