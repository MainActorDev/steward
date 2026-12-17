/** The logins-off Host check (E9): an `/api` request whose `Host` is not a loopback name gets 421 MISDIRECTED, so a
 *  DNS-rebinding page cannot reach an unauthenticated local Console. Loopback names: `localhost`, any `*.localhost`,
 *  an IPv4 literal in 127.0.0.0/8 and `[::1]`, each with no port or with the Console's port. `/v1` is not checked. */

export function isLoopbackHostHeader(host: string | undefined, port: number): boolean {
  if (!host) return false;
  const h = host.toLowerCase();
  let name: string;
  let p: string | undefined;
  const v6 = /^\[([0-9a-f:.]+)\](?::(\d+))?$/.exec(h);
  if (v6) { name = `[${v6[1]}]`; p = v6[2]; } else {
    const m = /^([a-z0-9.-]+)(?::(\d+))?$/.exec(h);
    if (!m) return false;
    name = m[1]!; p = m[2];
  }
  if (p !== undefined && Number(p) !== port) return false;
  if (name === 'localhost' || (name.endsWith('.localhost') && name.length > '.localhost'.length)) return true;
  if (name === '[::1]') return true;
  const v4 = /^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(name);
  return v4 !== null && v4.slice(1).every((o) => Number(o) <= 255);
}

/** the path prefix the Host check covers */
export function hostCheckApplies(url: string): boolean { return url === '/api' || url.startsWith('/api/') || url.startsWith('/api?'); }
