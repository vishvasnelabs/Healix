// Orchestration mode · a switchable feature flag with an instant rollback.
//   workflow (default when Temporal is enabled) — start IncidentWorkflow
//   legacy                                     — synchronous runIncident path
// Legacy is the one-variable rollback: SWARM_ORCHESTRATION_MODE=legacy.

export function orchestrationMode(env = process.env) {
  const m = String(env.SWARM_ORCHESTRATION_MODE || '').toLowerCase();
  if (m === 'legacy' || m === 'workflow') return m;
  return env.SWARM_TEMPORAL === '0' ? 'legacy' : 'workflow';
}
