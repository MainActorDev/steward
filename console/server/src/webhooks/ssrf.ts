/** The webhook address guard now lives in the SDK (`steward serve` plan §12a): one source for the Console's webhook
 *  sender and the SDK's MCP client, reached through the loop-free subpath `@mainactordev/steward/net/address-guard`
 *  (E13). This module re-exports it so the webhook code and its tests keep their imports; `address-guard.test.ts`
 *  pins that these are the SAME objects. */

export {
  addressAllowed,
  checkWebhookUrl,
  GuardError,
  resolveChecked,
  systemResolver,
  unmapIpv4,
} from '@mainactordev/steward/net/address-guard';
export type { RefusalReason, ResolvedAddress, Resolver, UrlCheck } from '@mainactordev/steward/net/address-guard';
