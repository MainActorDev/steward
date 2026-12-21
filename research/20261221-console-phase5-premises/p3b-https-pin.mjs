// p3b: with a pinned `lookup`, does node:https still verify the certificate against the URL's host name?
// A local TLS server with a self-signed cert for "good.test" (generated with openssl into the probe's tmp dir by the runner).
import https from 'node:https'; import { readFileSync } from 'node:fs';
const dir = process.argv[2]; const key = readFileSync(`${dir}/key.pem`), cert = readFileSync(`${dir}/cert.pem`);
const srv = https.createServer({ key, cert }, (q, s) => s.end('ok')); await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const port = srv.address().port; const pin = (h, o, cb) => (o && o.all ? cb(null, [{ address: '127.0.0.1', family: 4 }]) : cb(null, '127.0.0.1', 4));
const go = (host) => new Promise((res) => { const q = https.request({ host, port, path: '/', method: 'POST', lookup: pin, ca: cert, timeout: 3000 }, (s) => { s.resume(); s.on('end', () => res(`HTTP ${s.statusCode}`)); }); q.on('error', (e) => res(`refused: ${e.code}`)); q.end('{}'); });
console.log('node', process.version);
console.log('1 host good.test (cert name), pinned to 127.0.0.1:', await go('good.test'));
console.log('2 host evil.test (other name), same pinned address and trusted CA:', await go('evil.test'));
srv.close();
