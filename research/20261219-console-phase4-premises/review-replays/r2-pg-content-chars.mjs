// Review replay R2: the plan's K14 `content` row on PostgreSQL 17 with text a tool or model can really produce
// (NUL, lone surrogates), inserted the way the ingest writes (node-pg, unnest arrays, jsonb[] from JSON strings).
// Run: node r2-pg-content-chars.mjs <repo> <pg url>
import { createRequire } from 'node:module';
const [repo, url] = process.argv.slice(2);
const require = createRequire(`${repo}/console/server/package.json`);
const pg = require('pg');
const c = new pg.Client({ connectionString: url });
await c.connect();
await c.query(`DROP TABLE IF EXISTS r2_content`);
await c.query(`CREATE TABLE r2_content (span_id text PRIMARY KEY, text text NOT NULL, tool_calls jsonb)`);
const cases = {
  'text with U+0000': { text: 'a\u0000b', tc: null },
  'text with lone high surrogate': { text: 'a\ud800b', tc: null },
  'text with U+0001 (control, not NUL)': { text: 'a\u0001b', tc: null },
  'toolCalls arguments with U+0000': { text: 'ok', tc: [{ id: 'c1', name: 'read', arguments: '{"p":"a\u0000b"}' }] },
  'toolCalls arguments with lone surrogate': { text: 'ok', tc: [{ id: 'c1', name: 'read', arguments: 'x\udc00' }] },
  'plain text (control row)': { text: 'hello', tc: [{ id: 'c1', name: 'read', arguments: '{}' }] },
};
let i = 0;
for (const [name, v] of Object.entries(cases)) {
  const id = `s${i++}`;
  try {
    await c.query(`INSERT INTO r2_content (span_id, text, tool_calls) SELECT s, t, tc FROM unnest($1::text[], $2::text[], $3::jsonb[]) AS x (s, t, tc)`,
      [[id], [v.text], [v.tc === null ? null : JSON.stringify(v.tc)]]);
    const back = (await c.query(`SELECT text, tool_calls::text AS tc FROM r2_content WHERE span_id = $1`, [id])).rows[0];
    console.log(`${name.padEnd(42)} -> stored; text equal byte for byte: ${back.text === v.text}${v.tc ? `; arguments equal: ${JSON.parse(back.tc)[0].arguments === v.tc[0].arguments}` : ''}`);
  } catch (e) {
    console.log(`${name.padEnd(42)} -> ERROR ${e.code}: ${e.message}${e.where ? ` | where: ${e.where}` : ''}`);
  }
}
await c.query(`DROP TABLE r2_content`);
await c.end();
