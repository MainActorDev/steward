// Probe (r3, N4): the SQLSTATE codes node-postgres reports for a missing role and a wrong password.
import { createRequire } from 'node:module';
const require = createRequire(process.cwd() + '/package.json');
const pg = require('pg');
const port = Number(process.argv[2]);
for (const [label, user, password, database] of [['role missing', 'no_such_role', 'x', 'postgres'], ['wrong password', 'postgres', 'wrong', 'postgres'], ['database missing', 'postgres', process.env.PROBE_SU_PASSWORD, 'no_such_db']]) {
  const c = new pg.Client({ host: '127.0.0.1', port, user, password, database });
  const code = await c.connect().then(() => 'connected', (e: any) => e.code);
  console.log(`${label}: SQLSTATE ${code}`);
}
