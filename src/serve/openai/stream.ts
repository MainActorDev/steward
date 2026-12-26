/** steward serve — `stream: true` on `POST /v1/responses` (plan §6.3, probe p3): a run's events as OpenAI's Responses
 *  streaming events. Every event carries `type` and a `sequence_number` counting from 0 on its stream.
 *
 *  Order (p3, what the official client's `responses.stream()` folds into its final Response): `response.created`,
 *  `response.in_progress`; at the first text, `response.output_item.added` and `response.content_part.added`; one
 *  `response.output_text.delta` per delta; at the end, if text came, `response.output_text.done`,
 *  `response.content_part.done`, `response.output_item.done`; then one terminal event by the Response's status:
 *  `completed` → `response.completed`; `failed` → `response.failed`; `incomplete` or `cancelled` →
 *  `response.incomplete` (OpenAI has no cancelled stream event). The terminal Response is the same object `GET` and a
 *  plain create answer (the stored answer, redacted), so the folded text and the Response agree when nothing was
 *  redacted. Server-run tool calls are not output items (the client would try to run them).
 *
 *  A background stream (`background` + `stream`, and `GET /v1/responses/{id}?stream=true&starting_after=N`) is built from
 *  the run's STORED delta rows, one `output_text.delta` per row, so the numbering is the same on every read and a
 *  client resumes exactly after the last number it saw (OpenAI's `starting_after`). Rows are coalesced (at most 4 KiB or
 *  250 ms each), so a background stream's text arrives in those steps. */

import { messageItemId } from './response-object.ts';

export class ResponseEventWriter {
  private seq = 0;
  private text = '';
  private open = false;
  private ended = false;
  private readonly itemId: string;

  /** `after`: a resumed stream (`starting_after`) numbers every event as the first stream did and sends only the ones
   *  numbered above it */
  constructor(private readonly write: (type: string, data: Record<string, unknown>) => void, runId: string, private readonly after = -1) {
    this.itemId = messageItemId(runId);
  }

  private send(type: string, data: Record<string, unknown>): void {
    const n = this.seq++;
    if (n > this.after) this.write(type, { type, sequence_number: n, ...data });
  }

  /** `response` is the Response as it stands (status `in_progress`, no output) */
  start(response: Record<string, unknown>): void {
    this.send('response.created', { response });
    this.send('response.in_progress', { response });
  }

  delta(delta: string): void {
    if (this.ended || delta === '') return;
    if (!this.open) {
      this.open = true;
      this.send('response.output_item.added', { output_index: 0, item: { id: this.itemId, type: 'message', status: 'in_progress', role: 'assistant', content: [] } });
      this.send('response.content_part.added', { item_id: this.itemId, output_index: 0, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } });
    }
    this.text += delta;
    this.send('response.output_text.delta', { item_id: this.itemId, output_index: 0, content_index: 0, delta, logprobs: [] });
  }

  /** the final Response (built from the ended run's row); answers whether this call ended the stream */
  end(response: Record<string, unknown>): boolean {
    if (this.ended) return false;
    this.ended = true;
    const status = String(response['status']);
    if (this.open) {
      const part = { type: 'output_text', text: this.text, annotations: [] };
      this.send('response.output_text.done', { item_id: this.itemId, output_index: 0, content_index: 0, text: this.text, logprobs: [] });
      this.send('response.content_part.done', { item_id: this.itemId, output_index: 0, content_index: 0, part });
      this.send('response.output_item.done', { output_index: 0, item: { id: this.itemId, type: 'message', status: status === 'completed' ? 'completed' : 'incomplete', role: 'assistant', content: [part] } });
    }
    const type = status === 'completed' ? 'response.completed' : status === 'failed' ? 'response.failed' : 'response.incomplete';
    this.send(type, { response });
    return true;
  }
}
