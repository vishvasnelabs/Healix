// Preloaded with `node --import ./src/otel-bootstrap.mjs ...` so HTTP, pg and
// fetch are instrumented before application modules are evaluated.
import { startTelemetry } from './telemetry.mjs';

try {
  const on = await startTelemetry();
  if (!on) process.env.SWARM_OTEL_INIT = '0';
  else process.env.SWARM_OTEL_INIT = '1';
} catch (e) {
  process.env.SWARM_OTEL_INIT = '0';
  process.stdout.write(JSON.stringify({ ts: new Date().toISOString(), level: 'warn', category: 'otel', msg: 'telemetry init failed: ' + String(e?.message || e) }) + '\n');
}
