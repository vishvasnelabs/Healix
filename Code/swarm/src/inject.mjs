// Inject · a controllable endpoint for the drills.
// It can be healthy, wrong, slow, gone, or serving an expired certificate, on
// demand, so every failure mode is reproducible without touching a real service.

import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export const state = { mode: 'ok', delayMs: 0, hits: 0 };

function handler(req, res) {
  state.hits++;
  const send = (code, body, type = 'text/plain') => {
    res.writeHead(code, { 'content-type': type });
    res.end(body);
  };
  setTimeout(() => {
    switch (state.mode) {
      case 'ok': return send(200, 'drill-ok');
      case '500': return send(500, 'drill-error');
      case 'wrong': return send(200, 'something else entirely');
      case 'slow': return send(200, 'drill-ok');
      default: return send(200, 'drill-ok');
    }
  }, state.mode === 'slow' ? Math.max(state.delayMs, 1200) : state.delayMs);
}

export async function start(port = 3399) {
  const server = http.createServer(handler);
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return { server, port, url: `http://127.0.0.1:${port}/` };
}

export async function startTls(port = 3398) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'drill-tls-'));
  const key = path.join(dir, 'key.pem');
  const cert = path.join(dir, 'cert.pem');
  // a certificate for a name the client will never accept, so TLS verification fails
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes',
    '-keyout', key, '-out', cert, '-days', '1', '-subj', '/CN=untrusted.invalid'], { stdio: 'ignore' });
  const server = https.createServer({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) }, handler);
  await new Promise(r => server.listen(port, '127.0.0.1', r));
  return { server, port, url: `https://127.0.0.1:${port}/` };
}
