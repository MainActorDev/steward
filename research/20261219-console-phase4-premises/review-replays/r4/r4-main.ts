// REVIEW MODEL: the K12 worker started the way the image starts the server (`node --import tsx …`), or plain `node`.
import { runChecks } from './r4-checks.ts';
console.log((await runChecks(process.argv[2] ?? 'main')).join('\n'));
