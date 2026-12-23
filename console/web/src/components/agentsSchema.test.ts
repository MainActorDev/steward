/** 7.3 D1 closed: the web's agents types are the server's response schemas, and the test sample story every agents
 *  test stubs is a valid server answer (parsed with the same schemas the server tests use), so a field the server
 *  renames or adds as required fails here instead of in a browser. */
import { describe, expect, it } from 'vitest';
import { AgentResponse, AgentVersionResponse, AgentsResponse, AliasMovesResponse } from '@mainactordev/steward-console-server/read-schemas';
import { listAnswer, orderStatus, prodMoves, sbVersion, supportBot, triagePage } from './agentsSample';

describe('agents sample = server answers (D1)', () => {
  it('the list, agent, version and moves stubs parse with the server schemas', () => {
    expect(() => AgentsResponse.parse(listAnswer())).not.toThrow();
    for (const a of [supportBot(), orderStatus(), triagePage(null), triagePage(263)]) expect(() => AgentResponse.parse(a)).not.toThrow();
    for (const v of [1, 3, 5, 6, 7]) expect(() => AgentVersionResponse.parse(sbVersion(v))).not.toThrow();
    expect(() => AliasMovesResponse.parse({ total: 8, moves: prodMoves(), next: null })).not.toThrow();
  });
  it('the moves answer carries its total (D6): an answer without it is not a server answer', () => {
    expect(() => AliasMovesResponse.parse({ moves: prodMoves(), next: null })).toThrow();
  });
});
