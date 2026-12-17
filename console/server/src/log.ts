/** Boot-time log lines, before the HTTP app (and its pino logger) exists: one JSON object per line on stdout, in
 *  pino's shape (`level` 30 = info, 40 = warn, 50 = error), so a log shipper sees one format. */

const LEVELS = { info: 30, warn: 40, error: 50 } as const;
export type BootLog = (level: keyof typeof LEVELS, msg: string, extra?: Record<string, unknown>) => void;

export function bootLogger(write: (line: string) => void = (l) => { process.stdout.write(l); }): BootLog {
  return (level, msg, extra = {}) => {
    write(`${JSON.stringify({ level: LEVELS[level], time: Date.now(), name: 'steward-console', ...extra, msg })}\n`);
  };
}
