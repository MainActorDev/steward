/** The create-version dialog's pure parts (owner pick A1, sketch agents.js:316-340; screen contract §19.7a; plan D1,
 *  D2, §13c): the form's fields from a config, the config from the form (params rows → an object in row order, which
 *  is the order the server names positions in), the checks the browser can make before sending, and the server's
 *  refusals turned into the drawn callout (title, text, code) and the field to mark. A refusal never quotes what was
 *  typed: the server names paths and classes only, and so does this. */
import { ApiProblem } from '@/api/client';
import type { AgentConfig } from '@/api/types';
import { num } from '@/format';
/** a measured size next to its limit keeps one decimal ("66.2 KB; the limit is 64 KiB", §19.7a), so it never reads as
 *  the limit itself */
const fmtBytes = (n: number): string => (n < 1000 ? `${n} B` : `${(n / 1000).toFixed(1)} KB`);

/** server `store.ts` AGENT_ID_RE and `validate.ts` VERSION_LIMITS */
export const AGENT_ID_RE = /^[a-z0-9][a-z0-9._-]{0,127}$/;
export const PROMPT_MAX_BYTES = 32_768;
export const NOTE_MAX_CHARS = 500;

export interface ParamRow { key: string; value: string }
export interface VersionForm { agentId: string; systemPrompt: string; model: string; tools: string; params: ParamRow[]; note: string }

export const utf8Bytes = (s: string): number => new TextEncoder().encode(s).length;
/** code points (D1: the server counts every character limit in code points) */
export const codePoints = (s: string): number => [...s].length;

/** the form prefilled from a version's config (params values as JSON text); one empty params row when there are none */
export function formFrom(c: AgentConfig | null, agentId = ''): VersionForm {
  const params = c ? Object.entries(c.params).map(([key, v]) => ({ key, value: JSON.stringify(v) })) : [];
  return { agentId, systemPrompt: c?.systemPrompt ?? '', model: c?.model ?? '', tools: (c?.tools ?? []).join('\n'), params: params.length ? params : [{ key: '', value: '' }], note: '' };
}

/** the named field of a refusal: `agentId`, `systemPrompt`, `model`, `tools` (line, 1-based), `param` (row, 1-based;
 *  key or value), `note`, or the whole config (`null`) */
export type FieldRef = { kind: 'agentId' | 'systemPrompt' | 'model' | 'note' } | { kind: 'tools'; line: number } | { kind: 'param'; row: number; part: 'key' | 'value' } | null;
export interface Refusal { title: string; text: string; code: string | null; fields: Exclude<FieldRef, null>[] }

export interface Built { config: AgentConfig; note: string | null; paramRows: number[]; toolLines: number[] }

const NESTED = 'A value must be a string, a number, true, false or null; nested objects are not allowed.';

/** the config the form describes, or the first thing the browser can already refuse */
export function buildConfig(f: VersionForm, o: { first: boolean; existing?: ReadonlySet<string> }): { ok: true; built: Built } | { ok: false; refusal: Refusal } {
  const local = (field: Exclude<FieldRef, null>, what: string, text: string): { ok: false; refusal: Refusal } => ({ ok: false, refusal: { title: `${what}: not valid`, text, code: null, fields: [field] } });
  if (o.first) {
    if (!AGENT_ID_RE.test(f.agentId)) return local({ kind: 'agentId' }, 'agent id', 'Use lowercase letters, digits, dot, dash or underscore, starting with a letter or digit; up to 128.');
    if (o.existing?.has(f.agentId)) return local({ kind: 'agentId' }, 'agent id', `${f.agentId} already exists. Open it and use "Create version" to add a version.`);
  }
  const toolLines: number[] = [];
  const tools: string[] = [];
  f.tools.split('\n').forEach((l, i) => { const t = l.trim(); if (t) { tools.push(t); toolLines.push(i + 1); } });
  const params: Record<string, string | number | boolean | null> = {};
  const rowOfKey = new Map<string, number>();
  for (const [i, r] of f.params.entries()) {
    if (!r.key && !r.value.trim()) continue;
    const row = i + 1;
    if (!r.key) return local({ kind: 'param', row, part: 'key' }, `params row ${row} (key)`, 'A param needs a key.');
    if (rowOfKey.has(r.key)) return local({ kind: 'param', row, part: 'key' }, `params row ${row} (key)`, `The same key is on row ${rowOfKey.get(r.key)}.`);
    let v: unknown;
    try { v = JSON.parse(r.value); } catch { return local({ kind: 'param', row, part: 'value' }, `params row ${row} (value)`, `Not valid JSON: a string needs double quotes ("en"). ${NESTED}`); }
    if (v !== null && typeof v === 'object') return local({ kind: 'param', row, part: 'value' }, `params row ${row} (value)`, NESTED);
    rowOfKey.set(r.key, row);
    params[r.key] = v as string | number | boolean | null;
  }
  // the server names a param by its index in the object's own key order (integer-like keys come first), so map back
  const paramRows = Object.keys(params).map((k) => rowOfKey.get(k)!);
  const note = f.note.trim() ? f.note : null;
  return { ok: true, built: { config: { systemPrompt: f.systemPrompt, model: f.model, tools, params }, note, paramRows, toolLines } };
}

/** a server path (`config.params[3] (key)`, `config.tools[1]`, `config.model`, `note`, `config`) as the drawn label
 *  ("params row 4 (key)") and the field it names */
export function fieldOfPath(path: string, b: Pick<Built, 'paramRows' | 'toolLines'>): { label: string | null; field: FieldRef } {
  let m = /^config\.params\[(\d+)\]( \(key\))?$/.exec(path);
  if (m) { const row = b.paramRows[Number(m[1])] ?? Number(m[1]) + 1; const part = m[2] ? 'key' : 'value'; return { label: `params row ${row} (${part})`, field: { kind: 'param', row, part } }; }
  m = /^config\.tools\[(\d+)\]$/.exec(path);
  if (m) { const line = b.toolLines[Number(m[1])] ?? Number(m[1]) + 1; return { label: `tools line ${line}`, field: { kind: 'tools', line } }; }
  if (path === 'config.tools') return { label: 'tools', field: { kind: 'tools', line: 0 } };
  if (path === 'config.params') return { label: 'params', field: null };
  if (path === 'config.systemPrompt') return { label: 'system prompt', field: { kind: 'systemPrompt' } };
  if (path === 'config.model') return { label: 'model', field: { kind: 'model' } };
  if (path === 'note') return { label: 'note', field: { kind: 'note' } };
  return { label: null, field: null };
}

const sentence = (s: string): string => { const t = s.trim(); return t ? `${t[0]!.toUpperCase()}${t.slice(1)}${/[.!?]$/.test(t) ? '' : '.'}` : ''; };
const LIMITS = { versionsPerAgent: '1,000 versions per agent', agentsPerProject: '200 agents per project', configBytesPerProject: '256 MiB of config per project' } as const;

/** a refused `POST …/versions` as the dialog draws it (§19.7a table) */
export function createRefusal(p: ApiProblem, ctx: { agentId: string; built: Pick<Built, 'paramRows' | 'toolLines'> }): Refusal | null {
  const body = p.body ?? {};
  if (p.code === 'AGENT_VERSION_SECRET') {
    // "…: config.params[3] (key) (openai_key); note (jwt)" — paths and classes only
    const list = (p.detail ?? '').split(': ').slice(1).join(': ');
    const found = [...list.matchAll(/([^;]+?) \(([a-z0-9_, ]+)\)(?:;|$)/g)].map((x) => ({ path: x[1]!.trim(), cls: x[2]!.split(', ')[0]! }));
    const first = found[0];
    const f = first ? fieldOfPath(first.path, ctx.built) : { label: null, field: null };
    const what = first && /key$/.test(first.cls) ? 'an API key' : 'a secret';
    return {
      title: `${f.label ? `${f.label}: ` : ''}secret found`,
      text: `This looks like ${what}${first ? ` (class: ${first.cls})` : ''}. The value is not shown or stored. Remove it; the app reads its own credentials.`,
      code: p.code, fields: found.map((x) => fieldOfPath(x.path, ctx.built).field).filter((x): x is Exclude<FieldRef, null> => x !== null),
    };
  }
  if (p.code === 'AGENT_VERSION_INVALID') {
    const bytesAt = typeof body['bytes'] === 'number' ? body['bytes'] : null;
    const path = typeof body['path'] === 'string' ? body['path'] : (p.detail ?? '').split(': ')[0] ?? '';
    const why = (p.detail ?? '').split(': ').slice(1).join(': ');
    const f = fieldOfPath(path, ctx.built);
    let text = sentence(why);
    if (path === 'config' && bytesAt !== null) text = `The config is ${fmtBytes(bytesAt)}; the limit is 64 KiB. The system prompt alone may be up to 32 KiB.`;
    else if (path === 'config.systemPrompt' && bytesAt !== null) text = `The system prompt is ${fmtBytes(bytesAt)}; the limit is 32 KiB.`;
    else if (path === 'config.params' && bytesAt !== null) text = `The params are ${fmtBytes(bytesAt)}; the limit is 4 KiB.`;
    else if (f.field?.kind === 'param' && f.field.part === 'value' && /string, number, boolean or null|finite number/.test(why)) text = NESTED;
    return { title: `${f.label ? `${f.label}: ` : ''}not valid`, text, code: p.code, fields: f.field ? [f.field] : [] };
  }
  if (p.code === 'AGENT_VERSION_UNCHANGED') {
    const v = typeof body['version'] === 'number' ? body['version'] : null;
    return { title: 'nothing changed', text: `Same as ${v !== null ? `v${v}` : 'the newest version'} — nothing to save. Change a field, or close the dialog.`, code: p.code, fields: [] };
  }
  if (p.code === 'AGENT_LIMIT') {
    const cap = body['cap'];
    const limit = typeof body['limit'] === 'number' ? body['limit'] : null;
    const others = (k: keyof typeof LIMITS): string => Object.entries(LIMITS).filter(([x]) => x !== k).map(([, t]) => t).join(', ');
    let text = 'A limit is reached.';
    if (cap === 'versionsPerAgent') text = `${ctx.agentId} has ${num(limit ?? 1000)} versions, the limit per agent. (The other limits: ${others('versionsPerAgent')}.)`;
    else if (cap === 'agentsPerProject') text = `This project has ${num(limit ?? 200)} agents, the limit per project. (The other limits: ${others('agentsPerProject')}.)`;
    else if (cap === 'configBytesPerProject') text = `This project holds 256 MiB of agent config, the limit per project. (The other limits: ${others('configBytesPerProject')}.)`;
    return { title: 'limit reached', text, code: p.code, fields: [] };
  }
  return null;
}
