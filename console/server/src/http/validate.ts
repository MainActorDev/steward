/** Zod at the edge: a body or query that fails its schema is 400 INVALID_REQUEST naming the fields (never the values). */

import type { z } from 'zod';
import { HttpProblem } from './problem.ts';

export function parse<S extends z.ZodType>(schema: S, value: unknown): z.output<S> {
  const r = schema.safeParse(value ?? {});
  if (r.success) return r.data;
  const detail = r.error.issues.map((i) => `${i.path.length ? i.path.join('.') : 'body'}: ${i.message}`).join('; ');
  throw new HttpProblem(400, 'INVALID_REQUEST', detail);
}
