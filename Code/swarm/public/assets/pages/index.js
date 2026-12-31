(async () => {
  const __state = document.getElementById('page-state');
  try {

const [stats, inc, runs, chats, appr, subs] = await Promise.all([
  S.get('/api/stats'), S.get('/api/incidents'), S.get('/api/runs?limit=10'),
  S.get('/api/chats').catch(() => ({ chats: [] })), S.get('/api/approvals?status=pending').catch(() => ({ approvals: [] })),
  S.get('/api/subjects'),
]);
const incidents = inc.incidents || [];
const open = incidents.filter(i => i.status !== 'resolved');
const pending = appr.approvals || [];

/* hero: one sentence about how things stand */
const lvCount = (n) => (stats.levels || []).find(l => Number(l.level) === n)?.open || 0;
const crit = lvCount(1), high = lvCount(2);
document.getElementById('hero-v').textContent = crit ? `${crit} critical ${crit === 1 ? 'bug' : 'bugs'} need attention` : high ? `${high} high-level bugs open` : 'Everything is healthy';
document.getElementById('hero-d').textContent =
  `${open.length} open bugs · ${pending.length} awaiting approval · ${(stats.subjects || {}).total || subs.subjects.length} projects watched · last check runs every minute.`;

document.getElementById('probe').onclick = async (e) => {
  e.target.disabled = true; e.target.textContent = 'Checking…';
  try { await S.post('/api/probe', {}); location.reload(); }
  catch (err) { e.target.disabled = false; e.target.textContent = 'Check everything now'; }
};

/* four levels */
const LV = [
  { n: 1, name: 'Critical', desc: 'Service unavailable' },
  { n: 2, name: 'High', desc: 'User-facing errors' },
  { n: 3, name: 'Medium', desc: 'Degraded or noisy' },
  { n: 4, name: 'Low', desc: 'Minor / cosmetic' },
];
document.getElementById('levels').innerHTML = LV.map(l => {
  const n = lvCount(l.n);
  return `<div class="card stat lvc l${l.n}">
    <div class="lvc-top"><span class="lvl l${l.n}">L${l.n}</span><span class="small dim">${l.name}</span></div>
    <div class="v">${n}</div><div class="d">${l.desc}</div></div>`;
}).join('');

/* approvals waiting */
document.getElementById('approvals').innerHTML = pending.length ? pending.map(a => `
  <div class="card" data-s="817062fc77">
    <div class="spread" data-s="34d1e8e86f">
      <div data-s="3922d32600">
        <div class="row" data-s="33fcd4c359"><span class="lvl l${a.level}">L${a.level}</span>
          <b data-s="433de30b36">${S.esc(a.title)}</b></div>
        <div class="small muted" data-s="55cec09fd9">${S.esc(a.subject_name || '')}${a.incident_title ? ' · ' + S.esc(String(a.incident_title).slice(0, 80)) : ''}</div>
        <div class="small dim" data-s="c00d39129e">${S.esc(a.impact || '')}</div>
      </div>
      <div class="row" data-s="1b3ac2e49d">
        <button class="act primary" data-approve="${a.id}">Approve</button>
        <button class="act danger" data-reject="${a.id}">Reject</button>
      </div>
    </div>
  </div>`).join('') : `<div class="card" data-s="b622587606"><span class="small muted">No approvals waiting. Critical and high-level fixes stop here for a person to approve.</span></div>`;

const decide = async (id, kind) => {
  try { await S.post('/api/approvals/' + id + '/' + kind, {}); location.reload(); }
  catch (e) { alert(String(e.message || e)); }
};
document.querySelectorAll('[data-approve]').forEach(b => b.onclick = () => decide(b.dataset.approve, 'approve'));
document.querySelectorAll('[data-reject]').forEach(b => b.onclick = () => decide(b.dataset.reject, 'reject'));

/* recent bugs */
const bugRows = [...open].sort((a, b) => (a.level || 9) - (b.level || 9) || new Date(b.first_seen) - new Date(a.first_seen)).slice(0, 7);
document.getElementById('bugs').innerHTML = bugRows.length ? bugRows.map(i => `
  <div class="spread" data-s="1cd4b45223">
    <div data-s="3922d32600"><a href="/incident?id=${i.id}" title="${S.esc(i.title)}"><b data-s="e785b9bd64">${S.esc(S.clean(i.title, 120))}</b></a>
      <div class="small dim" data-s="7a21c6ac49">${S.esc(i.kind || '')} · first seen ${S.ago(i.first_seen)}</div></div>
    <div class="row" data-s="81979b498a"><span class="lvl l${i.level || 4}">L${i.level || 4}</span>${S.statusBadge(i.status)}</div>
  </div>`).join('') : `<div class="small muted" data-s="cc781baac3">No open bugs.</div>`;

/* recent runs */
document.getElementById('runs').innerHTML = (runs.runs || []).slice(0, 8).map(r => `
  <div class="spread" data-s="da4eee47b5">
    <div class="small" data-s="3922d32600"><b>${S.esc(r.agent)}</b> <span class="pill">${S.esc(r.action)}</span>
      ${r.incident_title ? `<span class="dim" title="${S.esc(r.incident_title)}"> ${S.esc(r.incident_title)}</span>` : ''}</div>
    <div class="small dim" data-s="86abdab991">${S.ago(r.at)}</div>
  </div>`).join('') || `<div class="small muted" data-s="cc781baac3">No runs yet.</div>`;

/* recent conversations */
const cs = (chats.chats || []).slice(-8).reverse();
document.getElementById('chats').innerHTML = cs.length ? cs.map(c => `
  <a href="/p/${encodeURIComponent(c.project || 'orilee')}/chat" class="spread" data-s="1eee6369bf">
    <div class="row" data-s="59ea544363">
      <span class="avatar" data-s="3becbf989a">${S.esc(String(c.agent || '?').slice(0, 1))}</span>
      <div data-s="3922d32600"><b class="small">${c.role === 'operator' ? 'You' : S.esc(c.agent)}</b>
        <span class="small dim" title="${S.esc(c.content || '')}"> ${S.esc(String(c.content || '').replace(/\s+/g, ' ').slice(0, 180))}</span></div>
    </div>
    <span class="small dim" data-s="86abdab991">${S.ago(c.at)}</span>
  </a>`).join('') : `<div class="small muted" data-s="cc781baac3">No conversations yet.</div>`;

/* projects with their own colours */
const hueOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };
document.getElementById('projects').innerHTML = (subs.subjects || []).map(s => {
  const h = hueOf(s.slug), openN = Number(s.open_incidents || 0);
  return `<a class="card proj-mini proj-mini-row" data-hue="${h}" href="/project?slug=${encodeURIComponent(s.slug)}">
    <span class="proj-mark" data-s="17bd8e64db">${S.esc(String(s.name || '?').slice(0, 1).toUpperCase())}</span>
    <span data-s="59eddc679e"><b data-s="9d0473beab">${S.esc(s.name)}</b>
      <span class="small dim">${openN ? openN + ' open' : 'healthy'}</span></span>
  </a>`;
}).join('');

    const onb = document.getElementById('onboarding');
    if (onb) {
      const sess = window.__sessionInfo || {};
      const key = 'healix:onboarding:v1:' + (sess.user || 'local');
      const fresh = !(subs.subjects || []).length;
      let dismissed = false;
      try { dismissed = localStorage.getItem(key) === '1'; } catch { /* storage blocked */ }
      if (fresh && !dismissed) onb.hidden = false;
      const dismiss = document.getElementById('onboarding-dismiss');
      if (dismiss) dismiss.onclick = () => { try { localStorage.setItem(key, '1'); } catch { /* ignore */ } onb.hidden = true; };
    }
    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
