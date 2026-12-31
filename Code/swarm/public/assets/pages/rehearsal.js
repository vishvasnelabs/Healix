(async () => {
  const __state = document.getElementById('page-state');
  try {

const [dep, subs] = await Promise.all([S.get('/api/deployments'), S.get('/api/subjects')]);
const ds = dep.deployments || [];
// canary is jsonb: sometimes an array, sometimes one object, sometimes a string
const canary = (d) => {
  let c = d.canary;
  if (typeof c === 'string') { try { c = JSON.parse(c); } catch { c = null; } }
  if (!c) return [];
  return Array.isArray(c) ? c : [c];
};
const clean = ds.filter(d => d.status === 'deployed').length;
const rb = ds.filter(d => d.status === 'rolled_back').length;
document.getElementById('top').innerHTML = [
  ['deployments', ds.length, 'staged builds recorded'],
  ['clean', clean, 'health gate and canary passed'],
  ['rolled back', rb, 'caught before anyone noticed'],
].map(([k,v,d]) => `<div class="card stat"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${d}</div></div>`).join('');

document.getElementById('targets').innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Deployment targets"><table><thead><tr><th>subject</th><th>target</th>
  <th>where it runs</th><th>canary</th><th></th></tr></thead><tbody>${
  subs.subjects.map(s => {
    const m = s.deploy || {};
    return `<tr><td><b>${S.esc(s.name)}</b><div class="small dim mono">${S.esc(s.slug)}</div></td>
      <td>${m.unit ? `<span class="pill">${S.esc(m.unit)}</span>` : m.start_cmd ? `<span class="pill">local process</span>` : '<span class="dim">none</span>'}</td>
      <td class="small muted">${S.esc(m.target === 'local' ? m.target_dir : (m.port ? ':' + m.port : '—'))}</td>
      <td class="small mono dim">${S.esc((m.replay || []).map(r => typeof r === 'string' ? r : r.path).join(', ') || '—')}</td>
      <td data-s="00063763b6">${m.target_dir ? `<button class="act" data-deploy="${S.esc(s.slug)}" data-sha="${S.esc(s.repo ? '' : 'local')}">deploy</button>` : ''}</td></tr>`;
  }).join('')}</tbody></table></div>`;

document.getElementById('deps').innerHTML = ds.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Recent deployments"><table><thead><tr><th>subject</th><th>sha</th><th>status</th>
  <th class="num">health</th><th>canary</th><th>when</th><th>note</th><th></th></tr></thead><tbody>${
  ds.slice(0, 40).map(d => `<tr><td>${S.esc(d.subject || d.slug || '')}</td>
    <td class="mono small">${S.esc((d.sha||'').slice(0,8))}</td><td>${S.statusBadge(d.status)}</td>
    <td class="num">${d.health_ms ? d.health_ms + 'ms' : '—'}</td>
    <td class="small">${canary(d).map(c => `<span class="b ${c.bad?'bad':'ok'}">${S.esc(c.path)} ${c.status}</span>`).join(' ') || '<span class="dim">—</span>'}</td>
    <td class="small dim">${S.ago(d.started_at)}</td>
    <td class="small muted">${S.esc((d.error||'').slice(0,60))}</td>
    <td data-s="00063763b6">${d.status === 'deployed' ? `<button class="act danger" data-rollback="${S.esc(d.id)}">rollback</button>` : ''}</td></tr>`).join('')}</tbody></table></div>`
  : '<div class="empty">Nothing deployed yet.</div>';


const note = (msg, bad) => {
  let n = document.getElementById('actnote');
  if (!n) { n = document.createElement('span'); n.id = 'actnote'; n.className = 'small'; document.querySelector('main').prepend(n); }
  n.textContent = msg; n.style.color = bad ? '#ffa198' : '#7ee787';
  n.style.display = 'block'; n.style.margin = '0 0 12px';
};
document.addEventListener('click', async (e) => {
  const dep = e.target.closest('[data-deploy]');
  const rb  = e.target.closest('[data-rollback]');
  if (!dep && !rb) return;
  e.target.disabled = true;
  try {
    if (dep) {
      const slug = dep.dataset.deploy;
      const body = { subject: slug };
      if (dep.dataset.sha && dep.dataset.sha !== 'local') body.sha = dep.dataset.sha;
      if (!body.sha) body.sha = 'local';
      note(`deploying ${slug}…`);
      const out = await S.post('/api/deploy', body);
      note(`${slug}: ${out.status}${out.health ? ` · health ${out.health.status} in ${out.health.ms}ms` : ''}`, out.status !== 'deployed');
    } else {
      note('rolling back…');
      const out = await S.post('/api/deployments/' + rb.dataset.rollback + '/rollback', {});
      note(out.ok ? 'rolled back · healthy' : `rollback refused: ${out.reason || ''}`, !out.ok);
    }
    setTimeout(() => location.reload(), 1400);
  } catch (err) { note(String(err.message || err), true); e.target.disabled = false; }
});

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
