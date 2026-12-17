/** The client IP (design §Accounts, E29): `X-Forwarded-For` counts only when the peer is inside
 *  `STEWARD_CONSOLE_TRUST_PROXY` (Fastify `trustProxy` with that CIDR list); otherwise the socket's address. */

import type { FastifyRequest } from 'fastify';

export function trustProxyOption(cidrs: readonly string[]): false | string[] { return cidrs.length ? [...cidrs] : false; }

export function clientIp(req: FastifyRequest): string { return req.ip.replace(/^::ffff:/, ''); }
