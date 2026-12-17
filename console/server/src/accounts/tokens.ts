/** One-time tokens and session ids: 32 random bytes, base64url (43 characters); only their SHA-256 is stored. */

import { createHash, randomBytes } from 'node:crypto';

export const TOKEN_MAX = 128;

export function newToken(): string { return randomBytes(32).toString('base64url'); }

export function sha256(value: string): Buffer { return createHash('sha256').update(value, 'utf8').digest(); }

export const INVITE_TTL_MS = 24 * 3_600_000;
export const RESET_TTL_MS = 3_600_000;

export function inviteLink(publicUrl: string, token: string): string { return `${publicUrl}/invite#token=${token}`; }
export function resetLink(publicUrl: string, token: string): string { return `${publicUrl}/reset#token=${token}`; }
