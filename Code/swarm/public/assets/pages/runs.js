(async () => {
  const __state = document.getElementById('page-state');
  try {

const [ex, subs] = await Promise.all([S.get('/api/executions?limit=200'), S.get('/api/subjects')]);
subs.subjects.forEach(s => document.getElementById('subject').insertAdjacentHTML('beforeend',
  `<option value="${s.slug}">${S.esc(s.name)}</option>`));

const rows = ex.executions || [];
const byAction = {};
for (const r of rows) byAction[r.action] = (byAction[r.action] || 0) + 1;
document.getElementById('stats').innerHTML = [
  ['actions recorded', rows.length, 'steps the swarm actually took'],
  ['distinct actions', Object.keys(byAction).length, Object.keys(byAction).slice(0, 3).join(', ') || '—'],
  ['agents involved', new Set(rows.map(r => r.agent)).size, 'each within its own remit'],
  ['last action', rows[0] ? S.ago(rows[0].created_at) : '—', rows[0] ? rows[0].agent : 'nothing yet'],
].map(([k, v, d]) => `<div class="card stat"><div class="k">${k}</div><div class="v${String(v).length > 9 ? ' v-sm' : ''}">${S.esc(String(v))}</div><div class="d">${S.esc(d)}</div></div>`).join('');

const draw = () => {
  const q = document.getElementById('q').value.toLowerCase();
  const sub = document.getElementById('subject').value;
  const show = rows.filter(r => (!sub || r.subject === sub) &&
    (!q || `${r.agent} ${r.action} ${r.summary} ${r.incident_title}`.toLowerCase().includes(q)));
  const page = show.slice(0, 60);
  const more = show.length > page.length ? `<p class="small dim" data-s="ec844a6fe3">showing ${page.length} of ${show.length} actions</p>` : '';
  document.getElementById('list').innerHTML = (page.length ? page.map(r => `
    <div class="card" data-s="da12f2858b">
      <div class="spread" data-s="0486f781ae">
        <div class="row" data-s="f3d7ce7732">
          <span class="avatar">${S.esc(r.agent.slice(0,1))}</span>
          <div>
            <b>${S.esc(r.agent)}</b> <span class="pill">${S.esc(r.action)}</span>
            <div class="small muted" data-s="c00d39129e">${S.esc(r.summary || 'no summary recorded')}</div>
          </div>
        </div>
        <div data-s="4ede699fc8">
          <div class="small dim">${S.clock(r.created_at)}</div>
          <div class="small dim">${S.ago(r.created_at)}</div>
        </div>
      </div>
      <div class="row small" data-s="79362b7f30">
        ${r.incident_id ? `<a href="/incident?id=${r.incident_id}">${S.esc(S.clean(r.incident_title, 62))}</a>` : '<span class="dim">no incident</span>'}
        <span class="dim">${S.esc(r.subject || '')}</span>
        ${r.incident_status ? S.statusBadge(r.incident_status) : ''}
      </div>
    </div>`).join('') : `<div class="empty">Nothing matches that filter.</div>`) + more;
};
document.getElementById('q').addEventListener('input', draw);
document.getElementById('subject').addEventListener('input', draw);
draw();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
