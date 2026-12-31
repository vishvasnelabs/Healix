#!/usr/bin/env node
// macOS production TLS terminator: HTTPS on 8443 + HTTP->HTTPS redirect on 8080.
// Node built-in crypto only; cert/key are generated locally by make-macos-tls.sh.
import https from 'node:https';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const HOME = os.homedir();
const CERT = process.env.HEALIX_TLS_CERT || path.join(HOME, '.config/healix/tls/fullchain.pem');
const KEY = process.env.HEALIX_TLS_KEY || path.join(HOME, '.config/healix/tls/privkey.pem');
const HTTPS_PORT = Number(process.env.HEALIX_TLS_PORT || 8443);
const HTTP_PORT = Number(process.env.HEALIX_HTTP_PORT || 8080);
const UPSTREAM_HOST = process.env.HEALIX_UPSTREAM_HOST || '127.0.0.1';
const UPSTREAM_PORT = Number(process.env.HEALIX_UPSTREAM_PORT || 3300);

function proxy(req, res, secure) {
  const headers = { ...req.headers };
  const remote = req.socket.remoteAddress || '';
  headers['x-forwarded-for'] = headers['x-forwarded-for'] ? `${headers['x-forwarded-for']}, ${remote}` : remote;
  headers['x-forwarded-proto'] = secure ? 'https' : 'http';
  if (secure) headers['x-forwarded-host'] = req.headers.host || '';
  const up = http.request({ host: UPSTREAM_HOST, port: UPSTREAM_PORT, method: req.method, path: req.url, headers }, (ur) => {
    const h = { ...ur.headers };
    h['strict-transport-security'] = 'max-age=63072000; includeSubDomains';
    h['x-content-type-options'] = 'nosniff';
    h['referrer-policy'] = 'strict-origin-when-cross-origin';
    h['x-frame-options'] = 'DENY';
    res.writeHead(ur.statusCode || 502, h);
    ur.pipe(res);
  });
  up.on('error', (e) => {
    if (!res.headersSent) res.writeHead(502, { 'content-type': 'text/plain; charset=utf-8' });
    res.end(`upstream unavailable: ${e.code || e.message}`);
  });
  req.pipe(up);
}

const cert = fs.readFileSync(CERT);
const key = fs.readFileSync(KEY);
const httpsServer = https.createServer({ cert, key, minVersion: 'TLSv1.2' }, (req, res) => proxy(req, res, true));
const httpServer = http.createServer((req, res) => {
  const host = (req.headers.host || 'healix.localhost').split(':')[0];
  const target = `https://${host}:${HTTPS_PORT}${req.url || '/'}`;
  res.writeHead(301, { location: target, connection: 'close' });
  res.end();
});
httpsServer.listen(HTTPS_PORT, '127.0.0.1', () => console.log(`[healix-tls] https://127.0.0.1:${HTTPS_PORT} -> http://${UPSTREAM_HOST}:${UPSTREAM_PORT}`));
httpServer.listen(HTTP_PORT, '127.0.0.1', () => console.log(`[healix-tls] http://127.0.0.1:${HTTP_PORT} redirects to https`));
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { httpsServer.close(); httpServer.close(); setTimeout(() => process.exit(0), 200).unref(); });
