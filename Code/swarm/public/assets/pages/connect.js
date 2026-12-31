(async () => {
  const __state = document.getElementById('page-state');
  try {

const note = (m, bad) => { const n = document.getElementById('note'); n.textContent = m; n.style.color = bad ? '#b42318' : '#067647'; };

document.getElementById('find').onclick = async (e) => {
  e.target.disabled = true; note('looking…');
  try {
    const { repos } = await S.get('/api/github/repos?q=' + encodeURIComponent(document.getElementById('q').value.trim()));
    document.getElementById('repos').innerHTML = repos.length ? repos.map(r => `
      <div class="spread" data-s="aa2428a886">
        <div><b class="small">${S.esc(r.full_name)}</b>
          <div class="small dim">${S.esc(r.description || '')}</div></div>
        <button class="act" data-repo="${S.esc(r.full_name)}">Connect</button></div>`).join('')
      : '<div class="small dim">No repositories matched.</div>';
    document.querySelectorAll('[data-repo]').forEach(b => b.onclick = () => connect(b.dataset.repo));
    note('');
  } catch (err) { note(String(err.message || err), true); }
  finally { e.target.disabled = false; }
};

const connect = async (repo) => {
  note(`connecting ${repo}…`);
  try {
    const out = await S.post('/api/projects/connect', { repo });
    note(`${out.project.name} is in the swarm. Opening it…`, false);
    setTimeout(() => { location.href = '/project?slug=' + encodeURIComponent(out.project.slug); }, 700);
  } catch (err) { note(String(err.message || err), true); }
};
document.getElementById('connect').onclick = () => {
  const v = document.getElementById('manual').value.trim();
  if (v) connect(v);
};

document.getElementById('cconnect').onclick = async () => {
  const val = (id) => (document.getElementById(id).value || '').trim();
  const note2 = (m, bad) => { const n = document.getElementById('cnote'); n.textContent = m; n.style.color = bad ? '#b42318' : '#067647'; };
  const health = val('chealth');
  if (!health) return note2('A health URL is required.', true);
  if (!val('cname') && !val('crepo')) return note2('Give the project a name.', true);
  const deploy = {};
  if (val('csdir') && val('csunit')) {
    deploy.target_dir = val('csdir'); deploy.unit = val('csunit'); deploy.health = health; deploy.expect_status = 200; deploy.entry = 'src/server.mjs';
    if (val('cmarker')) deploy.marker = val('cmarker');
    if (val('cbase')) deploy.base_url = val('cbase');
  }
  if (val('cpdir') && val('cpunit')) {
    deploy.prod = { target_dir: val('cpdir'), unit: val('cpunit'), health: val('cphealth') || health, expect_status: 200, auto: false };
    if (deploy.target_dir) deploy.prod.source = { type: 'copy', from: deploy.target_dir };
    if (val('cmarker')) deploy.prod.marker = val('cmarker');
  }
  note2('connecting and probing…');
  try {
    const out = await S.post('/api/projects/connect', {
      name: val('cname') || undefined, repo: val('crepo') || undefined, health_url: health,
      marker: val('cmarker') || undefined, log_hint: val('clog') || undefined,
      deploy: Object.keys(deploy).length ? deploy : undefined,
    });
    const p = out.probe;
    note2(p ? (p.ok ? `${out.project.name} is connected and answering (${p.status}, ${p.ms} ms).` : `Connected, but the health check answered ${p.status || p.error || 'no response'} — fix the URL before it can watch it.`) : `${out.project.name} is in the swarm.`, !!(p && !p.ok));
    if (p && p.ok) setTimeout(() => { location.href = '/project?slug=' + encodeURIComponent(out.project.slug); }, 800);
  } catch (err) { note2(String(err.message || err), true); }
};

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
