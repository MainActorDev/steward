/** What every route module gets from `buildApp`. */

import type { Pool } from 'pg';
import type { Config } from '../config.ts';
import type { LoginThrottle } from './throttle.ts';

export interface RouteCtx {
  config: Config;
  pool: Pool;
  now: () => Date;
  throttle: LoginThrottle;
}
