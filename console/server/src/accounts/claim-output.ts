/** The first-admin claim token's dedicated writer (plan E33). It writes straight to stdout, outside pino, exactly once
 *  per new token; it is the only secret the Console ever prints. The log-scan test allows this one line by its prefix. */

export const CLAIM_PREFIX = 'STEWARD CONSOLE CLAIM TOKEN: ';

export type ClaimWriter = (line: string) => void;

export const stdoutClaimWriter: ClaimWriter = (line) => { process.stdout.write(line); };

export function printClaimToken(token: string, publicUrl: string, write: ClaimWriter = stdoutClaimWriter): void {
  write(`${CLAIM_PREFIX}${token} (open ${publicUrl}/setup and paste it; it works once)\n`);
}
