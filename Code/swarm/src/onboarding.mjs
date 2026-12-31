// Onboarding · adopting a subject is a form, not a project.
// Validation happens before anything is watched: a bad manifest produces
// confident nonsense downstream, and that is expensive to debug.

import { q } from './db.mjs';

const TIERS = ['T0', 'T1', 'T2'];
const URL_RE = /^https?:\/\/[^\s]+$/i;
const SLUG_RE = /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/;

export function validate(input) {
  const errors = [];
  const s = input || {};

  if (!SLUG_RE.test(String(s.slug || ''))) errors.push('slug must be 3–40 characters, lowercase letters, digits and hyphens');
  if (!String(s.name || '').trim()) errors.push('name is required');
  if (!URL_RE.test(String(s.health_url || ''))) errors.push('health_url must be an http(s) URL');
  if (s.tier && !TIERS.includes(s.tier)) errors.push(`tier must be one of ${TIERS.join(', ')}`);

  const checks = Array.isArray(s.checks) ? s.checks : [];
  for (const [i, c] of checks.entries()) {
    if (!URL_RE.test(String(c.url || ''))) errors.push(`check ${i + 1}: url must be an http(s) URL`);
    if (c.expect_status != null && (Number(c.expect_status) < 100 || Number(c.expect_status) > 599))
      errors.push(`check ${i + 1}: expect_status must be a valid HTTP status`);
    if (c.latency_ms != null && Number(c.latency_ms) < 50)
      errors.push(`check ${i + 1}: latency_ms below 50 is not a meaningful budget`);
    if (c.headers != null && (typeof c.headers !== 'object' || Array.isArray(c.headers)))
      errors.push(`check ${i + 1}: headers must be an object`);
  }

  if (s.deploy) {
    for (const k of ['target_dir', 'unit', 'health']) if (!s.deploy[k]) errors.push(`deploy.${k} is required`);
    if (s.deploy.health && !URL_RE.test(s.deploy.health)) errors.push('deploy.health must be an http(s) URL');
    if (s.deploy.replay && !Array.isArray(s.deploy.replay)) errors.push('deploy.replay must be an array of paths');
  }

  if (s.repo && !/^[\w.-]+\/[\w.-]+$/.test(s.repo)) errors.push('repo must be owner/name');
  if (s.forbidden_paths && !Array.isArray(s.forbidden_paths)) errors.push('forbidden_paths must be an array');

  return { ok: errors.length === 0, errors };
}

export async function createSubject(orgId, input) {
  const v = validate(input);
  if (!v.ok) return { ok: false, errors: v.errors };

  const dupe = (await q('select id from subjects where slug=$1', [input.slug])).rows[0];
  if (dupe) return { ok: false, errors: [`slug "${input.slug}" is already watched`] };

  const checks = Array.isArray(input.checks) && input.checks.length
    ? input.checks.map(c => ({ label: c.label, url: c.url, expect_status: c.expect_status,
                               marker: c.marker ?? null, latency_ms: c.latency_ms,
                               headers: c.headers || undefined, timeout_ms: c.timeout_ms }))
    : null;
  const r = await q(`insert into subjects(org_id,slug,name,health_url,expect_marker,expect_status,latency_ms,
        repo,repo_path,log_source,tier,checks,deploy,forbidden_paths,test_cmds,require_tests)
      values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) returning *`,
    [orgId, input.slug, input.name, input.health_url, input.expect_marker || null,
     Number(input.expect_status || 200), Number(input.latency_ms || 3000),
     input.repo || null, input.repo_path || null, input.log_source || null,
     input.tier || 'T0', checks ? JSON.stringify(checks) : null,
     input.deploy ? JSON.stringify(input.deploy) : null,
     input.forbidden_paths ? JSON.stringify(input.forbidden_paths) : null,
     JSON.stringify(input.test_cmds || []), input.require_tests !== false]);

  return { ok: true, subject: r.rows[0], next: ['probe it once', 'index the repository if there is one', 'watch the first incident before enabling T2'] };
}
