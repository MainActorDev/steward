/** Steward's own version, kept apart from the barrel so modules inside `src/` (the Console exporter's
 *  `sdkVersion`) can read it without importing `src/index.ts`. `test/version.test.ts` checks it against
 *  `package.json`. */
export const STEWARD_VERSION = '0.16.0';
