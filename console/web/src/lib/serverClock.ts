/** The server's clock as the browser last saw it: every API answer's `Date` header (whole seconds) updates the offset.
 *  Used where an answer carries no `now` of its own (the run page's waiting note, D24); a precise `now` in an answer
 *  (the approvals inbox) wins over this. Null until an answer with a readable `Date` arrived. */
let offset: number | null = null;

export function noteServerDate(header: string | null, receivedAt = Date.now()): void {
  if (!header) return;
  const t = Date.parse(header);
  if (!Number.isNaN(t)) offset = t - receivedAt;
}

/** ms to add to the browser's clock to get the server's, or null when unknown */
export const serverOffset = (): number | null => offset;

/** test seam */
export function resetServerClock(): void { offset = null; }
