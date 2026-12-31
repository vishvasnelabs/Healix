// Local Identity Toolkit mock for tests/acceptance only.
// Mirrors the Firebase email/password REST endpoints HEALIX calls. Never used in production.
import http from 'node:http';
import crypto from 'node:crypto';

export async function startFirebaseMock({ users = [], key = 'mock-firebase-web-key', projectId = 'mock-healix', googleEnabled = true, googleClientId = 'test-google-client-id.apps.googleusercontent.com', googleConflictEmails = [] } = {}) {
  const byEmail = new Map();
  for (const u of users) {
    const email = String(u.email || '').toLowerCase();
    if (!email) continue;
    byEmail.set(email, {
      uid: u.uid || `uid-${crypto.randomBytes(6).toString('hex')}`, email,
      password: String(u.password || ''), emailVerified: u.emailVerified !== false,
      disabled: Boolean(u.disabled), displayName: u.displayName || '',
    });
  }
  const tokens = new Map();
  const calls = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', c => { raw += c; });
    req.on('end', () => {
      let body = {}; try { body = raw ? JSON.parse(raw) : {}; } catch { /* invalid */ }
      const url = new URL(req.url, 'http://mock');
      const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
      if (url.pathname === '/tokeninfo') {
        const tok = url.searchParams.get('id_token') || url.searchParams.get('access_token') || '';
        const em = tok.startsWith('mock-google:') ? tok.slice('mock-google:'.length).toLowerCase()
          : tok.startsWith('mock-google-access:') ? tok.slice('mock-google-access:'.length).toLowerCase() : '';
        const u = em ? byEmail.get(em) : null;
        if (!u) return send(400, { error: 'invalid_token' });
        return send(200, { aud: googleClientId, sub: u.uid, email: u.email, email_verified: true, name: u.displayName });
      }
      const endpoint = (url.pathname.split('/').pop() || '').replace(/^accounts:/, '');
      calls.push({ endpoint, body: { ...body, password: body.password ? '<redacted>' : undefined, idToken: body.idToken ? '<redacted>' : undefined }, key: url.searchParams.get('key') || '' });
      if (url.searchParams.get('key') !== key) return send(400, { error: { message: 'API key not valid' } });
      if (endpoint === 'signInWithPassword') {
        const u = byEmail.get(String(body.email || '').toLowerCase());
        if (!u || u.password !== String(body.password || '')) return send(400, { error: { message: 'INVALID_LOGIN_CREDENTIALS' } });
        if (u.disabled) return send(400, { error: { message: 'USER_DISABLED' } });
        const token = `mock-id-${crypto.randomBytes(16).toString('hex')}`;
        tokens.set(token, u);
        return send(200, { idToken: token, localId: u.uid, email: u.email, expiresIn: '3600', refreshToken: 'mock-refresh' });
      }
      if (endpoint === 'signUp') {
        const email = String(body.email || '').toLowerCase();
        if (!email || !body.password) return send(400, { error: { message: 'INVALID_EMAIL' } });
        if (byEmail.has(email)) return send(400, { error: { message: 'EMAIL_EXISTS' } });
        const u = { uid: `uid-${crypto.randomBytes(6).toString('hex')}`, email, password: String(body.password), emailVerified: false, disabled: false, displayName: '' };
        byEmail.set(email, u);
        const token = `mock-id-${crypto.randomBytes(16).toString('hex')}`;
        tokens.set(token, u);
        return send(200, { idToken: token, localId: u.uid, email: u.email, expiresIn: '3600', refreshToken: 'mock-refresh' });
      }
      if (endpoint === 'update') {
        const u = tokens.get(String(body.idToken || ''));
        if (!u) return send(400, { error: { message: 'INVALID_ID_TOKEN' } });
        if (body.displayName !== undefined) u.displayName = String(body.displayName);
        return send(200, { localId: u.uid, email: u.email, displayName: u.displayName });
      }
      if (endpoint === 'signInWithIdp') {
        if (!googleEnabled) return send(400, { error: { message: 'OPERATION_NOT_ALLOWED' } });
        const params = new URLSearchParams(String(body.postBody || ''));
        const googleToken = params.get('id_token') || params.get('access_token') || '';
        const email = googleToken.startsWith('mock-google:') ? googleToken.slice('mock-google:'.length).toLowerCase()
          : googleToken.startsWith('mock-google-access:') ? googleToken.slice('mock-google-access:'.length).toLowerCase() : '';
        const u = email ? byEmail.get(email) : null;
        if (!u) return send(400, { error: { message: 'INVALID_IDP_RESPONSE' } });
        if (googleConflictEmails.includes(email)) return send(400, { error: { message: 'ACCOUNT_EXISTS_WITH_DIFFERENT_CREDENTIAL' } });
        const token = `mock-id-${crypto.randomBytes(16).toString('hex')}`;
        tokens.set(token, u);
        return send(200, { idToken: token, localId: u.uid, email: u.email, displayName: u.displayName, expiresIn: '3600', refreshToken: 'mock-refresh' });
      }
      if (endpoint === 'lookup') {
        const u = tokens.get(String(body.idToken || ''));
        if (!u) return send(400, { error: { message: 'INVALID_ID_TOKEN' } });
        return send(200, { users: [{ localId: u.uid, email: u.email, emailVerified: u.emailVerified, disabled: u.disabled, displayName: u.displayName }] });
      }
      if (endpoint === 'sendOobCode') {
        if (body.requestType === 'PASSWORD_RESET') {
          const u = byEmail.get(String(body.email || '').toLowerCase());
          if (!u) return send(400, { error: { message: 'EMAIL_NOT_FOUND' } });
          return send(200, { email: u.email });
        }
        if (body.requestType === 'VERIFY_EMAIL') {
          const u = tokens.get(String(body.idToken || ''));
          if (!u) return send(400, { error: { message: 'INVALID_ID_TOKEN' } });
          return send(200, { email: u.email });
        }
        return send(400, { error: { message: 'INVALID_REQUEST_TYPE' } });
      }
      return send(404, { error: { message: 'NOT_FOUND' } });
    });
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return {
    base: `http://127.0.0.1:${port}/v1`, tokeninfoUrl: `http://127.0.0.1:${port}/tokeninfo`, key, projectId, calls,
    close: () => new Promise(resolve => server.close(() => resolve())),
    verifyEmail: (email) => { const u = byEmail.get(String(email || '').toLowerCase()); if (u) u.emailVerified = true; },
  };
}
