// p7b (r3, H2): where Node's "headersTimeout <= requestTimeout" check fires, and where it does not.
import Fastify from 'fastify';
const out = { node: process.version };
const tryIt = async (label, opts) => { try { const a = Fastify(opts); await a.listen({ host: '127.0.0.1', port: 0 }); out[label] = { accepted: true, requestTimeout: a.server.requestTimeout, headersTimeout: a.server.headersTimeout }; await a.close(); } catch (e) { out[label] = { accepted: false, code: e.code, message: e.message.slice(0, 140) }; } };
await tryIt('bothUnderHttp', { http: { requestTimeout: 5_000, headersTimeout: 10_000 } });
await tryIt('topLevelRequestBelowHeaders', { requestTimeout: 5_000, http: { headersTimeout: 10_000 } });
await tryIt('planned', { requestTimeout: 30_000, http: { headersTimeout: 10_000, connectionsCheckingInterval: 1_000 } });
console.log(JSON.stringify(out, null, 1));
