/** `steward serve` plan §12a (S1): the address guard moved to the SDK subpath `@mainactordev/steward/net/address-guard`
 *  and the Console re-imports it. The webhook module must hand out the SAME objects (`toBe`), so the Console's
 *  webhook sender and the SDK's MCP client can never drift apart. No database needed. */

import { describe, expect, it } from 'vitest';
import * as sdk from '@mainactordev/steward/net/address-guard';
import * as console_ from '../src/webhooks/ssrf.ts';

describe('address guard: one source (SDK subpath)', () => {
  it('the Console webhook module re-exports the SDK objects themselves', () => {
    const names = ['addressAllowed', 'checkWebhookUrl', 'GuardError', 'resolveChecked', 'systemResolver', 'unmapIpv4'] as const;
    for (const n of names) expect(console_[n], n).toBe(sdk[n]);
    expect(Object.keys(console_).sort()).toEqual([...names].sort());
  });
});
