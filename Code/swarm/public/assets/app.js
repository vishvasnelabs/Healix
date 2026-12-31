// Shared shell: fetch helpers (CSRF-aware), formatting, truthful states and the
// conversation window. Every console page loads this before its page script.
let __csrfToken = null;

async function __session() {
  if (__csrfToken !== null) return __csrfToken;
  try {
    const r = await fetch('/api/session', { headers: { accept: 'application/json' } });
    const j = await r.json();
    if (j && j.authenticated) {
      __csrfToken = j.csrfToken || '';
      window.__sessionInfo = j;
      return __csrfToken;
    }
  } catch { /* network error below */ }
  __csrfToken = '';
  return '';
}

function __toLogin() {
  if (location.pathname.startsWith('/login')) return;
  const next = encodeURIComponent(location.pathname + location.search);
  location.href = `/login?next=${next}`;
}

const __httpError = (message, r) => {
  const e = new Error(message);
  e.requestId = (r && r.headers && r.headers.get('x-request-id')) || '';
  if (e.requestId) window.__lastRequestId = e.requestId;
  return e;
};
const S = {
  esc: (s) => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
  get: async (url) => {
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    if (r.status === 401) { __toLogin(); throw __httpError('authentication required', r); }
    const data = await r.json().catch(() => ({}));
    if (!r.ok) throw __httpError(data.error || `${r.status} ${url}`, r);
    return data;
  },
  request: async (method, url, payload) => {
    const csrf = await __session();
    const r = await fetch(url, {
      method,
      headers: { 'content-type': 'application/json', accept: 'application/json', 'x-csrf-token': csrf },
      body: method === 'DELETE' ? undefined : JSON.stringify(payload || {}),
    });
    if (r.status === 401) { __toLogin(); throw __httpError('authentication required', r); }
    let data = {};
    try { data = await r.json(); } catch { /* empty body */ }
    if (!r.ok) throw __httpError(data.error || `${r.status} ${url}`, r);
    return data;
  },
  post: (url, payload) => S.request('POST', url, payload),
  del: (url) => S.request('DELETE', url),
  ago: (ts) => {
    if (!ts) return '—';
    const s = Math.floor((Date.now() - new Date(ts)) / 1000);
    if (s < 60) return `${s}s ago`;
    if (s < 3600) return `${Math.floor(s/60)}m ago`;
    if (s < 86400) return `${Math.floor(s/3600)}h ago`;
    return `${Math.floor(s/86400)}d ago`;
  },
  clock: (ts) => ts ? new Date(ts).toLocaleTimeString('en-GB', { hour12: false }) : '—',
  stamp: (ts) => ts ? new Date(ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }) : '—',
  num: (n) => Number(n || 0).toLocaleString('en-US'),
  clean: (t, n = 90) => {
    const s = String(t || '')
      .replace(/[\u001b\u009b][[\]()#;?]*[0-9;]*[A-Za-z]/g, '')
      .replace(/^\s*[⨯×]\s*/, '')
      .replace(/\s+/g, ' ')
      .trim();
    return s.length > n ? s.slice(0, Math.max(0, n - 1)).trimEnd() + '…' : s;
  },
  statusBadge (st) {
    const map = { resolved:'ok', deployed:'ok', open:'bad', failed:'bad', rolled_back:'warn',
      verifying:'info', patching:'info', staged:'info', diagnosing:'info', probation:'mute',
      needs_human:'warn', blocked:'bad', rejected:'bad', expired:'warn', cancelled:'mute',
      wontfix:'mute', tests_failed:'bad' };
    return `<span class="b ${map[st] || 'mute'}"><i class="dot"></i>${S.esc(st || '—')}</span>`;
  },
  sevBadge (s) {
    const map = { high:'bad', medium:'warn', low:'mute' };
    return `<span class="b ${map[s] || 'mute'}">${S.esc(s || 'info')}</span>`;
  },
  // the conversation window: every turn exactly as the model saw and said it,
  // plus the audit metadata (model, purpose, tokens, cost, latency)
  chat (calls, { incident = false } = {}) {
    if (!calls || !calls.length) {
      return `<div class="empty">No model conversation recorded yet.<br><span class="small">Turns appear here the moment an agent calls the model.</span></div>`;
    }
    return `<div class="thread">${calls.map(c => {
      const meta = [
        c.model ? `model ${S.esc(c.model)}` : '',
        c.purpose ? `purpose ${S.esc(c.purpose)}` : '',
        c.attempt && Number(c.attempt) > 1 ? `attempt ${S.esc(c.attempt)}` : '',
        c.tokens_in != null || c.tokens_out != null ? `${S.num(c.tokens_in)} in / ${S.num(c.tokens_out)} out` : '',
        c.reasoning_tokens ? `${S.num(c.reasoning_tokens)} reasoning` : '',
        c.ms != null ? `${S.num(c.ms)} ms` : '',
        c.cost_usd ? `$${Number(c.cost_usd).toFixed(4)}` : '',
        c.outcome ? S.esc(c.outcome) : '',
      ].filter(Boolean).join(' · ');
      const head = `<div class="turn"><div class="who">
          <span class="avatar">${S.esc((c.agent || '?').slice(0,1))}</span>
          <b>${S.esc(c.agent || 'agent')}</b>
          ${incident ? '' : `<span class="dim">${S.esc(c.incident_title || '')}</span>`}
          <span class="dim" title="${S.esc(c.at || '')}">${S.ago(c.at)}</span>
          ${c.ok === false ? '<span class="b bad">failed</span>' : ''}
        </div>${meta ? `<div class="turn-meta">${meta}</div>` : ''}`;
      const prompt = c.prompt || '';
      const answer = c.response || (c.error ? `error: ${c.error}` : '(no response recorded)');
      const body = prompt.length > 700
        ? `<div class="lbl">prompt · ${S.num(prompt.length)} chars</div>
           <details><summary>show the full prompt</summary><div class="bubble prompt">${S.esc(prompt)}</div></details>`
        : `<div class="lbl">prompt</div><div class="bubble prompt">${S.esc(prompt || '(empty)')}</div>`;
      return head + body +
        `<div class="lbl">response</div><div class="bubble answer${c.ok === false ? ' err' : ''}">${S.esc(answer)}</div></div>`;
    }).join('')}</div>`;
  },
  // one row per agent turn, the ledger view
  runsTable (runs) {
    if (!runs.length) return `<div class="empty">No agent turns yet.</div>`;
    return `<table><thead><tr><th>when</th><th>agent</th><th>action</th><th>incident</th>
      <th class="num">in</th><th class="num">out</th><th class="num">ms</th></tr></thead><tbody>
      ${runs.map(r => `<tr>
        <td class="dim mono">${S.clock(r.at)}</td>
        <td>${S.esc(r.agent)}</td>
        <td class="mono dim">${S.esc(r.action)}</td>
        <td>${r.incident_id ? `<a href="/incident?id=${r.incident_id}">${S.esc((r.incident_title || '').slice(0,44))}</a>` : '<span class="dim">—</span>'}</td>
        <td class="num">${S.num(r.tokens_in)}</td><td class="num">${S.num(r.tokens_out)}</td>
        <td class="num dim">${S.num(r.ms)}</td></tr>`).join('')}
    </tbody></table>`;
  },
  // countdown text for an SLA / deadline, honest about breaches
  countdown (iso, now = Date.now()) {
    if (!iso) return '—';
    const diff = new Date(iso).getTime() - now;
    const abs = Math.abs(diff);
    const h = Math.floor(abs / 3600000), m = Math.floor((abs % 3600000) / 60000);
    const txt = abs >= 3600000 ? `${h}h ${m}m` : `${m}m`;
    return diff >= 0 ? `in ${txt}` : `overdue by ${txt}`;
  },
};
window.S = S;

window.showPageError = (err) => {
  const el = document.getElementById('page-state');
  const msg = (err && (err.message || err.error)) ? String(err.message || err.error) : 'Something went wrong while loading this page.';
  const ref = (err && err.requestId) || window.__lastRequestId || '';
  if (el) {
    el.hidden = false;
    el.className = 'page-state error';
    el.setAttribute('role', 'alert');
    el.innerHTML = `<strong>This page could not load.</strong> <span>${S.esc(msg)}</span>${ref ? ` <span class="small">Reference: <code>${S.esc(ref)}</code></span>` : ''} <button type="button" class="act" id="page-retry">Try again</button>`;
    const b = document.getElementById('page-retry');
    if (b) b.onclick = () => location.reload();
  }
};

// Console error reporting (stage 7.2 / 7.4): only a bounded count per page,
// no stack, no form values, no prompts — just page + message for the metric.
(() => {
  let sent = 0;
  const report = (message, kind) => {
    if (sent >= 3 || location.pathname.startsWith('/login')) return;
    sent += 1;
    const body = JSON.stringify({ page: location.pathname, kind, message: String(message || '').slice(0, 200) });
    __session().then(csrf => fetch('/api/console/error', {
      method: 'POST', keepalive: true,
      headers: { 'content-type': 'application/json', 'x-csrf-token': csrf || '' },
      body,
    })).catch(() => {});
  };
  window.addEventListener('error', (e) => {
    if (e && e.message) report(e.message, 'error');
  });
  window.addEventListener('unhandledrejection', (e) => {
    const r = e && e.reason;
    report((r && (r.message || r)) || 'unhandled rejection', 'promise');
  });
})();

// CSS custom properties (hue vars) cannot arrive as inline style under strict
// CSP; pages mark elements with data-hue and this observer applies the variable.
const __applyHues = () => document.querySelectorAll('[data-hue]').forEach(el => {
  if (el.dataset.hue) el.style.setProperty('--h', el.dataset.hue);
});
new MutationObserver(__applyHues).observe(document.documentElement, { childList: true, subtree: true });

// shell: current page, API-key nav, sign-out, kill-switch banner, open count
(async () => {
  const here = location.pathname === '/' ? '/' : location.pathname.replace(/\.html$/, '');
  const aside = document.querySelector('aside');
  if (aside) {
    document.querySelectorAll('aside a.navlink').forEach(a => {
      if (a.getAttribute('href') === here) { a.classList.add('on'); a.setAttribute('aria-current', 'page'); }
    });
    if (aside && !aside.querySelector('a[href="/keys"]')) {
      const keys = document.createElement('a');
      keys.href = '/keys'; keys.className = 'navlink'; keys.innerHTML = '<span>API keys</span>';
      const settings = aside.querySelector('a[href="/settings"]');
      if (settings && settings.parentNode) settings.parentNode.insertBefore(keys, settings);
      else (aside.querySelector('.sidefoot') || aside).appendChild(keys);
    }
    if (aside && !aside.querySelector('a[href="/help"]')) {
      const help = document.createElement('a');
      help.href = '/help'; help.textContent = 'Help & guide';
      const foot = aside.querySelector('.sidefoot');
      if (foot) foot.insertBefore(help, foot.firstChild);
      else aside.appendChild(help);
    }
  }
  // keyboard skip link
  if (!document.querySelector('.skip-link')) {
    const a = document.createElement('a');
    a.href = '#main-content'; a.className = 'skip-link'; a.textContent = 'Skip to content';
    document.body.insertBefore(a, document.body.firstChild);
    const main = document.querySelector('main');
    if (main && !main.id) main.id = 'main-content';
  }
  // session identity + sign-out
  let sess = null;
  try { sess = await (await fetch('/api/session', { headers: { accept: 'application/json' } })).json(); } catch { /* offline */ }
  if (sess && sess.authenticated) {
    __csrfToken = sess.csrfToken || '';
    window.__sessionInfo = sess;
    const foot = document.querySelector('aside .sidefoot');
    if (foot && !foot.querySelector('.sidefoot-user')) {
      const box = document.createElement('div');
      box.className = 'sidefoot-user';
      box.innerHTML = `<span class="who">${S.esc(sess.dev ? 'Local dev' : sess.user)}</span>${sess.dev ? '' : '<button type="button" class="act small" id="signout">Sign out</button>'}`;
      foot.appendChild(box);
      const out = document.getElementById('signout');
      if (out) out.onclick = async () => {
        out.disabled = true; out.textContent = 'Signing out…';
        try { await S.post('/api/auth/logout', {}); location.href = '/login'; }
        catch { out.disabled = false; out.textContent = 'Sign out'; }
      };
    }
  }
  // kill-switch banner
  try {
    const w = await S.get('/api/swarm/writes');
    if (w && w.writes === false && !document.getElementById('kill-banner')) {
      const main = document.querySelector('main') || document.body;
      const b = document.createElement('div');
      b.id = 'kill-banner'; b.className = 'kill-banner'; b.setAttribute('role', 'status');
      b.innerHTML = '<strong>KILL SWITCH ON</strong> — HEALIX will not write, deploy or promote. <a href="/settings#safety">Review on Settings</a>';
      main.insertBefore(b, main.firstChild);
    }
  } catch { /* auth redirect handled by S.get */ }
  try {
    if (!aside) return;
    const { incidents } = await S.get('/api/stats');
    document.querySelectorAll('[data-count="incidents"]').forEach(el => { el.textContent = incidents.open || 0; });
  } catch { /* the page's own error state covers it */ }
})();
