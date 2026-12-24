/** Test-only: the sample story of screen contract §19.12 as the 7.2 server answers it (support-bot v1–v7 with prod and
 *  staging on v7, prod moved back to v6 by Rui Costa 1 d ago and forward 2 h ago; refund-agent v1–v3; triage 312
 *  versions; order-status v1, no aliases). Times are relative to `NOW`. */
import type { AgentConfig, AgentResponse, AgentVersionResponse, AgentVersionRow, AgentsResponse, AliasMove, VersionedAgent } from '@/api/types';

export const NOW = Date.now();
const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR;
export const ago = (ms: number): string => new Date(NOW - ms).toISOString();
export const ANA = 'Ana Lima <ana@example.org>';
export const RUI = 'Rui Costa <rui@example.org>';

export const SB_NOTES = [
  'First import from the old bot', 'Rewrite the FAQ section', 'Move the FAQ into the search_kb tool', 'Try a warmer greeting',
  'Revert v4: the greeting confused repeat customers', 'Drop the greeting line; shorter answers', "Answer in the customer's language; look up the order first",
];

const al = (alias: string, version: number, at: number, by = ANA) => ({ alias, version, movedAt: ago(at), movedBy: by });

export const LIST: VersionedAgent[] = [
  { agentId: 'triage', latestVersion: 312, createdAt: ago(60 * DAY), latestCreatedAt: ago(40 * MIN), latestCreatedBy: ANA, lastChangeAt: ago(40 * MIN), lastChangeBy: ANA, aliases: [al('prod', 311, 3 * HOUR), al('staging', 312, 40 * MIN)] },
  { agentId: 'support-bot', latestVersion: 7, createdAt: ago(27 * DAY), latestCreatedAt: ago(2 * HOUR + 10 * MIN), latestCreatedBy: ANA, lastChangeAt: ago(2 * HOUR), lastChangeBy: ANA, aliases: [al('prod', 7, 2 * HOUR), al('staging', 7, 2 * HOUR)] },
  { agentId: 'refund-agent', latestVersion: 3, createdAt: ago(30 * DAY), latestCreatedAt: ago(3 * HOUR), latestCreatedBy: RUI, lastChangeAt: ago(3 * HOUR), lastChangeBy: RUI, aliases: [al('prod', 3, 3 * HOUR, RUI), al('staging', 3, 4 * HOUR, RUI)] },
  { agentId: 'order-status', latestVersion: 1, createdAt: ago(5 * HOUR), latestCreatedAt: ago(5 * HOUR), latestCreatedBy: ANA, lastChangeAt: ago(5 * HOUR), lastChangeBy: ANA, aliases: [] },
];
export const listAnswer = (versioned: VersionedAgent[] = LIST): AgentsResponse => ({ agents: ['support-bot', 'refund-agent'], versioned });

const SB_AT = [27 * DAY, 20 * DAY, 13 * DAY, 9 * DAY, 8 * DAY, 6 * DAY, 2 * HOUR + 10 * MIN];
const SB_RUN = [20 * DAY, 13 * DAY, 9 * DAY, 8 * DAY, 6 * DAY, 2 * HOUR, 3 * MIN];
export const sbVersions = (): AgentVersionRow[] => [7, 6, 5, 4, 3, 2, 1].map((v) => ({
  version: v, note: SB_NOTES[v - 1]!, bytes: 600 + v * 14, configSha256: `${v}`.repeat(64), createdAt: ago(SB_AT[v - 1]!), createdBy: v === 2 || v === 3 ? RUI : ANA,
  aliases: v === 7 ? ['prod', 'staging'] : [], lastRunAt: ago(SB_RUN[v - 1]!), lastEvals: [],
}));
export const supportBot = (o: Partial<AgentResponse> = {}): AgentResponse => ({
  agentId: 'support-bot', latestVersion: 7, createdAt: ago(27 * DAY), latestCreatedAt: ago(2 * HOUR + 10 * MIN), latestCreatedBy: ANA, spanRetentionDays: 365,
  aliases: [al('prod', 7, 2 * HOUR), al('staging', 7, 2 * HOUR)], versions: sbVersions(), total: 7, next: null, ...o,
});
/** triage: 312 versions, 50 per page, `next` = the last version on the page */
export const triagePage = (before: number | null): AgentResponse => {
  const top = before === null ? 312 : before - 1;
  const vs = Array.from({ length: Math.min(50, top) }, (_, i) => top - i);
  return {
    agentId: 'triage', latestVersion: 312, createdAt: ago(60 * DAY), latestCreatedAt: ago(40 * MIN), latestCreatedBy: ANA, spanRetentionDays: 365,
    aliases: [al('prod', 311, 3 * HOUR), al('staging', 312, 40 * MIN)],
    versions: vs.map((v) => ({ version: v, note: null, bytes: 1000, configSha256: 'a'.repeat(64), createdAt: ago((313 - v) * HOUR), createdBy: ANA, aliases: v === 312 ? ['staging'] : v === 311 ? ['prod'] : [], lastRunAt: null, lastEvals: [] })),
    total: 312, next: vs.length === 50 && vs.at(-1)! > 1 ? String(vs.at(-1)) : null,
  };
};
export const orderStatus = (): AgentResponse => ({
  agentId: 'order-status', latestVersion: 1, createdAt: ago(5 * HOUR), latestCreatedAt: ago(5 * HOUR), latestCreatedBy: ANA, spanRetentionDays: 365, aliases: [],
  versions: [{ version: 1, note: null, bytes: 412, configSha256: 'b'.repeat(64), createdAt: ago(5 * HOUR), createdBy: ANA, aliases: [], lastRunAt: null, lastEvals: [] }], total: 1, next: null,
});
/** prod's moves, newest first (§19.8 sample) */
export const prodMoves = (): AliasMove[] => [
  { id: '8', from: 6, to: 7, by: ANA, at: ago(2 * HOUR), movedBack: false }, // prod held v7 before, but this is a move forward (F5: no pill)
  { id: '7', from: 7, to: 6, by: RUI, at: ago(DAY + 2 * HOUR), movedBack: true },
  { id: '6', from: 6, to: 7, by: ANA, at: ago(DAY + 4 * HOUR), movedBack: false },
  { id: '5', from: 5, to: 6, by: ANA, at: ago(6 * DAY), movedBack: false },
  { id: '4', from: 3, to: 5, by: ANA, at: ago(8 * DAY), movedBack: false },
  { id: '3', from: 2, to: 3, by: RUI, at: ago(13 * DAY), movedBack: false },
  { id: '2', from: 1, to: 2, by: ANA, at: ago(20 * DAY), movedBack: false },
  { id: '1', from: null, to: 1, by: ANA, at: ago(27 * DAY), movedBack: false },
];

/** support-bot's prompts: v6 → v7 adds 3 lines and removes 2 (§19.6 sample); v3 and v5 share a config */
export const SB_PROMPT_6 = ['You are the support assistant for an online shop.', 'Greet the customer once.', 'Keep answers short.', 'Use search_kb for policy questions.', 'Never promise a refund amount.', 'Sign off politely.'].join('\n');
export const SB_PROMPT_7 = ['You are the support assistant for an online shop.', "Answer in the customer's language.", 'Keep answers short.', 'Look up the order with lookup_order before answering about it.', 'Use search_kb for policy questions.', 'Never promise a refund amount.', 'Escalate when the customer asks for a person.'].join('\n');
export const sbConfig = (v: number): AgentConfig => (v >= 7
  ? { systemPrompt: SB_PROMPT_7, model: 'claude-sonnet-4-5', tools: ['lookup_order', 'search_kb'], params: { locale_fallback: 'en', temperature: 0.2 } }
  : { systemPrompt: v === 5 || v === 3 ? 'Same prompt for v3 and v5.' : SB_PROMPT_6, model: 'claude-sonnet-4-5', tools: ['search_kb'], params: { temperature: 0.3 } });
/** `GET …/versions/:v` for support-bot */
export const sbVersion = (v: number, o: Partial<AgentVersionResponse> = {}): AgentVersionResponse => {
  const row = sbVersions().find((x) => x.version === v)!;
  return {
    agentId: 'support-bot', version: v, config: sbConfig(v), configSha256: v === 3 || v === 5 ? 'a93be6c1'.padEnd(64, '0') : `${v}`.repeat(64), bytes: row.bytes, note: row.note,
    createdAt: row.createdAt, createdBy: row.createdBy, aliases: row.aliases, aliasesHeldBefore: v === 6 ? ['prod'] : [], lastRunAt: row.lastRunAt, spanRetentionDays: 365, latestVersion: 7, lastEvals: [], ...o,
  };
};
