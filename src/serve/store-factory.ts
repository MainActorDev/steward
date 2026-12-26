/** steward serve — open the run store a storage spec names (`STEWARD_SERVE_STORAGE` or the entry file's `storage`):
 *  `sqlite:<path>` (relative to `cwd`; `sqlite::memory:` for tests) or `postgres://…` / `postgresql://…`. Anything else
 *  refuses startup with `SERVE_CONFIG_INVALID`; the message never repeats the spec (a URL can carry a password). */

import { resolve } from 'node:path';
import type { RedactFn } from '../console/redact.ts';
import { ServeStartupError } from './config.ts';
import { SqliteRunStore } from './store-sqlite.ts';
import { PostgresRunStore } from './store-postgres.ts';
import type { RunStore } from './store.ts';

export interface OpenRunStoreOptions {
  cwd: string;
  redact?: RedactFn;
}

export function openRunStore(spec: string, o: OpenRunStoreOptions): RunStore {
  const extra = o.redact !== undefined ? { redact: o.redact } : {};
  if (/^postgres(ql)?:\/\/./.test(spec)) return new PostgresRunStore(spec, extra);
  if (spec.startsWith('sqlite:') && spec.length > 'sqlite:'.length) {
    const path = spec.slice('sqlite:'.length);
    return new SqliteRunStore(path === ':memory:' ? ':memory:' : resolve(o.cwd, path), extra);
  }
  throw new ServeStartupError('SERVE_CONFIG_INVALID', 'storage: must be sqlite:<path> or postgres://… (STEWARD_SERVE_STORAGE or the entry file\'s storage)');
}
