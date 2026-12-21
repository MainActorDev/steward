/* Phase 4 (G3 run content) sketch round, stage 4.0 of plans/20261219T000000Z-butler-console-v1-phase-4-plan.md §10.
 * Two variants in sketch A's grammar, picked with the strip's "Content" switch (mock key v4):
 *   A1 "transcript": the Content tab shows a model call as role blocks (System / User / Assistant / Tool result) and a
 *      tool call as two labelled blocks (Arguments, Result); redaction rules are a table with an inline form under it.
 *   A2 "compact":    one dense row per stored item (role or kind, first line, size, redactions) that expands in place;
 *      redaction rules are the same table with a dialog per rule.
 * Shared by both (not the variant axis): the run peek's "Run content" box, the session drawer's delete, the project
 * page's "Run content" section (switch, retention, rules, failure banner, app snippet), the System banner and key-health
 * column (OD1), the delete dialogs (run, session) and "Delete all content" in the danger zone (owner Q1 = yes).
 * Content reads are not audited (owner Q2 = no): nothing is drawn for it. Loaded by variant A only (build.mjs). */
(function () {
  'use strict';
  const D = window.SK, C = window.SKC, B = window.SKB;
  const e = C.esc;
  C.v4 = () => (C.mock().v4 === 'a2' ? 'a2' : 'a1');
  const ADMIN_NAME = () => (C.role() === 'local' ? 'local (logins off)' : 'Ana Lima');
  const BACKUP_DAYS = 14;
  const CONTENT_DAYS = 30;

  // ================================================================== sample content for the featured trace
  // Every model and tool span of the featured run (and its two sub-runs) gets the items the SDK would store (plan §6.1):
  // model.input from the first position that differs (D16), model.output, tool.args, tool.result. Text is what the
  // Console stores: already redacted ([REDACTED:<class>] in the app, [REDACTED:rule:<name>] here) and cut (K5).
  const S = D.spans; const F = D.FEATURED;
  const SUB = (agent) => S.find((s) => s.kind === 'run' && s.agent_id === agent);
  const SUM = SUB('summarizer'), SEN = SUB('sentiment-check');
  const models = (rid) => S.filter((s) => s.kind === 'model' && s.run_id === rid);
  const T = (name, i = 0, rid = F) => S.filter((s) => s.kind === 'tool' && s.attrs.tool === name && s.run_id === rid)[i];
  const RM = models(F); const SM = models(SUM.span_id); const QM = models(SEN.span_id)[0];
  const lc = T('lookup_customer'), go = T('get_order'), frp = T('fetch_refund_policy'), gpm = T('get_payment_method'), ir1 = T('issue_refund', 0), ir2 = T('issue_refund', 1);
  const se = T('send_email'), atn = T('add_ticket_note'), uts = T('update_ticket_status');
  const ft = T('fetch_transcript', 0, SUM.span_id), kb1 = T('search_kb', 0, SUM.span_id), kb2 = T('search_kb', 1, SUM.span_id);
  const J = (o) => JSON.stringify(o, null, 2);
  const enc = new TextEncoder();
  const size = (t) => enc.encode(t).length;
  const policy = ['# Refunds and duplicate charges', '', 'Applies to orders paid by card or wallet in the EU and UK stores.', '',
    ...Array.from({ length: 34 }, (_, i) => `${i + 1}. ${['A duplicate charge is refunded in full to the original payment method, without asking the customer to return anything.', 'Refunds over EUR 500 need a second agent to approve them in the payments tool.', 'If the payments API fails, retry once after a short wait; after a second failure, open a ticket for the payments team and tell the customer the refund is queued.', 'Never promise a refund date shorter than 5 business days; card networks can take up to 10.', 'Gold-tier customers get a goodwill voucher of 10 % of the order value after a duplicate charge.', 'Write a ticket note with the refund id and the charge id.'][i % 6]}`)].join('\n');
  const transcriptLines = []; for (let i = 0; transcriptLines.join('\n').length < 65_200; i++) transcriptLines.push(`[09:${String(2 + Math.floor(i / 6)).padStart(2, '0')}:${String((i * 7) % 60).padStart(2, '0')}] ${i % 2 ? 'agent' : 'customer'}: ${['I was charged twice for order A-20931, can you check?', 'I can see two charges of EUR 42.50 on the same day. Let me look into it.', 'The second one is still pending on my statement.', 'Thanks. I am checking the payment provider now.', 'Will I get the money back this week?', 'Refunds usually arrive within 5 to 10 business days.'][i % 6]}`);
  const transcript = transcriptLines.join('\n');
  const ARGS = new Map([
    [lc, { customer_no: '[REDACTED:rule:customer_no]' }], [go, { order_id: 'A-20931' }], [frp, { topic: 'duplicate_charge', locale: 'en-GB' }],
    [gpm, { customer_id: 'cus_7Q2xLk' }], [ir1, { order_id: 'A-20931', charge_id: 'ch_2', amount: 42.5, currency: 'EUR', reason: 'duplicate charge' }],
    [ir2, { order_id: 'A-20931', charge_id: 'ch_2', amount: 42.5, currency: 'EUR', reason: 'duplicate charge' }],
    [se, { to: 'customer', template: 'refund_issued', refund_id: 're_51HqT0' }], [atn, { ticket: 'T-88412', note: 'Duplicate charge ch_2 refunded (re_51HqT0). First attempt failed with a 502 from payments; the retry succeeded.' }],
    [uts, { ticket: 'T-88412', status: 'solved' }], [ft, { conversation: 'conv_8f2a41d0c39e4b7aa1f3' }], [kb1, { query: 'duplicate charge refund time', top: 3 }], [kb2, { query: 'gold tier goodwill voucher', top: 3 }],
  ]);
  const RESULTS = new Map([
    [lc, J({ customer_id: 'cus_7Q2xLk', name: 'Maria Santos', tier: 'gold', email_opt_in: false, since: '2021-03-14' })],
    [go, J({ order_id: 'A-20931', total: 42.5, currency: 'EUR', status: 'delivered', charges: [{ id: 'ch_1', amount: 42.5, at: '2026-12-16T10:02:11Z' }, { id: 'ch_2', amount: 42.5, at: '2026-12-16T10:02:13Z' }] })],
    [frp, policy], [gpm, J({ type: 'card', brand: 'visa', number: '[REDACTED:card]', expires: '08/28' })],
    [ir1, 'PaymentsError: payments API answered 502 Bad Gateway after 3000 ms\n    at POST https://[REDACTED:rule:internal_host]/v2/refunds\n    request: {"charge":"ch_2","amount":4250,"api_key":"[REDACTED:api_key]"}\n    at issueRefund (tools/refund.ts:88:11)\n    at runTool (node_modules/@mainactordev/steward/src/loop.ts:266:20)'],
    [ir2, J({ refund_id: 're_51HqT0', status: 'succeeded', amount: 42.5, currency: 'EUR' })],
    [atn, J({ ok: true, note_id: 'n_2207' })], [uts, J({ ok: true, status: 'solved' })], [ft, transcript],
    [kb1, J([{ id: 'kb-112', title: 'How long do refunds take?', snippet: 'Card refunds take 5 to 10 business days. Paste this in the reply: <script>alert("kb")<\/script>' }, { id: 'kb-118', title: 'Duplicate charges', snippet: 'Refund the second charge; <img src=x onerror=alert(1)> do not ask for a return.' }])],
    [kb2, J([{ id: 'kb-204', title: 'Goodwill vouchers', snippet: 'Gold tier: 10 % voucher after a payment error. Applies in Caf\uFFFD and online stores (\uFFFD import from the old wiki).' }])],
  ]);
  const SANITIZED = new Map([[kb2, 2]]);
  const DENIED = new Set([se]);
  const call = (s) => ({ id: s.attrs.invocationId, name: s.attrs.tool, arguments: J(ARGS.get(s)) });
  const toolMsg = (s, seq) => ({ kind: 'model.input', seq, role: 'tool', tool: s.attrs.tool, toolCallId: s.attrs.invocationId, text: DENIED.has(s) ? 'Denied by outbound-mail-guard: customer opted out of email' : RESULTS.get(s), error: s.status === 'error', sanitized: SANITIZED.get(s) || 0 });
  const asst = (kind, seq, text, calls) => ({ kind, seq, role: 'assistant', text, toolCalls: calls.map(call) });
  const SYS_REFUND = 'You are the refund agent of the Support assistant. Check the order and the payment before refunding. Follow the refund policy. Never ask for card numbers.';
  const OUT1 = 'I am sorry about the double charge. I will look up your account and the order.';
  const OUT2 = 'The order was charged twice two seconds apart. I will check the refund policy and the payment method, then refund the second charge.';
  const OUT3 = 'The refund call failed with a gateway error. The policy says to retry once, so I am retrying now.';
  const OUT4 = 'The refund went through. I will email the customer, note the ticket and close it.';
  const CONTENT = new Map();
  const put = (s, items, extra = {}) => CONTENT.set(s.span_id, { items, ...extra });
  const other = D.runs.find((r) => r.session_id === 'conv_8f2a41d0c39e4b7aa1f3' && r.run_id !== F && r.status === 'ok') || D.runs.find((r) => !r.featured && r.status === 'ok');
  put(RM[0], [
    { kind: 'model.input', seq: 12, role: 'user', text: 'Hi, I was charged twice for order A-20931. My customer number is [REDACTED:rule:customer_no] and the card was [REDACTED:card]. Screenshot of my bank statement: [image: bank-statement.png]' },
    asst('model.output', 0, OUT1, [lc, go]),
  ], { prefix: { count: 12, runId: other.run_id, spanId: RM[4].span_id } });
  put(RM[1], [asst('model.input', 13, OUT1, [lc, go]), toolMsg(lc, 14), toolMsg(go, 15), asst('model.output', 0, OUT2, [frp, gpm, ir1])]);
  put(RM[2], [asst('model.input', 16, OUT2, [frp, gpm, ir1]), toolMsg(frp, 17), toolMsg(gpm, 18), toolMsg(ir1, 19), asst('model.output', 0, OUT3, [ir2])]);
  put(RM[3], [asst('model.input', 20, OUT3, [ir2]), toolMsg(ir2, 21), asst('model.output', 0, OUT4, [se, atn, uts])]);
  put(RM[4], [asst('model.input', 22, OUT4, [se, atn, uts]), toolMsg(se, 23), toolMsg(atn, 24), toolMsg(uts, 25), { kind: 'model.output', seq: 0, role: 'assistant', text: 'I have refunded EUR 42.50 for the duplicate charge (refund re_51HqT0). It reaches your card in 5 to 10 business days. As a gold customer you also get a 10 % voucher. You asked not to get emails, so this chat is your confirmation.' }]);
  put(SM[0], [{ kind: 'model.input', seq: 0, role: 'system', text: 'You summarise support conversations for the ticket log in at most 5 sentences. Use the knowledge base to check claims.' }, { kind: 'model.input', seq: 1, role: 'user', text: 'Summarise conversation conv_8f2a41d0c39e4b7aa1f3.' }, asst('model.input', 2, '', [ft]), toolMsg(ft, 3), asst('model.output', 0, 'I will check two knowledge-base articles before writing the summary.', [kb1, kb2])]);
  put(SM[1], [asst('model.input', 4, 'I will check two knowledge-base articles before writing the summary.', [kb1, kb2]), toolMsg(kb1, 5), toolMsg(kb2, 6), { kind: 'model.output', seq: 0, role: 'assistant', text: 'Customer Maria Santos (gold) was charged twice for order A-20931. The agent refunded the second charge after one failed attempt (502 from payments). A 10 % goodwill voucher applies. The customer opted out of email.' }]);
  put(QM, [{ kind: 'model.input', seq: 0, role: 'system', text: 'Classify the sentiment of the conversation summary as positive, neutral or negative, with a confidence.' }, { kind: 'model.input', seq: 1, role: 'user', text: 'Customer Maria Santos (gold) was charged twice for order A-20931. The agent refunded the second charge after one failed attempt.' }, { kind: 'model.output', seq: 0, role: 'assistant', text: 'negative (0.82): the customer was charged twice; the tone is calm.' }]);
  for (const s of [lc, go, frp, gpm, ir1, ir2, atn, uts, ft, kb1, kb2]) put(s, [{ kind: 'tool.args', seq: 0, text: J(ARGS.get(s)) }, { kind: 'tool.result', seq: 0, text: RESULTS.get(s), error: s.status === 'error', sanitized: SANITIZED.get(s) || 0 }]);
  CONTENT.get(ft.span_id).items[1].truncated = true; CONTENT.get(ft.span_id).items[1].bytes = 210_311;
  SM[0] && (CONTENT.get(SM[0].span_id).items[3].truncated = true, CONTENT.get(SM[0].span_id).items[3].bytes = 210_311);
  // derived fields: stored size, redaction counts per layer (markers [REDACTED:rule:…] come from the Console's project rules)
  const finish = (it) => {
    const all = it.text + (it.toolCalls || []).map((c) => c.arguments).join('');
    it.stored = size(it.text) + (it.toolCalls || []).reduce((a, c) => a + size(c.arguments), 0);
    it.bytes = it.bytes || it.stored;
    it.redSdk = (all.match(/\[REDACTED:(?!rule:)[a-z_]+\]/g) || []).length;
    it.redConsole = (all.match(/\[REDACTED:rule:[a-z0-9_-]+\]/g) || []).length;
    it.sanitized = it.sanitized || 0;
    return it;
  };
  CONTENT.forEach((c) => c.items.forEach(finish));
  // the Details tab's Arguments / Result sizes are the original sizes of the stored items (one source for both tabs)
  for (const s of [lc, go, frp, gpm, ir1, ir2, atn, uts, ft, kb1, kb2]) { const [a, r] = CONTENT.get(s.span_id).items; s.attrs.argBytes = a.bytes; s.attrs.resultBytes = r.bytes; }
  // a first call that carries a 40-message history (plan §10.2 item 5: the density row), and one longer than a page
  const HIST_SYS = 'You are the order-status agent of the Support assistant.\nAnswer questions about orders, deliveries and returns.\nUse the tools to look things up; never guess a date.\nKeep answers under 80 words.\nIf a customer is upset, say sorry once and move on to the facts.\nHand over to a person when the customer asks for one.\nNever ask for card numbers or passwords.\nWrite in the language the customer uses.';
  const histItem = (i) => {
    if (i === 0) return { kind: 'model.input', seq: 0, role: 'system', text: HIST_SYS };
    const r = i % 4;
    if (r === 1) return { kind: 'model.input', seq: i, role: 'user', text: ['Where is my order B-1192?', 'It says delivered but I have nothing.', 'Can you check with the courier?', 'OK, and what about the second parcel?', 'Thanks. Can I return the shoes too?'][(i >> 2) % 5] };
    if (r === 2) return { kind: 'model.input', seq: i, role: 'assistant', text: '', toolCalls: [{ id: 'call_h' + i, name: ['get_order', 'track_parcel', 'courier_status', 'list_parcels', 'return_rules'][(i >> 2) % 5], arguments: J({ order_id: 'B-1192', ...(i % 8 === 2 ? { parcel: 2 } : {}) }) }] };
    if (r === 3) return { kind: 'model.input', seq: i, role: 'tool', tool: ['get_order', 'track_parcel', 'courier_status', 'list_parcels', 'return_rules'][(i >> 2) % 5], toolCallId: 'call_h' + (i - 1), text: J({ order_id: 'B-1192', status: ['shipped', 'delivered', 'in depot', 'two parcels', 'returnable 30 days'][(i >> 2) % 5] }) };
    return { kind: 'model.input', seq: i, role: 'assistant', text: ['Your order B-1192 shipped on Monday with two parcels.', 'The courier marks parcel 1 as delivered at 14:02 to the front door.', 'I have asked the courier to check; they answer within 24 hours.', 'Parcel 2 is in the depot and goes out tomorrow.', 'Yes, shoes can be returned within 30 days. I can start the return now.'][(i >> 2) % 5] };
  };
  const histItems = (n) => [...Array.from({ length: n }, (_, i) => finish(histItem(i))), finish({ kind: 'model.output', seq: 0, role: 'assistant', text: 'I have started the return for the shoes. You get a label by chat in a minute.' })];
  const HIST = histItems(40);
  const MORE = histItems(259); // first page = 200 items, "Load more" fetches the rest (K17: 200 items or 1 MiB per page)

  // ================================================================== mock state of this round (module level; reset on reload)
  let contentOn = true;
  const deleted = new Map(); // runId|session -> { by, at }
  let ruleEdit = null; // A1: null | { i: index | 'new' }
  let moreLoaded = false;
  const expanded = new Set(); // A2 rows
  const RULES = [{ name: 'customer_no', pattern: '\\bCN-\\d{4}-\\d{4}\\b', flags: '' }, { name: 'internal_host', pattern: '\\b[a-z0-9-]+\\.internal\\.example\\b', flags: 'i' }];
  const SLOW = { name: 'order_ref', pattern: '(\\w+\\s?)+#\\d+', flags: 'i' };
  const st = () => C.state();
  const projOn = () => contentOn && !['c-off', 'c-switch-off'].includes(st());
  const rules = () => (st() === 'rule-failing' ? [...RULES, SLOW] : RULES);
  const COUNTS = { failed: 9, busy: 3, budget: 2 };
  const runSubtree = (runId) => (runId === F ? [F, SUM.span_id, SEN.span_id] : [runId]);
  const runContent = (r) => {
    if (r.run_id === F) { let items = 0, bytes = 0, red = 0; CONTENT.forEach((c) => c.items.forEach((it) => { items++; bytes += it.stored; red += it.redSdk + it.redConsole; })); return { items, bytes, red, subRuns: 2 }; }
    const items = r.model_calls * 3 + r.tool_calls * 2; return { items, bytes: items * 1_740 + (r.tokens % 997), red: r.model_calls % 3, subRuns: 0 };
  };
  const PROJECT_TOTAL = { items: 18_204, runs: 2_310, bytes: 96_400_000 };

  // ================================================================== rendering helpers
  // Text is escaped first, then redaction markers become <mark> and image placeholders a chip; nothing is parsed as HTML.
  const marks = (t) => e(t)
    .replace(/\[REDACTED:(rule:)?([a-z0-9_-]+)\]/g, (m, rule, cls) => `<mark class="redact" title="${rule ? `Removed by this project's rule ${cls} (Console)` : `Removed by the built-in ${cls} pattern (in the app and again here)`}" aria-label="redacted ${rule ? 'rule ' : ''}${cls}">${m}</mark>`)
    .replace(/\[image: ([^\]]+)\]/g, (m, n) => `<span class="c-img" title="Pictures are never stored; this is a placeholder">[image: ${n}]</span>`)
    .replace(/\uFFFD/g, '<span class="c-fffd" title="A character that could not be stored as sent (U+FFFD)">\uFFFD</span>');
  const ROLE = { system: 'System', user: 'User', assistant: 'Assistant', tool: 'Tool result' };
  const label = (it) => (it.kind === 'tool.args' ? 'Arguments' : it.kind === 'tool.result' ? 'Result' : ROLE[it.role] || it.role);
  const isCode = (it) => it.kind.startsWith('tool.') || it.role === 'tool';
  const redWord = (it) => { const n = it.redSdk + it.redConsole; return n ? `${n} redacted` : ''; };
  const truncLine = (it) => (it.truncated ? `<p class="c-note">${C.icon('warn', 12)}<span>Showing the first ${C.bytes(it.stored)} of ${C.bytes(it.bytes)}. The rest was cut before it was sent.</span></p>` : '');
  const sanLine = (it) => (it.sanitized ? `<p class="c-note">${C.icon('info', 12)}<span>${it.sanitized} characters could not be stored as sent and show as \uFFFD.</span></p>` : '');
  const calls = (it) => (it.toolCalls && it.toolCalls.length ? `<div class="c-calls">${it.toolCalls.map((c) => `<div class="c-call"><div class="c-call-h"><span class="small muted">Calls</span><span class="mono">${e(c.name)}</span><span class="mono muted small" title="tool call id">${e(c.id)}</span></div><pre class="c-text c-code" tabindex="0">${marks(c.arguments)}</pre></div>`).join('')}</div>` : '');
  const textBox = (it) => (it.text ? `<pre class="c-text ${isCode(it) ? 'c-code' : 'c-prose'} ${it.error ? 'c-code-err' : ''}" tabindex="0">${marks(it.text)}</pre>` : '');
  const itemBody = (it) => `${textBox(it)}${calls(it)}${truncLine(it)}${sanLine(it)}`;
  const metaOf = (it) => [it.kind === 'model.input' ? `#${it.seq}` : '', C.bytes(it.stored), redWord(it)].filter(Boolean).join(' · ');

  // ---------------------------------------------------------------- A1: role blocks
  const blockA1 = (it) => `<article class="c-item c-blk ${it.error ? 'is-err' : ''}" aria-label="${e(label(it))}${it.tool ? ' ' + e(it.tool) : ''}">
      <header class="c-blk-h"><span class="c-role">${e(label(it))}</span>${it.tool ? `<span class="mono c-tool trunc">${e(it.tool)}</span>` : ''}${it.error ? C.pill('error', 'Error') : ''}<span class="c-blk-meta small muted">${metaOf(it)}</span></header>
      ${itemBody(it)}</article>`;
  // ---------------------------------------------------------------- A2: one row per item, expands in place
  // the row preview: the start of the text with whitespace collapsed (JSON's first line alone is just "{")
  const firstLine = (it) => { const t = (it.text || '').replace(/\s+/g, ' ').trim().slice(0, 200); if (t) return t; if (it.toolCalls) return 'calls ' + it.toolCalls.map((c) => c.name).join(', '); return ''; };
  const rowA2 = (it, key) => {
    const open = expanded.has(key) || expanded.has('*');
    return `<li class="c-item c-row ${it.error ? 'is-err' : ''}"><button type="button" class="c-row-btn" aria-expanded="${open}" aria-controls="cr-${key}" data-action="c-row" data-key="${key}">${C.icon(open ? 'down' : 'right', 12)}<span class="c-row-kind">${e(label(it))}</span><span class="c-row-prev trunc">${it.tool ? `<span class="mono">${e(it.tool)}</span> ` : ''}${marks(firstLine(it))}</span><span class="c-row-meta">${it.error ? C.pill('error', 'Error') : ''}${it.truncated ? C.pill('warn', 'Cut') : ''}${it.redSdk + it.redConsole ? `<span class="c-row-red">${redWord(it)}</span>` : ''}${it.sanitized ? `<span class="c-row-red" title="characters that could not be stored as sent show as \uFFFD">${it.sanitized} replaced</span>` : ''}<span class="small muted">${C.bytes(it.stored)}</span></span></button><div class="c-row-body" id="cr-${key}" ${open ? '' : 'hidden'}>${it.kind === 'model.input' ? `<p class="small muted">Position #${it.seq} in the list sent to the model</p>` : ''}${itemBody(it)}</div></li>`;
  };

  // ---------------------------------------------------------------- the Content tab
  const contentState = (s) => {
    const x = st(); const del = deleted.get(s.run_id) || deleted.get('session:' + s.session_id);
    if (x === 'c-loading') return { k: 'loading' };
    if (x === 'c-error') return { k: 'error' };
    if (x === 'c-deleted' || del) return { k: 'deleted', by: del ? del.by : 'Ana Lima', at: del ? del.at : '2026-12-18T09:31:00Z', session: del ? del.session : false };
    if (x === 'c-expired') return { k: 'expired' };
    if (x === 'c-off') return { k: 'off' }; // a span from before content was turned on, project off
    const items = x === 'c-history' && s.kind === 'model' ? HIST : x === 'c-more' && s.kind === 'model' ? (moreLoaded ? MORE : MORE.slice(0, 200)) : (CONTENT.get(s.span_id) || {}).items;
    if (items && items.length && x !== 'c-none') return { k: 'shown', items, prefix: x === 'normal' || x === 'c-kept' || !x.startsWith('c-') ? (CONTENT.get(s.span_id) || {}).prefix : null, more: x === 'c-more' && !moreLoaded, off: !projOn() || x === 'c-kept' };
    if (!projOn()) return { k: 'off' };
    return { k: 'none', denied: DENIED.has(s) };
  };
  B.contentState = contentState;
  const stateBox = (icon, title, body, action = '') => `<div class="c-state" role="status">${C.icon(icon, 16)}<div><strong>${title}</strong>${body ? `<p class="muted">${body}</p>` : ''}${action ? `<div class="row-gap">${action}</div>` : ''}</div></div>`;
  const pid = () => (C.route().parts[0] === 'p' ? C.route().parts[1] : 'support-bot');
  const settingsLink = () => (C.isAdmin() ? `<a class="btn btn-secondary btn-sm" href="#/admin/projects/${pid()}?section=content">Open Run content settings</a>` : '');
  B.contentTab = (s) => {
    const cs = contentState(s);
    if (cs.k === 'loading') return `<div class="c-skel" aria-busy="true" aria-label="Loading content">${C.skelBlock(3)}${C.skelBlock(2)}</div>`;
    if (cs.k === 'error') return C.problem({ status: 503, code: 'DB_BUSY', title: "Couldn't load this span's content", detail: 'The database is busy; retry shortly.', fix: 'The rest of the trace still works.', retryAfter: 2, requestId: 'req-c0n7e1' });
    if (cs.k === 'off') return stateBox('info', 'Content capture is off for this project', `Nothing from this span's messages or tool calls is stored. Two switches turn it on: the app passes <span class="mono">content: true</span> to <span class="mono">consoleExporter</span>, and ${C.isAdmin() ? 'you turn on' : 'an admin turns on'} Run content for the project.`, settingsLink());
    if (cs.k === 'none') return stateBox('info', 'Nothing was captured for this span', cs.denied ? 'An interceptor denied this call (outbound-mail-guard). Denied calls are not captured; the reason is on the Details tab.' : 'The app may not pass <span class="mono">content: true</span>, the call may have been denied, or the tool ran inside the claude-cli provider.');
    if (cs.k === 'expired') return stateBox('info', 'Deleted by retention', `This project keeps content ${CONTENT_DAYS} days and run details 365 days, so the span is still here and its content is not.`, settingsLink());
    if (cs.k === 'deleted') return stateBox('info', `Deleted by ${e(cs.by)} on ${C.abs(cs.at)}`, `The content of this ${cs.session ? "run's session" : 'run'} was deleted. Content the app sends again for it is refused.`);
    const items = cs.items; const inputs = items.filter((i) => i.kind === 'model.input'); const outs = items.filter((i) => i.kind !== 'model.input');
    const totalRed = items.reduce((a, i) => a + i.redSdk + i.redConsole, 0); const stored = items.reduce((a, i) => a + i.stored, 0);
    const v = C.v4();
    const meta = `<div class="c-meta"><span class="small muted">${items.length} item${items.length === 1 ? '' : 's'}${totalRed ? ` · ${totalRed} redacted` : ''} · ${C.bytes(stored)} stored</span><span class="row-gap">${v === 'a2' ? `<button class="btn btn-ghost btn-sm" data-action="c-expand-all">${expanded.has('*') ? 'Collapse all' : 'Expand all'}</button>` : ''}${C.isAdmin() ? `<button class="btn btn-ghost btn-sm t-danger" data-action="c-del-run" data-run="${e(s.run_id)}">Delete run content</button>` : ''}</span></div>`;
    const offNote = cs.off ? `<p class="c-prefix">${C.icon('info', 14)}<span>Content capture is now off for this project. What was stored before stays until it is ${CONTENT_DAYS} days old.</span></p>` : '';
    const prefix = cs.prefix ? `<p class="c-prefix">${C.icon('info', 14)}<span>${cs.prefix.count} earlier messages of this session were stored with another run. <a class="link" href="#/p/${pid()}/runs/${cs.prefix.runId}?span=${cs.prefix.spanId}&tab=content">Open them</a></span></p>` : '';
    const sec = (title, list, start) => (list.length ? `<h3 class="c-sec-h">${title}</h3>${v === 'a1' ? `<div class="c-list">${list.map(blockA1).join('')}</div>` : `<ul class="c-rows" role="list">${list.map((it, i) => rowA2(it, s.span_id.slice(0, 6) + '-' + (start + i))).join('')}</ul>`}` : '');
    const isTool = s.kind === 'tool';
    const body = isTool ? sec('Tool call', items, 0) : sec(`Sent to the model <span class="muted">· ${inputs.length} ${inputs.length === 1 ? 'message' : 'messages'}${cs.prefix ? ' new in this call' : ''}</span>`, inputs, 0) + sec('Reply', outs, inputs.length);
    const more = cs.more ? `<div class="c-more"><span class="small muted">Showing the first 200 items of this call.</span><button class="btn btn-secondary btn-sm" data-action="c-load-more">Load more</button></div>` : st() === 'c-more' ? '<p class="small muted c-more">End of this call\'s content.</p>' : '';
    return meta + offNote + prefix + body + more;
  };

  // ---------------------------------------------------------------- span detail: Details | Content tablist (APG)
  const baseSpanDetail = B.spanDetail;
  B.spanDetail = (s, opts = {}) => {
    if (!s) return '';
    const can = s.kind === 'model' || s.kind === 'tool';
    const tab = can && C.route().query.get('tab') === 'content' ? 'content' : 'details';
    const cs = can ? contentState(s) : null;
    const errItem = cs && cs.k === 'shown' && s.kind === 'tool' && s.status === 'error' ? cs.items.find((i) => i.kind === 'tool.result') : null;
    // 13.2-6a: a failed tool span with stored content shows the first line of its result under the code
    const html = baseSpanDetail(errItem ? { ...s, errorDetail: errItem.text.split('\n')[0].slice(0, 200) } : s, opts);
    const i = html.indexOf('<div class="tabs"'); const j = html.indexOf('<div class="detail-body">');
    if (i < 0 || j < i) throw new Error('span detail anchors moved');
    const tabBtn = (k, txt) => `<button role="tab" id="st-${k}" class="tab" aria-selected="${tab === k}" aria-controls="st-panel" tabindex="${tab === k ? 0 : -1}" data-action="span-tab" data-tab="${k}">${txt}</button>`;
    const tabs = `<div class="tabs" role="tablist" aria-label="Span">${tabBtn('details', 'Details')}${can ? tabBtn('content', 'Content') : ''}</div>`;
    let body = html.slice(j).replace('<div class="detail-body">', `<div class="detail-body" role="tabpanel" id="st-panel" aria-labelledby="st-${tab}">`);
    if (errItem && tab === 'details') body = body.replace('</p></div></div><dl class="kvs">', `</p><p class="small">First line of the stored result. <a class="link" href="${C.withQuery({ tab: 'content' })}">Content</a></p></div></div><dl class="kvs">`);
    if (tab === 'content') body = `<div class="detail-body c-body" role="tabpanel" id="st-panel" aria-labelledby="st-content">${B.contentTab(s)}</div>`;
    return html.slice(0, i) + tabs + body;
  };
  const setTab = (k) => { history.replaceState(null, '', location.pathname + location.search + C.withQuery({ tab: k === 'details' ? null : k })); C.rerender(); document.querySelector(`#st-${k}`)?.focus(); };
  C.actions['span-tab'] = (t) => setTab(t.dataset.tab);
  document.addEventListener('keydown', (ev) => {
    if (!ev.target.matches || !ev.target.matches('[role=tab][data-action=span-tab]')) return;
    const tabs = [...ev.target.closest('[role=tablist]').querySelectorAll('[role=tab]')]; const i = tabs.indexOf(ev.target);
    const to = ev.key === 'ArrowRight' ? tabs[(i + 1) % tabs.length] : ev.key === 'ArrowLeft' ? tabs[(i - 1 + tabs.length) % tabs.length] : ev.key === 'Home' ? tabs[0] : ev.key === 'End' ? tabs[tabs.length - 1] : null;
    if (to) { ev.preventDefault(); setTab(to.dataset.tab); }
  });
  C.actions['c-row'] = (t) => { const k = t.dataset.key; if (expanded.has(k)) expanded.delete(k); else expanded.add(k); C.rerender(); document.querySelector(`[data-key="${k}"]`)?.focus(); };
  C.actions['c-expand-all'] = () => { if (expanded.has('*')) expanded.clear(); else expanded.add('*'); C.rerender(); };
  C.actions['c-load-more'] = () => { moreLoaded = true; C.rerender(); };

  // ================================================================== delete dialogs (run, session) and "Delete all content"
  const need = () => { if (!C.isAdmin()) { C.dialog('Not allowed', C.forbidden(), ''); return false; } return true; };
  const confirmField = (want, what) => `<div class="field"><label for="cd-in">Type <span class="mono">${e(want)}</span> to confirm</label><input id="cd-in" class="mono" data-input="cd-check" data-want="${e(want)}" autocomplete="off" spellcheck="false" aria-label="${what} id"></div>`;
  const backupLine = (what) => `<p class="small muted">Backups keep ${what} for up to ${BACKUP_DAYS} days. The audit log records who deleted it, with the counts.</p>`;
  C.actions['cd-check'] = (t) => { document.getElementById('cd-go').disabled = t.value.trim() !== t.dataset.want; };
  B.deleteRunDialog = (runId) => {
    if (!need()) return;
    const r = D.runs.find((x) => x.run_id === runId) || D.runs.find((x) => x.featured); const c = runContent(r);
    C.dialog("Delete this run's content?", `<p>Deletes the stored messages, tool arguments and results of run <span class="mono">${e(C.mid(r.run_id, 6))}</span>${c.subRuns ? ` and its ${c.subRuns} sub-runs` : ''}: <strong>${C.num(c.items)} items, ${C.bytes(c.bytes)}</strong>. The spans, tokens and cost stay.</p><p>Content the app sends again for ${c.subRuns ? 'these runs' : 'this run'} is refused.</p>${confirmField(r.run_id, 'run')}${backupLine('deleted content')}`,
      `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" id="cd-go" data-action="cd-run-ok" data-run="${e(r.run_id)}" disabled>Delete content</button>`);
  };
  C.actions['c-del-run'] = (t) => B.deleteRunDialog(t.dataset.run);
  C.actions['cd-run-ok'] = (t) => { const id = t.dataset.run; for (const rid of runSubtree(id)) deleted.set(rid, { by: ADMIN_NAME(), at: new Date(D.NOW).toISOString() }); C.closeDialog(); C.toast('Content deleted'); C.rerender(); };
  const sessionContent = (s) => { const rs = D.runs.filter((r) => r.session_id === s.session_id); const sum = rs.reduce((a, r) => { const c = runContent(r); a.items += c.items; a.bytes += c.bytes; return a; }, { items: 0, bytes: 0 }); return { ...sum, runs: rs.length + (rs.some((r) => r.featured) ? 2 : 0) }; };
  B.deleteSessionDialog = (sid) => {
    if (!need()) return;
    const s = B.sessionById(sid); const c = sessionContent(s);
    C.dialog("Delete this session's content?", `<p>Deletes the stored content of every run of session <span class="mono">${e(C.mid(s.session_id, 8))}</span>: <strong>${C.num(c.items)} items from ${c.runs} runs, ${C.bytes(c.bytes)}</strong>. The spans, tokens and cost stay.</p><p>Content the app sends again for these runs is refused. Runs of this session that start after the delete are stored as usual.</p>${confirmField(s.session_id, 'session')}${backupLine('deleted content')}`,
      `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" id="cd-go" data-action="cd-sess-ok" data-sess="${e(s.session_id)}" disabled>Delete content</button>`, { wide: true });
  };
  C.actions['c-del-sess'] = (t) => B.deleteSessionDialog(t.dataset.sess);
  C.actions['cd-sess-ok'] = (t) => { deleted.set('session:' + t.dataset.sess, { by: ADMIN_NAME(), at: new Date(D.NOW).toISOString(), session: true }); D.runs.filter((r) => r.session_id === t.dataset.sess).forEach((r) => runSubtree(r.run_id).forEach((rid) => deleted.set(rid, { by: ADMIN_NAME(), at: new Date(D.NOW).toISOString(), session: true }))); C.closeDialog(); C.toast('Content deleted'); C.rerender(); };
  B.purgeDialog = (p) => {
    if (!need()) return;
    C.dialog('Delete all run content?', `<p>Deletes every stored message, tool argument and result of <span class="mono">${e(p.id)}</span>: <strong>${C.num(PROJECT_TOTAL.items)} items from ${C.num(PROJECT_TOTAL.runs)} runs, ${C.bytes(PROJECT_TOTAL.bytes)}</strong>. Spans, cost rows, keys and the rules stay.</p><p>Content the app sends again for these runs is refused. ${projOn() ? 'Content capture stays on, so new runs are stored again; turn it off first to stop that.' : 'Content capture is off.'}</p>${confirmField(p.id, 'project')}${backupLine('this content')}`,
      `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" id="cd-go" data-action="cd-purge-ok" disabled>Delete all content</button>`, { wide: true });
  };
  C.actions['c-purge'] = (t) => B.purgeDialog(B.projectById(t.dataset.project));
  C.actions['cd-purge-ok'] = () => { D.runs.forEach((r) => runSubtree(r.run_id).forEach((rid) => deleted.set(rid, { by: ADMIN_NAME(), at: new Date(D.NOW).toISOString() }))); C.closeDialog(); C.toast('All run content deleted'); C.rerender(); };

  // ================================================================== run peek: "Run content" box; session drawer
  B.peekContentBox = (r, p) => {
    let inner;
    const del = deleted.get(r.run_id);
    if (del) inner = `<p class="muted small">Deleted by ${e(del.by)} on ${C.abs(del.at)}.</p>`;
    else if (!projOn()) inner = `<p class="muted small">Content capture is off for this project.${C.isAdmin() ? ` <a class="link" href="#/admin/projects/${e(p)}?section=content">Run content settings</a>` : ''}</p>`;
    else {
      const c = runContent(r);
      inner = `<dl class="kvs"><div class="kv"><dt>Stored</dt><dd>${C.num(c.items)} items · ${C.bytes(c.bytes)}${c.subRuns ? ` <span class="muted small">incl. ${c.subRuns} sub-runs</span>` : ''}</dd></div><div class="kv"><dt>Redacted</dt><dd>${c.red} values</dd></div><div class="kv"><dt>Kept until</dt><dd>${C.abs(new Date(Date.parse(r.started_at) + CONTENT_DAYS * D.DAY).toISOString()).slice(0, 10)} <span class="muted small">(${CONTENT_DAYS} days)</span></dd></div></dl>${C.isAdmin() ? `<div class="row-gap c-box-act"><button class="btn btn-secondary btn-sm t-danger" data-action="c-del-run" data-run="${e(r.run_id)}">Delete content</button></div>` : ''}`;
    }
    return `<section class="c-box" aria-labelledby="pk-c"><h3 class="h-sec a-mt" id="pk-c">Run content</h3>${inner}</section>`;
  };
  B.sessionContentBox = (s) => {
    const del = deleted.get('session:' + s.session_id); const c = sessionContent(s);
    const inner = del ? `<p class="muted small">Deleted by ${e(del.by)} on ${C.abs(del.at)}.</p>` : !projOn() ? '<p class="muted small">Content capture is off for this project.</p>' : `<p class="small">${C.num(c.items)} items from ${c.runs} runs · ${C.bytes(c.bytes)}</p>${C.isAdmin() ? `<div class="row-gap c-box-act"><button class="btn btn-secondary btn-sm t-danger" data-action="c-del-sess" data-sess="${e(s.session_id)}">Delete content</button></div>` : ''}`;
    return `<section class="c-box" aria-labelledby="ss-c"><h3 class="h-sec a-mt" id="ss-c">Run content</h3>${inner}</section>`;
  };

  // ================================================================== project page: "Run content" section
  B.laterProjectBits = () => (C.showLater() ? `<div class="later-box"><div><strong>OTLP endpoint and serve keys</strong> ${C.pill('later', 'Later · G8')}<p class="muted small"><span class="mono">${D.publicUrl}/otlp</span> for apps not built on Steward; keys with scope <span class="mono">serve</span> (phase 9).</p></div></div>` : '');
  const baseDanger = B.dangerZone;
  B.dangerZone = (p) => (C.isAdmin() ? `<div class="danger-zone dz-list"><div class="dz-row"><div><strong>Delete all run content</strong><p class="muted small">${C.num(PROJECT_TOTAL.items)} items from ${C.num(PROJECT_TOTAL.runs)} runs, ${C.bytes(PROJECT_TOTAL.bytes)}. Spans, cost rows and keys stay; content sent again for these runs is refused.</p></div><button class="btn btn-danger" data-action="c-purge" data-project="${e(p.id)}">Delete all content</button></div><div class="dz-row">${baseDanger(p).replace(/^<div class="danger-zone">/, '').replace(/<\/div>$/, '')}</div></div>` : '');
  const switchRow = () => {
    const on = projOn(); const dis = C.isAdmin() ? '' : 'disabled';
    return `<div class="rc-switch"><div class="rc-switch-t"><span class="rc-switch-l" id="rc-sw-l">Store run content</span><p class="muted small" id="rc-sw-d">Model messages and replies, tool arguments and results, from apps that also pass <span class="mono">content: true</span>. Off by default.</p></div><span class="rc-switch-c"><button type="button" role="switch" class="switch" aria-checked="${on}" aria-labelledby="rc-sw-l" aria-describedby="rc-sw-d" data-action="rc-switch" ${dis}><span class="switch-knob"></span></button><span class="small">${on ? 'On' : 'Off'}</span></span></div>
      <ul class="rc-facts small"><li><strong>Redacted twice.</strong> Keys, tokens, passwords and card numbers are removed in the app and again here, then this project's rules run. Pictures are never stored.</li><li><strong>Who sees it.</strong> Every member, in a span's Content tab. Reading is not recorded.</li><li><strong>Turning it off</strong> refuses new content. What is stored stays until it is ${CONTENT_DAYS} days old or an admin deletes it.</li></ul>`;
  };
  const retentionField = (p) => {
    const err = st() === 'c-errors';
    return `<div class="field rc-ret ${err ? 'field-err' : ''}"><label for="rc-days">Keep content</label><div class="input-suffix"><input id="rc-days" type="number" min="1" max="${p.retentionSpansDays}" value="${err ? 400 : CONTENT_DAYS}" ${C.isAdmin() ? '' : 'disabled'} ${err ? 'aria-invalid="true" aria-describedby="rc-days-e"' : 'aria-describedby="rc-days-h"'}><span>days</span>${C.isAdmin() ? '<button class="btn btn-secondary" data-action="rc-days-save">Save</button>' : ''}</div>${err ? `<p class="field-msg" id="rc-days-e">${C.icon('error', 12)}<span>Content can't be kept longer than run details (${p.retentionSpansDays} days). <span class="mono">400 RETENTION_CONTENT_TOO_LONG</span></span></p>` : `<p class="field-hint" id="rc-days-h">At most as long as run details (${p.retentionSpansDays} days).</p>`}</div>`;
  };
  const failBanner = (p) => (st() === 'rule-failing' ? `<div class="callout callout-danger" role="alert">${C.icon('error', 16)}<div><strong>Rule <span class="mono">order_ref</span> timed out 38 min ago</strong><p>Content of ${COUNTS.failed + COUNTS.busy + COUNTS.budget} batches was not stored in the last 24 h: ${COUNTS.failed} timed out, ${COUNTS.busy} waited too long for a worker, ${COUNTS.budget} were over this project's redaction time. Spans, tokens and cost were stored. Fix or remove the rule; saving the rules clears this.</p><p><a class="link" href="#rc-rules" data-action="rc-goto-rules">Go to the rules</a></p></div></div>` : '');
  const ruleRows = (list) => list.map((r, i) => `<tr ${ruleEdit && ruleEdit.i === i ? 'aria-selected="true"' : ''}><td class="c-ord">${C.isAdmin() ? `<span class="rc-ord"><button class="btn btn-ghost btn-icon-sm" data-action="rc-move" data-i="${i}" data-d="-1" aria-label="Move ${e(r.name)} up" ${i === 0 ? 'disabled' : ''}>${C.icon('down', 14, 'rot180')}</button><button class="btn btn-ghost btn-icon-sm" data-action="rc-move" data-i="${i}" data-d="1" aria-label="Move ${e(r.name)} down" ${i === list.length - 1 ? 'disabled' : ''}>${C.icon('down', 14)}</button></span>` : `<span class="muted">${i + 1}</span>`}</td><td><span class="mono">${e(r.name)}</span>${r === SLOW ? ` ${C.pill('error', 'Timed out')}` : ''}</td><td class="c-pat"><span class="mono trunc" title="${e(r.pattern)}">${e(r.pattern)}</span></td><td class="small">${r.flags === 'i' ? 'ignore case' : '<span class="muted">none</span>'}</td>${C.isAdmin() ? `<td class="c-act"><span class="rc-act"><button class="btn btn-ghost btn-sm" data-action="rc-edit" data-i="${i}">Edit</button><button class="btn btn-ghost btn-sm t-danger" data-action="rc-remove" data-i="${i}">Remove</button></span></td>` : ''}</tr>`).join('');
  const ruleForm = (r, err, inDialog) => {
    const tooSlow = err === 'RULE_TOO_SLOW';
    const sample = 'Customer CN-0048-2291 asked about order #A-20931';
    const res = r.name === 'customer_no' || !r.name ? 'Customer [REDACTED:rule:customer_no] asked about order #A-20931' : r.name === 'internal_host' ? sample : 'Customer CN-0048-2291 asked about order [REDACTED:rule:order_ref]';
    return `<form id="rc-form" class="rc-form" data-submit="rc-save" novalidate ${inDialog ? '' : `aria-label="${r.name ? 'Edit rule ' + e(r.name) : 'New rule'}"`}>
      ${inDialog ? '' : `<h3 class="c-sec-h">${r.name && ruleEdit && ruleEdit.i !== 'new' ? `Edit rule <span class="mono">${e(r.name)}</span>` : 'New rule'}</h3>`}
      <div class="rc-form-grid">
        <div class="field"><label for="rf-name">Name</label><input id="rf-name" class="mono" value="${e(r.name)}" aria-describedby="rf-name-h"><p class="field-hint" id="rf-name-h">Shows in the text as <span class="mono">[REDACTED:rule:${e(r.name || 'name')}]</span>.</p></div>
        <div class="field"><label for="rf-flags">Flags</label><span class="select-wrap"><select id="rf-flags"><option value="" ${r.flags ? '' : 'selected'}>none</option><option value="i" ${r.flags === 'i' ? 'selected' : ''}>ignore case</option></select>${C.icon('down', 14, 'select-chev')}</span></div>
        <div class="field rf-pat ${tooSlow ? 'field-err' : ''}"><label for="rf-pat">Pattern (JavaScript regular expression)</label><input id="rf-pat" class="mono" value="${e(r.pattern)}" ${tooSlow ? 'aria-invalid="true" aria-describedby="rf-pat-e"' : 'aria-describedby="rf-pat-h"'}>${tooSlow ? `<p class="field-msg" id="rf-pat-e">${C.icon('error', 12)}<span>This pattern took longer than 200 ms on the self-test. Avoid nested repeats such as <span class="mono">(\\w+\\s?)+</span>. <span class="mono">400 RULE_TOO_SLOW</span></span></p>` : `<p class="field-hint" id="rf-pat-h">Up to 512 characters. A pattern that matches empty text is refused.</p>`}</div>
        <div class="field rf-test"><label for="rf-sample">Try it on sample text</label><textarea id="rf-sample" rows="2" aria-describedby="rf-res">${e(sample)}</textarea><p class="rf-res small" id="rf-res" aria-live="polite">${tooSlow ? '<span class="muted">Not tested: the pattern was refused.</span>' : `Result: <span class="mono">${marks(res)}</span>`}</p><div class="row-gap"><button type="button" class="btn btn-secondary btn-sm" data-action="rc-test">Test</button><span class="small muted">The sample is not stored.</span></div></div>
      </div>
      ${inDialog ? '' : `<div class="row-gap"><button class="btn btn-primary" type="submit">Save rule</button><button type="button" class="btn btn-ghost" data-action="rc-cancel">Cancel</button></div>`}
    </form>`;
  };
  const rulesBlock = (p) => {
    const list = rules(); const v = C.v4(); const admin = C.isAdmin();
    const editing = v === 'a1' && admin && (ruleEdit || st() === 'c-errors');
    const cur = st() === 'c-errors' && !ruleEdit ? { r: SLOW, err: 'RULE_TOO_SLOW' } : ruleEdit ? { r: ruleEdit.i === 'new' ? { name: '', pattern: '', flags: '' } : list[ruleEdit.i], err: null } : null;
    const table = `<div class="table-wrap"><table class="tbl tbl-rules"><thead><tr><th scope="col"><span class="sr">Order</span>#</th><th scope="col">Name</th><th scope="col">Pattern</th><th scope="col">Flags</th>${admin ? '<th scope="col"><span class="sr">Actions</span></th>' : ''}</tr></thead><tbody>${ruleRows(list)}</tbody></table></div>`;
    return `<div class="rc-sub" id="rc-rules"><div class="rc-sub-h"><h3 class="c-sec-h">Redaction rules <span class="muted">· ${list.length} of 50, run in this order</span></h3>${admin && !editing ? `<button class="btn btn-secondary btn-sm" data-action="rc-add">${C.icon('plus', 14)}Add rule</button>` : ''}</div>
      <div class="callout callout-warning rc-note">${C.icon('warn', 16)}<div><strong>Never put a real secret in a rule.</strong><p>Rules are visible to members and kept in the audit log.</p></div></div>
      <p class="small muted rc-builtin">Always on, before these rules: API keys, bearer and basic credentials, private keys, JWTs, password-style assignments, card numbers.</p>
      ${table}${editing && cur ? `<div class="rc-inline">${ruleForm(cur.r, cur.err, false)}</div>` : ''}</div>`;
  };
  const snippet = (p) => `<div class="rc-sub"><h3 class="c-sec-h">Turn it on in the app</h3><p class="small muted">Both switches are needed: this one, and <span class="mono">content: true</span> in the app. Until the Console answers that content is on, the app sends none.</p><pre class="code"><code>const exporter = consoleExporter({
  url: '${D.publicUrl}/v1/events',
  key: process.env.STEWARD_CONSOLE_KEY,
  content: true,
});
createTelemetry({
  projectId: '${e(p.id)}',
  observers: [exporter.observe],
  interceptors: [...yourInterceptors, ...exporter.interceptors],
});</code></pre></div>`;
  B.projectContentSection = (p) => {
    if (['loading', 'error'].includes(st())) return '';
    return `<section class="a-sec rc" id="run-content" aria-labelledby="rc-h"><h2 class="h-sec" id="rc-h">Run content</h2>${failBanner(p)}<div class="rc-card">${switchRow()}${retentionField(p)}</div>${rulesBlock(p)}${snippet(p)}</section>`;
  };
  // switch with a confirm (13.5: "the switch saved without the confirm the sketch draws")
  C.actions['rc-switch'] = () => {
    if (!need()) return; const on = projOn();
    if (!on) C.dialog('Store run content for this project?', `<p>Apps that pass <span class="mono">content: true</span> start sending model messages, tool arguments and results with their next call. They are redacted in the app and again here, kept ${CONTENT_DAYS} days, and every member can read them.</p><p class="small muted">The change is recorded in the audit log.</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="rc-switch-ok" data-to="on">Turn on</button>`);
    else C.dialog('Stop storing run content?', `<p>New content from this project's apps is refused from now on, and apps stop sending it after their next batch. The ${C.num(PROJECT_TOTAL.items)} items already stored stay until they are ${CONTENT_DAYS} days old; delete them in the danger zone below if they must go now.</p><p class="small muted">The change is recorded in the audit log.</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" data-action="rc-switch-ok" data-to="off">Turn off</button>`);
  };
  C.actions['rc-switch-ok'] = (t) => { contentOn = t.dataset.to === 'on'; if (contentOn && st() === 'c-switch-off') C.setMock('state', 'normal'); C.closeDialog(); C.toast(contentOn ? 'Run content is on' : 'Run content is off'); C.rerender(); };
  C.actions['rc-days-save'] = () => C.toast('Saved. The change is in the audit log.');
  C.actions['rc-goto-rules'] = () => document.getElementById('rc-rules')?.scrollIntoView({ block: 'start' });
  C.actions['rc-add'] = () => { if (C.v4() === 'a2') return ruleDialog({ name: '', pattern: '', flags: '' }, null, 'new'); ruleEdit = { i: 'new' }; C.rerender(); document.getElementById('rf-name')?.focus(); };
  C.actions['rc-edit'] = (t) => { const i = Number(t.dataset.i); if (C.v4() === 'a2') return ruleDialog(rules()[i], null, i); ruleEdit = { i }; C.rerender(); document.getElementById('rf-pat')?.focus(); };
  C.actions['rc-cancel'] = () => { ruleEdit = null; if (st() === 'c-errors') C.setMock('state', 'normal'); else C.rerender(); };
  C.actions['rc-save'] = () => { ruleEdit = null; C.closeDialog(); C.toast('Rules saved. The change is in the audit log.'); if (st() === 'c-errors' || st() === 'rule-failing') C.setMock('state', 'normal'); else C.rerender(); };
  C.actions['rc-test'] = () => C.toast('Tested on the sample (not stored)');
  C.actions['rc-move'] = (t) => { const i = Number(t.dataset.i), d = Number(t.dataset.d); const l = RULES; if (i + d < 0 || i + d >= l.length) return; [l[i], l[i + d]] = [l[i + d], l[i]]; C.toast('Rules saved. The change is in the audit log.'); C.rerender(); };
  C.actions['rc-remove'] = (t) => { const r = rules()[Number(t.dataset.i)]; C.dialog('Remove this rule?', `<p>Rule <span class="mono">${e(r.name)}</span> stops redacting content that arrives from now on. Content stored before keeps its <span class="mono">[REDACTED:rule:${e(r.name)}]</span> markers.</p>`, `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-danger" data-action="rc-remove-ok">Remove rule</button>`); };
  C.actions['rc-remove-ok'] = () => { C.closeDialog(); C.toast('Rule removed. The change is in the audit log.'); };
  const ruleDialog = (r, err, i) => C.dialog(i === 'new' ? 'Add redaction rule' : 'Edit redaction rule', ruleForm(r, err, true), `<button class="btn btn-ghost" data-action="close-dialog">Cancel</button><button class="btn btn-primary" type="submit" form="rc-form">Save rule</button>`, { wide: true });

  // ================================================================== System page (OD1) + key health
  B.systemExtraBanners = (sst) => (sst === 'redaction-limited' ? [['warning', 'Redaction is limited for project support-bot: rule order_ref timed out.', `Content of ${COUNTS.failed + COUNTS.busy + COUNTS.budget} batches was not stored in the last 24 h (${COUNTS.failed} timed out, ${COUNTS.busy} waited too long, ${COUNTS.budget} over its redaction time). Spans and cost were stored. Other projects are not affected.`, '<a class="link" href="#/admin/projects/support-bot?state=rule-failing">Open the project\'s rules</a>']] : []);
  B.keyHealthExtraHead = () => '<th scope="col" class="num" title="content items refused in the last 24 h">Content refused (24 h)</th>';
  B.keyHealthExtraCell = (k) => { const on = k.projectId === 'support-bot'; const n = on && k.label === 'production' && st() === 'redaction-limited' ? 41 : 0; return `<td class="num">${!on ? '<span class="muted" title="content is off for this project">off</span>' : n ? `<span class="t-warning">${n}</span>` : 0}</td>`; };
  B.keyWarnExtra = (k) => (k.projectId === 'support-bot' && k.label === 'production' && st() === 'rule-failing' ? ['41 content items refused'] : []);

  // ================================================================== audit: the three new actions
  Object.assign(B.ACTION_WORDS, { content_deleted: 'Deleted run content', content_purged: 'Deleted all run content', redaction_rules_changed: 'Changed redaction rules' });
  B.auditSummaryExtra = (a) => {
    const d = a.detail || {};
    if (a.action === 'content_deleted') return `${C.num(d.items)} items, ${d.runIds.length} ${d.runIds.length === 1 ? 'run' : 'runs'} (${d.projectId})`;
    if (a.action === 'content_purged') return `${C.num(d.items)} items, ${C.num(d.runs)} runs (${d.projectId})`;
    if (a.action === 'redaction_rules_changed') return `${d.old.length} → ${d.new.length} rules (${d.projectId})`;
    return null;
  };
  const featuredRun = D.runs.find((r) => r.featured);
  D.audit.unshift(
    { id: '415', at: new Date(D.NOW - 9 * D.MIN).toISOString(), actorLabel: 'Ana Lima <ana@example.org>', action: 'content_deleted', targetType: 'run', targetId: D.runs[7].run_id, detail: { projectId: 'support-bot', runIds: [D.runs[7].run_id], items: 31, bytes: 54_210 } },
    { id: '414', at: new Date(D.NOW - 40 * D.MIN).toISOString(), actorLabel: 'Ben Okafor <ben@example.org>', action: 'redaction_rules_changed', targetType: 'project', targetId: 'support-bot', detail: { projectId: 'support-bot', old: [RULES[0]], new: RULES } },
    { id: '413', at: new Date(D.NOW - 3 * D.HOUR).toISOString(), actorLabel: 'Ana Lima <ana@example.org>', action: 'project_updated', targetType: 'project', targetId: 'support-bot', detail: { changes: { contentEnabled: { from: false, to: true }, retentionContentDays: { from: 30, to: 30 } } } },
  );
  D.audit.sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  void featuredRun;

  // ================================================================== sketch strip: variant switch, screens and states of this round
  C.stripExtra = (seg) => `<span class="sk-f"><span>Content</span>${seg('v4', [['a1', 'A1 transcript'], ['a2', 'A2 compact']])}</span>`;
  const RM1 = RM[0].span_id, IR = ir1.span_id;
  C.SCREENS.push(['Run content (phase 4)', [
    [`#/p/support-bot/runs/${F}?span=${RM1}&tab=content`, 'Content: model call'],
    [`#/p/support-bot/runs/${F}?span=${RM[3].span_id}&tab=content`, 'Content: typical call'],
    [`#/p/support-bot/runs/${F}?span=${IR}&tab=content`, 'Content: failed tool call'],
    [`#/p/support-bot/runs/${F}?span=${ft.span_id}&tab=content`, 'Content: cut tool result'],
    [`#/p/support-bot/runs/${F}?span=${kb1.span_id}&tab=content`, 'Content: hostile text'],
    [`#/p/support-bot/runs?run=${F}`, 'Run peek: Run content'],
    ['#/p/support-bot/sessions/conv_8f2a41d0c39e4b7aa1f3', 'Session: Run content'],
    ['#/admin/projects/support-bot', 'Project: Run content'],
    ['#/admin/system', 'System: redaction limited'],
  ]]);
  const add = (k, list) => { C.EXTRA_STATES[k] = [...(C.EXTRA_STATES[k] || []), ...list]; };
  add('trace', [['c-off', 'content: off'], ['c-kept', 'content: stored, now off'], ['c-none', 'content: none captured'], ['c-expired', 'content: expired'], ['c-deleted', 'content: deleted'], ['c-loading', 'content: loading'], ['c-error', 'content: error'], ['c-history', 'content: first call, 40 messages'], ['c-more', 'content: more than a page']]);
  add('project', [['rule-failing', 'rule timing out'], ['c-errors', 'rule + retention 400s'], ['c-switch-off', 'content off']]);
  add('system', [['redaction-limited', 'redaction limited']]);
  // dialog states open the real dialog once the page has rendered (as phase 2's "key just created")
  const openState = () => {
    const x = st(); const r = C.route();
    if (x === 'delete-run' && r.query.get('run')) setTimeout(() => B.deleteRunDialog(r.query.get('run')), 0);
    if (x === 'delete-session' && r.parts[3]) setTimeout(() => B.deleteSessionDialog(decodeURIComponent(r.parts[3])), 0);
    if (x === 'purge' && r.parts[0] === 'admin') setTimeout(() => B.purgeDialog(B.projectById(r.parts[2])), 0);
    if (x === 'switch-confirm' && r.parts[0] === 'admin') setTimeout(() => C.actions['rc-switch'](), 0);
    if (x === 'c-errors' && C.v4() === 'a2' && r.parts[0] === 'admin' && r.parts[2]) setTimeout(() => ruleDialog(SLOW, 'RULE_TOO_SLOW', 'new'), 0);
    if (r.query.get('section') === 'content') setTimeout(() => document.getElementById(x === 'c-errors' && C.v4() === 'a1' ? 'rc-form' : 'run-content')?.scrollIntoView({ block: x === 'c-errors' ? 'center' : 'start' }), 0);
  };
  add('runs', [['delete-run', 'delete content dialog']]);
  add('session', [['delete-session', 'delete content dialog']]);
  add('project', [['purge', 'delete all content dialog'], ['switch-confirm', 'switch confirm dialog']]);
  window.addEventListener('hashchange', openState);
  const setMock = C.setMock; C.setMock = (k, v) => { const reset = k === 'state' || k === 'v4'; if (reset) { ruleEdit = null; moreLoaded = false; expanded.clear(); } setMock(k, v); if (reset) openState(); };
  setTimeout(openState, 0);
  window.SKC4 = { CONTENT, HIST, spans: { RM1, IR, typical: RM[3].span_id, cut: ft.span_id, kb: kb1.span_id, kbSan: kb2.span_id, denied: se.span_id } };
})();
