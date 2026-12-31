// Firebase Authentication (email/password) gateway for the HEALIX console.
//
// Uses the same Firebase project + Identity Toolkit email/password provider as the
// Nemeets backend. HEALIX still owns its session: a successful Firebase sign-in is
// verified here and exchanged for a normal `sessions` row + HttpOnly cookie.
// No Firebase tokens or passwords are logged or returned to the browser.
//
// Configuration (environment first, then the mode-600 secrets file):
//   SWARM_FIREBASE_WEB_API_KEY   public web API key for Identity Toolkit
//   SWARM_FIREBASE_PROJECT_ID    Firebase project id (e.g. ai-voice-d5403)
//   SWARM_OPERATOR_EMAILS        comma-separated allow-list of console operators
//   SWARM_FIREBASE_AUTH_BASE     optional override (tests / local mock)
//   SWARM_FIREBASE_TIMEOUT_MS    optional provider timeout (default 8000)

import { secret } from './secrets.mjs';

const baseUrl = () => String(process.env.SWARM_FIREBASE_AUTH_BASE || 'https://identitytoolkit.googleapis.com/v1').replace(/\/+$/, '');
const timeoutMs = () => Math.max(1000, Number(process.env.SWARM_FIREBASE_TIMEOUT_MS || 8000));

export const firebaseApiKey = () => process.env.SWARM_FIREBASE_WEB_API_KEY || secret('SWARM_FIREBASE_WEB_API_KEY') || '';
export const firebaseProjectId = () => process.env.SWARM_FIREBASE_PROJECT_ID || secret('SWARM_FIREBASE_PROJECT_ID') || '';
export const firebaseOperators = () => String(process.env.SWARM_OPERATOR_EMAILS || secret('SWARM_OPERATOR_EMAILS') || '')
  .split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
export const firebaseConfigured = () => Boolean(firebaseApiKey() && firebaseProjectId() && firebaseOperators().length);
export const googleClientId = () => process.env.SWARM_GOOGLE_CLIENT_ID || secret('SWARM_GOOGLE_CLIENT_ID') || '';
export const googleSignInEnabled = () => Boolean(googleClientId());
export const operatorAllowed = (email) => firebaseOperators().includes(String(email || '').trim().toLowerCase());

export class FirebaseAuthError extends Error {
  constructor(code, message, status = 401, { providerCode = '', retryAfter = null, auditReason = '' } = {}) {
    super(message);
    this.name = 'FirebaseAuthError';
    this.code = code;
    this.status = status;
    this.providerCode = providerCode;
    this.retryAfter = retryAfter;
    this.auditReason = auditReason || code;
  }
}

const emailLooksValid = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);

async function idpRequest(endpoint, payload) {
  let res;
  try {
    res = await fetch(`${baseUrl()}/accounts:${endpoint}?key=${encodeURIComponent(firebaseApiKey())}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(timeoutMs()),
    });
  } catch (e) {
    return { ok: false, status: 503, code: 'AUTH_PROVIDER_UNAVAILABLE', data: {}, network: true };
  }
  let data = {};
  try { data = await res.json(); } catch { /* non-JSON upstream */ }
  if (res.ok) return { ok: true, status: res.status, code: '', data };
  const raw = String(data?.error?.message || '');
  const code = raw.split(/[ :]/)[0].trim();
  return { ok: false, status: res.status, code, raw, data };
}

/**
 * Verify Firebase email/password credentials and return the verified account.
 * The password is passed only to Google's Identity Toolkit; it is never logged.
 */
export async function firebaseSignIn(emailInput, password) {
  const email = String(emailInput || '').trim();
  const pass = String(password || '');
  if (!emailLooksValid(email)) throw new FirebaseAuthError('INVALID_EMAIL', 'Enter a valid email address.', 400, { auditReason: 'invalid_email' });
  if (!pass) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'empty_password' });

  const signed = await idpRequest('signInWithPassword', { email, password: pass, returnSecureToken: true });
  if (!signed.ok) {
    if (signed.status === 429 || signed.code === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
      throw new FirebaseAuthError('RATE_LIMITED', 'Too many sign-in attempts. Try again in a few minutes.', 429, { retryAfter: 60, auditReason: 'provider_rate_limited', providerCode: signed.code });
    }
    if (signed.network || signed.status >= 500) {
      throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service is temporarily unavailable. Try again shortly.', 503, { auditReason: 'provider_unavailable', providerCode: signed.code });
    }
    // Invalid login/unknown account/disabled all use one generic response to avoid enumeration.
    throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'invalid_credentials', providerCode: signed.code || 'UNKNOWN' });
  }

  const idToken = signed.data?.idToken;
  if (!idToken) throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service returned an incomplete response. Try again.', 503, { auditReason: 'missing_id_token' });

  // Verify the freshly-issued ID token with Google before trusting any claims.
  const looked = await idpRequest('lookup', { idToken });
  if (!looked.ok) {
    if (looked.network || looked.status >= 500) throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service is temporarily unavailable. Try again shortly.', 503, { auditReason: 'provider_unavailable' });
    throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'token_verification_failed' });
  }
  const user = Array.isArray(looked.data?.users) ? looked.data.users[0] : null;
  if (!user || !user.localId || !user.email) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'empty_user' });
  if (String(user.localId) !== String(signed.data.localId || '')) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'uid_mismatch' });
  if (String(user.email).toLowerCase() !== email.toLowerCase()) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'email_mismatch' });
  if (user.disabled === true) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Incorrect email or password.', 401, { auditReason: 'user_disabled' });

  if (!operatorAllowed(user.email)) {
    throw new FirebaseAuthError('NOT_AUTHORISED', 'This account is not authorised for the HEALIX console.', 403, { auditReason: 'email_not_allowed' });
  }

  if (user.emailVerified !== true) {
    // Best-effort verification email; never reveal a token or throw if the send fails.
    let verificationSent = false;
    try {
      const sent = await idpRequest('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken });
      verificationSent = Boolean(sent.ok);
    } catch { /* best-effort */ }
    throw new FirebaseAuthError('EMAIL_NOT_VERIFIED', verificationSent
      ? 'Your email address is not verified yet. We sent a verification link — verify it, then sign in again.'
      : 'Your email address is not verified yet. Verify it in Firebase, then sign in again.', 403, {
      auditReason: 'email_not_verified', providerCode: verificationSent ? 'VERIFICATION_SENT' : 'VERIFICATION_NOT_SENT',
    });
  }

  return { uid: String(user.localId), email: String(user.email).toLowerCase(), displayName: String(user.displayName || ''), emailVerified: true };
}

/** Ask Firebase to send a password-reset email. Never reveals account existence. */
export async function firebaseSendPasswordReset(emailInput) {
  const email = String(emailInput || '').trim();
  if (!emailLooksValid(email)) throw new FirebaseAuthError('INVALID_EMAIL', 'Enter a valid email address.', 400, { auditReason: 'invalid_email' });
  const sent = await idpRequest('sendOobCode', { requestType: 'PASSWORD_RESET', email });
  if (sent.ok) return { sent: true };
  if (sent.status === 429 || sent.code === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
    throw new FirebaseAuthError('RATE_LIMITED', 'Too many reset attempts. Try again in a few minutes.', 429, { retryAfter: 60, auditReason: 'provider_rate_limited', providerCode: sent.code });
  }
  if (sent.network || sent.status >= 500) {
    throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Password reset is temporarily unavailable. Try again shortly.', 503, { auditReason: 'provider_unavailable', providerCode: sent.code });
  }
  if (sent.code === 'EMAIL_NOT_FOUND') return { sent: true, hidden: true };
  if (sent.code === 'INVALID_EMAIL') throw new FirebaseAuthError('INVALID_EMAIL', 'Enter a valid email address.', 400, { auditReason: 'invalid_email' });
  // Other provider rejections are deliberately reported as the same generic success.
  return { sent: true, hidden: true };
}


/**
 * Create a Firebase email/password account for a pre-approved operator.
 * Does NOT create a HEALIX session: the account must verify its email first.
 */
export async function firebaseSignUp(nameInput, emailInput, password) {
  const email = String(emailInput || '').trim().toLowerCase();
  const pass = String(password || '');
  const displayName = String(nameInput || '').trim().slice(0, 80);
  if (!emailLooksValid(email)) throw new FirebaseAuthError('INVALID_EMAIL', 'Enter a valid email address.', 400, { auditReason: 'invalid_email' });
  if (pass.length < 8) throw new FirebaseAuthError('WEAK_PASSWORD', 'Use a password with at least 8 characters.', 400, { auditReason: 'weak_password' });
  if (!operatorAllowed(email)) {
    throw new FirebaseAuthError('NOT_AUTHORISED', 'This email is not authorised for the HEALIX console. Ask an administrator to add it to the operator allow-list.', 403, { auditReason: 'signup_email_not_allowed' });
  }
  const created = await idpRequest('signUp', { email, password: pass, returnSecureToken: true });
  if (!created.ok) {
    if (created.status === 429 || created.code === 'TOO_MANY_ATTEMPTS_TRY_LATER') {
      throw new FirebaseAuthError('RATE_LIMITED', 'Too many attempts. Try again in a few minutes.', 429, { retryAfter: 60, auditReason: 'provider_rate_limited', providerCode: created.code });
    }
    if (created.network || created.status >= 500) {
      throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Account creation is temporarily unavailable. Try again shortly.', 503, { auditReason: 'provider_unavailable', providerCode: created.code });
    }
    if (created.code === 'EMAIL_EXISTS') throw new FirebaseAuthError('ACCOUNT_EXISTS', 'An account already exists for this email. Sign in or reset your password.', 409, { auditReason: 'account_exists', providerCode: created.code });
    if (created.code === 'WEAK_PASSWORD') throw new FirebaseAuthError('WEAK_PASSWORD', 'Use a password with at least 8 characters.', 400, { auditReason: 'weak_password', providerCode: created.code });
    if (created.code === 'INVALID_EMAIL') throw new FirebaseAuthError('INVALID_EMAIL', 'Enter a valid email address.', 400, { auditReason: 'invalid_email', providerCode: created.code });
    if (created.code === 'OPERATION_NOT_ALLOWED') throw new FirebaseAuthError('SIGNUP_DISABLED', 'Email account creation is disabled for this Firebase project.', 503, { auditReason: 'signup_disabled', providerCode: created.code });
    throw new FirebaseAuthError('SIGNUP_FAILED', 'Could not create the account. Try again.', 400, { auditReason: 'signup_failed', providerCode: created.code });
  }
  const idToken = created.data?.idToken;
  const uid = created.data?.localId || '';
  if (idToken && displayName) {
    try { await idpRequest('update', { idToken, displayName, returnSecureToken: false }); } catch { /* profile name is best-effort */ }
  }
  let verificationSent = false;
  if (idToken) {
    try { const sent = await idpRequest('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken }); verificationSent = Boolean(sent.ok); } catch { /* best-effort */ }
  }
  return { uid, email, displayName, verificationSent };
}

/**
 * Sign in with a Google ID token issued for the Firebase project's Web OAuth
 * client. Exchanges the Google token with Firebase Identity Toolkit so the
 * account belongs to the same Firebase user directory, then verifies claims
 * and applies the same allow-list / email verification / session rules.
 */
export async function firebaseSignInWithGoogle(credential) {
  const idToken = String(credential?.id_token || '').trim();
  const accessToken = String(credential?.access_token || '').trim();
  if ((!idToken && !accessToken) || (idToken || accessToken).length > 4096) {
    throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_invalid_token' });
  }
  const postBody = idToken
    ? `id_token=${encodeURIComponent(idToken)}&providerId=google.com`
    : `access_token=${encodeURIComponent(accessToken)}&providerId=google.com`;
  const exchanged = await idpRequest('signInWithIdp', {
    postBody,
    requestUri: String(process.env.SWARM_PUBLIC_URL || 'https://healix.localhost:8443'),
    returnSecureToken: true,
  });
  if (!exchanged.ok) {
    if (exchanged.status === 429) throw new FirebaseAuthError('RATE_LIMITED', 'Too many sign-in attempts. Try again in a few minutes.', 429, { retryAfter: 60, auditReason: 'provider_rate_limited', providerCode: exchanged.code });
    if (exchanged.network || exchanged.status >= 500) throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service is temporarily unavailable. Try again shortly.', 503, { auditReason: 'provider_unavailable', providerCode: exchanged.code });
    if (exchanged.code === 'OPERATION_NOT_ALLOWED') throw new FirebaseAuthError('GOOGLE_NOT_CONFIGURED', 'Google sign-in is not enabled for this Firebase project.', 503, { auditReason: 'google_not_enabled', providerCode: exchanged.code });
    if (/ACCOUNT_EXISTS|FEDERATED_USER_ID_ALREADY_LINKED/i.test(exchanged.code || '') || /ACCOUNT_EXISTS|FEDERATED_USER_ID_ALREADY_LINKED/i.test(exchanged.raw || '')) {
      // The Firebase account already has the Email/Password provider (or a different
      // credential) for this verified Google email. Verify the Google token directly
      // with Google tokeninfo and allow the same verified operator into HEALIX.
      return verifyGoogleDirect({ idToken, accessToken });
    }
    throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_exchange_failed', providerCode: exchanged.code || 'UNKNOWN' });
  }
  const fbIdToken = exchanged.data?.idToken;
  if (!fbIdToken) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_missing_id_token' });
  const looked = await idpRequest('lookup', { idToken: fbIdToken });
  if (!looked.ok) {
    if (looked.network || looked.status >= 500) throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Sign-in service is temporarily unavailable. Try again shortly.', 503, { auditReason: 'provider_unavailable' });
    throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_lookup_failed' });
  }
  const user = Array.isArray(looked.data?.users) ? looked.data.users[0] : null;
  if (!user || !user.localId || !user.email) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_empty_user' });
  if (String(user.localId) !== String(exchanged.data?.localId || '')) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_uid_mismatch' });
  if (user.disabled === true) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'user_disabled' });
  if (!operatorAllowed(user.email)) throw new FirebaseAuthError('NOT_AUTHORISED', 'This account is not authorised for the HEALIX console.', 403, { auditReason: 'google_email_not_allowed' });
  if (user.emailVerified !== true) {
    let verificationSent = false;
    try { const sent = await idpRequest('sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: fbIdToken }); verificationSent = Boolean(sent.ok); } catch { /* best-effort */ }
    throw new FirebaseAuthError('EMAIL_NOT_VERIFIED', verificationSent
      ? 'Your email address is not verified yet. We sent a verification link — verify it, then sign in again.'
      : 'Your email address is not verified yet. Verify it in Firebase, then sign in again.', 403, { auditReason: 'email_not_verified', providerCode: verificationSent ? 'VERIFICATION_SENT' : 'VERIFICATION_NOT_SENT' });
  }
  return { uid: String(user.localId), email: String(user.email).toLowerCase(), displayName: String(user.displayName || exchanged.data?.displayName || ''), emailVerified: true };
}


// Verify a Google credential directly with Google tokeninfo. Used only when the
// Firebase account already exists with another provider (e.g. Email/Password)
// and Firebase refuses the implicit Google sign-in with ACCOUNT_EXISTS_*.
async function verifyGoogleDirect({ idToken, accessToken }) {
  const base = String(process.env.SWARM_GOOGLE_TOKENINFO_URL || 'https://oauth2.googleapis.com/tokeninfo');
  const qs = idToken ? `id_token=${encodeURIComponent(idToken)}` : `access_token=${encodeURIComponent(accessToken)}`;
  let res;
  try {
    res = await fetch(`${base}?${qs}`, { signal: AbortSignal.timeout(timeoutMs()) });
  } catch {
    throw new FirebaseAuthError('AUTH_PROVIDER_UNAVAILABLE', 'Google sign-in is temporarily unavailable. Try again shortly.', 503, { auditReason: 'google_tokeninfo_unavailable' });
  }
  if (!res.ok) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_tokeninfo_rejected' });
  let data = {};
  try { data = await res.json(); } catch { /* invalid JSON */ }
  const email = String(data.email || '').trim().toLowerCase();
  if (!email) throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_tokeninfo_no_email' });
  const expectedClient = googleClientId();
  const aud = String(data.aud || '');
  const azp = String(data.azp || '');
  if (!expectedClient || (aud !== expectedClient && azp !== expectedClient)) {
    throw new FirebaseAuthError('INVALID_CREDENTIALS', 'Google sign-in failed. Try again.', 401, { auditReason: 'google_audience_mismatch' });
  }
  if (data.email_verified !== true && data.email_verified !== 'true') {
    throw new FirebaseAuthError('EMAIL_NOT_VERIFIED', 'Your Google email address is not verified.', 403, { auditReason: 'google_email_unverified' });
  }
  if (!operatorAllowed(email)) {
    throw new FirebaseAuthError('NOT_AUTHORISED', 'This account is not authorised for the HEALIX console.', 403, { auditReason: 'google_email_not_allowed' });
  }
  return { uid: String(data.sub || data.user_id || `google:${email}`), email, displayName: String(data.name || ''), emailVerified: true, direct: true };
}
