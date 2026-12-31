// HEALIX sign-in · Firebase email/password, Google sign-in, password reset, account creation.
// No inline scripts/styles; CSP-safe; server owns throttling, audit, provider calls and sessions.
(() => {
  const $ = (id) => document.getElementById(id);
  const loginForm = $('login-form'), signupForm = $('signup-form'), resetForm = $('reset-form');
  const loginErr = $('login-error'), loginNotice = $('login-notice');
  const signupErr = $('signup-error'), signupNotice = $('signup-notice');
  const resetErr = $('reset-error'), resetNotice = $('reset-notice');
  const email = $('email'), pass = $('password'), btn = $('login-submit');
  const forgotLink = $('forgot-link'), createLink = $('create-link');
  const resetEmail = $('reset-email'), resetBtn = $('reset-submit'), backBtn = $('back-to-login');
  const toggle = $('password-toggle');
  const signupName = $('signup-name'), signupEmail = $('signup-email');
  const signupPass = $('signup-password'), signupConfirm = $('signup-confirm');
  const signupToggle = $('signup-password-toggle'), signupBtn = $('signup-submit'), backSignup = $('back-to-login-signup');
  const googleSection = $('google-section'), googleButton = $('google-signin');
  const next = (() => {
    const raw = new URLSearchParams(location.search).get('next') || '/';
    try {
      const u = new URL(raw, location.origin);
      if (u.origin !== location.origin) return '/';
      return u.pathname + u.search + u.hash;
    } catch { return '/'; }
  })();

  const showError = (el, msg) => { el.textContent = msg; el.hidden = false; };
  const hide = (el) => { el.hidden = true; el.textContent = ''; };
  const clearForms = () => {
    [loginErr, loginNotice, signupErr, signupNotice, resetErr, resetNotice].forEach(hide);
  };
  const validEmail = (v) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  const retryMinutes = (res) => {
    const n = Number(res.headers.get('retry-after') || '');
    return Number.isFinite(n) && n > 0 ? Math.max(1, Math.ceil(n / 60)) : 0;
  };
  const retryMessage = (res, fallback) => {
    const mins = retryMinutes(res);
    return mins ? `Too many attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.` : fallback;
  };
  const setBusy = (el, busy, label) => {
    el.disabled = busy;
    if (busy) el.setAttribute('aria-busy', 'true'); else el.removeAttribute('aria-busy');
    if (label !== undefined) el.textContent = label;
  };
  const showView = (view) => {
    clearForms();
    loginForm.hidden = view !== 'login';
    signupForm.hidden = view !== 'signup';
    resetForm.hidden = view !== 'reset';
    if (view === 'login') (email.value.trim() ? pass : email).focus();
    else if (view === 'signup') (signupEmail.value.trim() ? signupPass : signupEmail).focus();
    else resetEmail.focus();
  };

  // Password show/hide
  toggle.addEventListener('click', () => {
    const showing = pass.type === 'text';
    pass.type = showing ? 'password' : 'text';
    toggle.textContent = showing ? 'Show' : 'Hide';
    toggle.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    toggle.setAttribute('aria-pressed', String(!showing));
    pass.focus();
  });
  signupToggle.addEventListener('click', () => {
    const showing = signupPass.type === 'text';
    signupPass.type = showing ? 'password' : 'text';
    signupConfirm.type = showing ? 'password' : 'text';
    signupToggle.textContent = showing ? 'Show' : 'Hide';
    signupToggle.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    signupToggle.setAttribute('aria-pressed', String(!showing));
    signupPass.focus();
  });

  // Sign in with Firebase email + password
  loginForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    hide(loginErr); hide(loginNotice);
    const emailValue = email.value.trim();
    if (!emailValue) { showError(loginErr, 'Enter your email address.'); email.focus(); return; }
    if (!validEmail(emailValue)) { showError(loginErr, 'Enter a valid email address.'); email.focus(); return; }
    if (!pass.value) { showError(loginErr, 'Enter your password.'); pass.focus(); return; }
    setBusy(btn, true, 'Signing in…');
    try {
      const r = await fetch('/api/auth/login', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email: emailValue, password: pass.value }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        let msg = 'Sign-in failed. Try again.';
        if (r.status === 429) msg = retryMessage(r, j.error || 'Too many attempts. Try again later.');
        else if (j.code === 'EMAIL_NOT_VERIFIED' || j.code === 'NOT_AUTHORISED' || j.code === 'INVALID_EMAIL') msg = j.error || msg;
        else if (r.status === 401) msg = 'Incorrect email or password.';
        else if (r.status >= 500) msg = 'Sign-in service is temporarily unavailable. Try again shortly.';
        else if (j.error) msg = j.error;
        showError(loginErr, msg);
        pass.value = ''; pass.focus();
        return;
      }
      location.href = next;
    } catch {
      showError(loginErr, 'Could not reach the server. Check your connection and try again.');
    } finally {
      setBusy(btn, false, 'Sign in');
    }
  });

  // Google sign-in (Google Identity Services OAuth token -> Firebase signInWithIdp on server)
  function loadScript(src) {
    return new Promise((resolve, reject) => {
      if (document.querySelector('script[data-google-gis]')) return resolve();
      const s = document.createElement('script');
      s.src = src;
      s.async = true;
      s.defer = true;
      s.dataset.googleGis = '1';
      s.onload = resolve;
      s.onerror = () => reject(new Error('Google sign-in script failed to load'));
      document.head.appendChild(s);
    });
  }

  async function handleGoogleCredential(credential) {
    hide(loginErr);
    googleButton.disabled = true;
    googleButton.setAttribute('aria-busy', 'true');
    try {
      const r = await fetch('/api/auth/google', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(credential),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        let msg = j.error || 'Google sign-in failed. Try again.';
        if (r.status === 429) msg = retryMessage(r, msg);
        showError(loginErr, msg);
        return;
      }
      location.href = next;
    } catch {
      showError(loginErr, 'Could not reach the server. Check your connection and try again.');
    } finally {
      googleButton.disabled = false;
      googleButton.removeAttribute('aria-busy');
    }
  }

  async function initGoogle() {
    try {
      const r = await fetch('/api/auth/config', { headers: { accept: 'application/json' } });
      if (!r.ok) return;
      const cfg = await r.json();
      if (!cfg.googleEnabled || !cfg.googleClientId) return;
      await loadScript('https://accounts.google.com/gsi/client');
      if (!window.google?.accounts?.oauth2) return;
      const tokenClient = window.google.accounts.oauth2.initTokenClient({
        client_id: cfg.googleClientId,
        scope: 'openid email profile',
        callback: (resp) => {
          if (resp && resp.access_token) handleGoogleCredential({ access_token: resp.access_token });
          else { showError(loginErr, 'Google sign-in was cancelled or did not return a token. Try again.'); googleButton.disabled = false; googleButton.removeAttribute('aria-busy'); }
        },
        error_callback: (err) => {
          googleButton.disabled = false; googleButton.removeAttribute('aria-busy');
          if (err && (err.type === 'popup_closed' || err.type === 'popup_failed_to_open')) return;
          showError(loginErr, 'Google sign-in could not start. Check that this site is an authorised origin in Firebase, then try again.');
        },
      });
      googleSection.hidden = false;
      googleButton.addEventListener('click', () => {
        hide(loginErr);
        googleButton.disabled = true; googleButton.setAttribute('aria-busy', 'true');
        try { tokenClient.requestAccessToken({ prompt: 'select_account' }); }
        catch { googleButton.disabled = false; googleButton.removeAttribute('aria-busy'); showError(loginErr, 'Google sign-in could not start. Try again.'); }
      });
    } catch { googleSection.hidden = true; }
  }

  // Create account view
  createLink.addEventListener('click', () => {
    signupEmail.value = email.value.trim();
    setBusy(signupBtn, false, 'Create account');
    hide(signupNotice);
    backSignup.textContent = 'Back to sign in';
    showView('signup');
  });
  backSignup.addEventListener('click', () => {
    if (signupEmail.value.trim() && !email.value.trim()) email.value = signupEmail.value.trim();
    showView('login');
  });

  signupForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    hide(signupErr); hide(signupNotice);
    const nameValue = signupName.value.trim();
    const emailValue = signupEmail.value.trim();
    if (!emailValue) { showError(signupErr, 'Enter your email address.'); signupEmail.focus(); return; }
    if (!validEmail(emailValue)) { showError(signupErr, 'Enter a valid email address.'); signupEmail.focus(); return; }
    if (signupPass.value.length < 8) { showError(signupErr, 'Use a password with at least 8 characters.'); signupPass.focus(); return; }
    if (signupPass.value !== signupConfirm.value) { showError(signupErr, 'Passwords do not match.'); signupConfirm.focus(); return; }
    setBusy(signupBtn, true, 'Creating account…');
    try {
      const r = await fetch('/api/auth/register', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ name: nameValue, email: emailValue, password: signupPass.value }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) {
        let msg = 'Could not create the account. Try again.';
        if (r.status === 429) msg = retryMessage(r, j.error || 'Too many attempts. Try again later.');
        else if (j.error) msg = j.error;
        else if (r.status >= 500) msg = 'Account creation is temporarily unavailable. Try again shortly.';
        showError(signupErr, msg);
        setBusy(signupBtn, false, 'Create account');
        return;
      }
      signupNotice.textContent = j.message || 'Account created. Check your inbox for a verification link, then sign in.';
      signupNotice.hidden = false;
      signupPass.value = ''; signupConfirm.value = '';
      email.value = emailValue;
      setBusy(signupBtn, false, 'Account created');
      signupBtn.disabled = true;
      backSignup.textContent = 'Continue to sign in';
    } catch {
      showError(signupErr, 'Could not reach the server. Check your connection and try again.');
      setBusy(signupBtn, false, 'Create account');
    }
  });

  // Password reset view
  forgotLink.addEventListener('click', () => {
    resetEmail.value = email.value.trim();
    setBusy(resetBtn, false, 'Send reset link');
    showView('reset');
  });
  backBtn.addEventListener('click', () => {
    if (resetEmail.value.trim() && !email.value.trim()) email.value = resetEmail.value.trim();
    showView('login');
  });

  resetForm.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    hide(resetErr); hide(resetNotice);
    const value = resetEmail.value.trim();
    if (!value) { showError(resetErr, 'Enter your email address.'); resetEmail.focus(); return; }
    if (!validEmail(value)) { showError(resetErr, 'Enter a valid email address.'); resetEmail.focus(); return; }
    setBusy(resetBtn, true, 'Sending…');
    try {
      const r = await fetch('/api/auth/forgot-password', {
        method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({ email: value }),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) {
        resetNotice.textContent = j.message || 'If an account exists for that email, a password reset link has been sent.';
        resetNotice.hidden = false;
        resetBtn.textContent = 'Reset link requested';
      } else if (r.status === 429) {
        showError(resetErr, retryMessage(r, 'Too many reset attempts. Try again later.'));
        setBusy(resetBtn, false, 'Send reset link');
      } else {
        showError(resetErr, r.status >= 500 ? 'Password reset is temporarily unavailable. Try again shortly.' : (j.error || 'Could not send the reset email. Try again.'));
        setBusy(resetBtn, false, 'Send reset link');
      }
    } catch {
      showError(resetErr, 'Could not reach the server. Check your connection and try again.');
      setBusy(resetBtn, false, 'Send reset link');
    } finally {
      resetBtn.removeAttribute('aria-busy');
    }
  });

  initGoogle();
})();
