// p4: tool arguments through the phase-4 redaction contract (`redactText`, kind 'approval.args'): planted secrets in a
// JSON-serialised argument object (values glued to \" and \n escapes), the redaction count that decides whether
// "Edit arguments" is offered, and what an edit of a redacted text would send to the tool (the marker, not the secret).
import { redactText } from '../../../../../src/console/redact.ts';
const S = { bearer: 'Bearer abcdefghijklmnopqrstuvwxyz0123456789', key: ['sk', 'proj', 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789abcd'].join('-'), jwt: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U', pw: 'hunter2hunter2' };
const clean = { to: 'ops@example.com', subject: 'weekly report', body: 'numbers attached' };
const dirty = { to: 'ops@example.com', headers: { Authorization: S.bearer }, body: `key=${S.key}\nnext line`, token: S.jwt, config: `password: ${S.pw}` };
const info = { kind: 'approval.args', tool: 'send_email', runId: 'r', spanId: 's' };
const rc = redactText(JSON.stringify(clean), info), rd = redactText(JSON.stringify(dirty), info);
const leaks = Object.entries(S).filter(([, v]) => rd.text.includes(v)).map(([k]) => k);
let parsedBack: unknown = null; try { parsedBack = JSON.parse(rd.text); } catch (e) { parsedBack = `not JSON: ${(e as Error).message}`; }
// an app function that throws must drop the request (fail closed), never send the unredacted text
let appThrow = 'no throw'; try { redactText(JSON.stringify(dirty), info, () => { throw new Error('app bug'); }); } catch (e) { appThrow = (e as Error).name; }
console.log(JSON.stringify({ clean: { redactions: rc.redactions, unchanged: rc.text === JSON.stringify(clean) }, dirty: { redactions: rd.redactions, leaks, stillJson: typeof parsedBack === 'object', text: rd.text }, editOfRedacted: { toolWouldReceiveAuthorization: (parsedBack as any)?.headers?.Authorization ?? null }, appFnThrows: appThrow }, null, 1));

// part 2 (chunk 2, plan S5): the quoted JSON form of a password, and the Console's second pass (built-ins + a project
// rule) over the SDK-redacted text, via the server's own `redactString` (the phase-4 worker's function).
const { compileRule, redactString } = await import('../../../../../console/server/src/content/redact.ts');
const quoted = { to: 'ops@example.com', password: S.pw, note: `password: ${S.pw}` };
const rq = redactText(JSON.stringify(quoted), info);
const rule = compileRule({ name: 'customer_id', pattern: 'CUST-[0-9]{6}', flags: '' });
const withCustomer = redactText(JSON.stringify({ customer: 'CUST-123456', token: S.jwt }), info);
const server = redactString(withCustomer.text, [rule]);
console.log(JSON.stringify({ part2: {
  quotedJsonPassword: { redactions: rq.redactions, quotedLeaked: rq.text.includes(`"password":"${S.pw}"`), unquotedInStringLeaked: rq.text.includes(`password: ${S.pw}`), text: rq.text },
  serverSecondPass: { sdkRedactions: withCustomer.redactions, serverRedactions: server.redactions, customerLeaked: server.text.includes('CUST-123456'), text: server.text },
} }, null, 1));
