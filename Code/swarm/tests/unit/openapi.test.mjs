import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('OpenAPI 3 contract covers routes, auth scopes, error envelope and webhook signatures', () => {
  const spec = JSON.parse(fs.readFileSync('docs/openapi.json', 'utf8'));
  assert.equal(spec.openapi, '3.0.3');
  assert.ok(Object.keys(spec.paths).length >= 60, `paths ${Object.keys(spec.paths).length}`);
  for (const p of ['/api/health', '/ready', '/api/auth/login', '/api/auth/register', '/api/auth/google', '/api/auth/config', '/api/auth/forgot-password', '/api/incidents', '/api/thread/{id}',
    '/api/tasks', '/api/approvals/{id}/{action}', '/api/deploy', '/api/keys', '/api/hooks',
    '/api/swarm/writes', '/api/settings/llm', '/api/llm/overview', '/openapi.json']) {
    assert.ok(spec.paths[p], `path ${p}`);
  }
  assert.ok(spec.components.securitySchemes.cookieAuth);
  assert.ok(spec.components.securitySchemes.bearerAuth);
  assert.deepEqual(spec.components.schemas.Error.required, ['error']);
  assert.equal(spec.components.securitySchemes.cookieAuth.in, 'cookie');
  assert.equal(spec.components.securitySchemes.bearerAuth.scheme, 'bearer');
  assert.match(spec.info.description, /x-swarm-signature/);
  assert.match(spec.info.description, /sha256=/);
  assert.ok(spec.components.schemas.WebhookEnvelope);
  const usage = fs.readFileSync('docs/API.md', 'utf8');
  assert.match(usage, /x-swarm-signature/);
  assert.match(usage, /CSRF/i);
  assert.match(usage, /Error envelope/i);
});
