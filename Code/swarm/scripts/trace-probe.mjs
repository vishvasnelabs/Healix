// Emits one traced LLM gateway attempt for a given incident. Used by
// acceptance-phase7 to prove model-call spans are tagged with purpose and
// incident id. No provider is configured, so the call itself returns
// NOT_CONFIGURED and no prompt leaves the machine.
import { ask } from '../src/llm/index.mjs';
import { shutdownTelemetry } from '../src/telemetry.mjs';

const incidentId = process.argv[2] || null;
const orgId = process.argv[3] || null;
let result;
try {
  result = await ask({
    purpose: 'worker.think', agent: 'phase7-trace-probe', orgId, incidentId,
    // empty messages fail validation before any provider config is read -> no network call possible
    messages: [],
  });
} catch (e) {
  result = { ok: false, error: { code: 'PROBE_THREW', message: String(e?.message || e) } };
}
process.stdout.write(JSON.stringify({ ok: result.ok, error: result.error?.code || null }) + '\n');
await shutdownTelemetry().catch(() => {});
process.exit(0);
