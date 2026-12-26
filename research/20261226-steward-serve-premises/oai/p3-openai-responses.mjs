// p3: what the official `openai` npm client sends to, and expects from, a Responses endpoint.
// A throwaway Fastify stub on 127.0.0.1:0 records every request; the client is pointed at it with baseURL.
import Fastify from 'fastify';
import OpenAI from 'openai';

const seen = [];
const app = Fastify();
const resp = (id, prev, text) => ({
  id, object: 'response', created_at: 1766800000, status: 'completed', model: 'support-agent',
  previous_response_id: prev ?? null,
  output: [{ type: 'message', id: 'msg_' + id, status: 'completed', role: 'assistant',
    content: [{ type: 'output_text', text, annotations: [] }] }],
  usage: { input_tokens: 10, input_tokens_details: { cached_tokens: 0 }, output_tokens: 5, output_tokens_details: { reasoning_tokens: 0 }, total_tokens: 15 },
  error: null, incomplete_details: null, instructions: null, metadata: {}, parallel_tool_calls: false, temperature: null, tool_choice: 'auto', tools: [], top_p: null,
});
app.post('/v1/responses', async (req, reply) => {
  const h = { ...req.headers }; if (h.authorization) h.authorization = h.authorization.replace(/(Bearer ).*/, '$1<redacted>');
  seen.push({ path: req.url, headers: h, body: req.body });
  const b = req.body;
  if (b.model === 'no-such-agent') {
    return reply.code(404).send({ error: { message: 'The model `no-such-agent` does not exist', type: 'invalid_request_error', param: 'model', code: 'model_not_found' } });
  }
  if (!b.stream) return resp('resp_' + seen.length, b.previous_response_id, 'hello');
  reply.raw.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
  const id = 'resp_s' + seen.length; let seq = 0;
  const send = (type, data) => reply.raw.write(`event: ${type}\ndata: ${JSON.stringify({ type, sequence_number: seq++, ...data })}\n\n`);
  const inprog = { ...resp(id, b.previous_response_id, ''), status: 'in_progress', output: [], usage: null };
  send('response.created', { response: inprog });
  send('response.in_progress', { response: inprog });
  send('response.output_item.added', { output_index: 0, item: { type: 'message', id: 'msg_' + id, status: 'in_progress', role: 'assistant', content: [] } });
  send('response.content_part.added', { item_id: 'msg_' + id, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
  for (const d of ['hel', 'lo']) send('response.output_text.delta', { item_id: 'msg_' + id, output_index: 0, content_index: 0, delta: d, logprobs: [] });
  send('response.output_text.done', { item_id: 'msg_' + id, output_index: 0, content_index: 0, text: 'hello', logprobs: [] });
  send('response.content_part.done', { item_id: 'msg_' + id, output_index: 0, content_index: 0, part: { type: 'output_text', text: 'hello', annotations: [] } });
  send('response.output_item.done', { output_index: 0, item: resp(id, null, 'hello').output[0] });
  send('response.completed', { response: resp(id, b.previous_response_id, 'hello') });
  reply.raw.end();
  return reply;
});
await app.listen({ host: '127.0.0.1', port: 0 });
const port = app.server.address().port;
const client = new OpenAI({ apiKey: 'stw_0123456789abcdef_secret', baseURL: `http://127.0.0.1:${port}/v1`, maxRetries: 0 });
const out = { node: process.version, openai: JSON.parse((await import('node:fs')).readFileSync(new URL('./node_modules/openai/package.json', import.meta.url), 'utf8')).version };

const r1 = await client.responses.create({ model: 'support-agent', input: 'hi' });
out.r1 = { id: r1.id, output_text: r1.output_text };
const r2 = await client.responses.create({ model: 'support-agent', input: [{ role: 'user', content: 'again' }], previous_response_id: r1.id, instructions: 'x', temperature: 0.2, tools: [{ type: 'function', name: 'f', parameters: { type: 'object', properties: {} } }], store: true, metadata: { a: 'b' } });
out.r2 = { id: r2.id, previous_response_id: r2.previous_response_id };
const events = [];
const st = await client.responses.create({ model: 'support-agent', input: 'stream please', stream: true });
for await (const e of st) events.push(e.type);
out.streamEventTypes = events;
const helper = client.responses.stream({ model: 'support-agent', input: 'helper' });
const deltas = []; helper.on('response.output_text.delta', (e) => deltas.push(e.delta));
const fin = await helper.finalResponse();
out.helper = { deltas, final: fin.output_text, id: fin.id };
try { await client.responses.create({ model: 'no-such-agent', input: 'x' }); } catch (e) {
  out.error = { cls: e.constructor.name, status: e.status, code: e.code, type: e.type, param: e.param, message: e.message };
}
// conversation param (Conversations API form)
try { await client.responses.create({ model: 'support-agent', input: 'c', conversation: 'conv_123' }); } catch (e) { out.convErr = String(e); }
out.requests = seen;
console.log(JSON.stringify(out, null, 2));
await app.close();
