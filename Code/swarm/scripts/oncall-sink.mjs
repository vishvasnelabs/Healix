import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

// Local development stand-in for the on-call channel (stage 7.4 / 7.5).
// Production replaces this receiver with the agreed on-call webhook (open item O6).
// It records every Alertmanager delivery with an ACK timestamp so alert
// delivery can be tested end to end without embedding real chat credentials.

const PORT = Number(process.env.HEALIX_ONCALL_PORT || 3900);
const LOG = process.env.HEALIX_ONCALL_LOG || path.join(os.homedir(), '.local', 'share', 'healix-observability', 'oncall.log');
fs.mkdirSync(path.dirname(LOG), { recursive: true });
let count = 0;

const server = http.createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, received: count }));
  }
  if (req.method === 'POST' && req.url === '/oncall') {
    let raw = '';
    req.on('data', (d) => { raw += d; if (raw.length > 2 * 1024 * 1024) req.destroy(); });
    req.on('end', () => {
      let payload = null;
      try { payload = JSON.parse(raw || '{}'); } catch { payload = { parse_error: true, raw: raw.slice(0, 500) }; }
      const now = new Date().toISOString();
      const alerts = Array.isArray(payload.alerts) ? payload.alerts : [];
      const entry = {
        received_at: now, ack_at: now, receiver: payload.receiver || 'unknown',
        status: payload.status || 'firing', count: alerts.length,
        alerts: alerts.map(a => ({
          status: a.status, labels: a.labels || {}, annotations: a.annotations || {},
          startsAt: a.startsAt, endsAt: a.endsAt, fingerprint: a.fingerprint,
        })),
      };
      fs.appendFileSync(LOG, JSON.stringify(entry) + '\n');
      count += alerts.length || 1;
      process.stdout.write(JSON.stringify({ ts: now, level: 'info', category: 'oncall', msg: 'alert acknowledged', alerts: entry.count, names: alerts.map(a => a.labels?.alertname) }) + '\n');
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end(JSON.stringify({ ok: true, acknowledged: entry.count, ack_at: now }));
    });
    return;
  }
  res.writeHead(404, { 'content-type': 'text/plain' });
  res.end('not found\n');
});
server.listen(PORT, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level: 'info', category: 'oncall', msg: `on-call sink listening on 127.0.0.1:${PORT}`, log: LOG }) + '\n');
});
