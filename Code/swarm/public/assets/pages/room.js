(async () => {
  const __state = document.getElementById('page-state');
  try {

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const ago = (t) => { const s = (Date.now() - new Date(t)) / 1000;
  return s < 60 ? 'just now' : s < 3600 ? Math.round(s/60)+'m ago' : s < 86400 ? Math.round(s/3600)+'h ago' : Math.round(s/86400)+'d ago'; };
const dur = (ms) => ms == null ? '—' : ms < 1000 ? ms + 'ms' : (ms/1000).toFixed(1) + 's';
const nf = (n) => Number(n || 0).toLocaleString();

const id = new URLSearchParams(location.search).get('id');

async function load() {
  if (!id) { $('#title').textContent = 'No incident selected'; return; }
  const d = await fetch('/api/incidents/' + id + '/timeline').then(r => r.json());
  if (d.error) { $('#title').textContent = d.error; return; }
  const inc = d.incident, h = inc.hypothesis || {}, p = inc.patch || {}, t = d.totals;

  $('#title').textContent = inc.title;
  $('#pills').innerHTML = [
    `<span class="pill ${inc.severity === 'high' ? 'high' : ''}">${esc(inc.severity)}</span>`,
    `<span class="pill">${esc(inc.status)}</span>`,
    `<span class="pill">${esc(inc.kind)}</span>`,
    `<span class="pill">${esc(inc.subject_name)}</span>`,
    `<span class="pill mono">${esc(inc.subject_tier)}</span>`,
  ].join(' ');
  if (inc.pr_url) { const a = $('#prlink'); a.href = inc.pr_url; a.textContent = 'PR #' + inc.pr_number; a.style.display = ''; }

  $('#stats').innerHTML = [
    [h.confidence != null ? Math.round(h.confidence * 100) + '%' : '—', 'diagnosis confidence'],
    [t.steps, 'agent turns'],
    [nf(t.tokens_in + t.tokens_out), 'tokens'],
    [dur(t.agent_ms), 'agent time'],
    [d.deployments.length, 'deployments'],
  ].map(([n, l]) => `<div class="stat"><div class="n">${esc(n)}</div><div class="l">${esc(l)}</div></div>`).join('');

  // timeline
  $('#turns').innerHTML = d.steps.map(s => {
    const cls = /refuse|blocked|failed/i.test(s.action) ? 'refused'
      : /transition/i.test(s.action) ? 'transition'
      : /detect/i.test(s.action) ? 'detected'
      : /deployed|verified|cleared|resolved|staged/i.test(s.action) ? 'deployed' : '';
    const payload = s.payload ? `<details><summary>payload</summary><pre>${esc(JSON.stringify(s.payload, null, 2))}</pre></details>` : '';
    return `<div class="turn">
      <div class="who">${esc(s.agent)}<span>${ago(s.created_at)}</span></div>
      <div class="what"><span class="act ${cls}">${esc(s.action)}</span><span class="s">${esc(s.summary || '')}</span>${payload}</div>
    </div>`;
  }).join('') || '<div class="empty">No turns recorded.</div>';

  // conversation
  $('#convo').innerHTML = d.calls.length ? d.calls.map(c => `
    <div class="card">
      <h3>${esc(c.agent)} · ${esc(c.model || 'unknown model')} · ${nf(c.tokens_in)} in / ${nf(c.tokens_out)} out${c.reasoning_tokens ? ` (${nf(c.reasoning_tokens)} reasoning)` : ''} · ${dur(c.ms)}</h3>
      <div class="kv"><b>provider</b><span>${esc(c.provider || '—')}</span></div>
      <div class="kv"><b>at</b><span>${esc(new Date(c.at).toLocaleString())}</span></div>
      <details open><summary>prompt</summary><pre>${esc(c.prompt || '')}</pre></details>
      <details open><summary>response</summary><pre>${esc(c.response || '(empty)')}</pre></details>
      ${c.error ? `<div class="kv"><b>error</b><span>${esc(c.error)}</span></div>` : ''}
    </div>`).join('')
    : '<div class="card"><div class="empty">No model calls for this incident. It was repaired by a deterministic recipe.</div></div>';

  // code
  const diff = (p.find && p.replace) ? `
    <div class="diff"><div class="f">${esc(p.path)} · line ${esc(p.line)}</div>
      <div class="l del">- ${esc(p.find)}</div>
      <div class="l add">+ ${esc(p.replace)}</div></div>` : '<div class="empty">No change recorded.</div>';
  const w = p.warden || {}, v = p.verifier || {};
  $('#code').innerHTML = `
    <div class="card"><h3>The change</h3>${diff}
      <div class="kv"><b>strategy</b><span>${esc(p.strategy || '—')}</span></div>
      <div class="kv"><b>why</b><span>${esc(p.explanation || '—')}</span></div>
      ${inc.branch ? `<div class="kv"><b>branch</b><span class="mono">${esc(inc.branch)}</span></div>` : ''}
    </div>
    <div class="card"><h3>Gates</h3>
      <div class="kv"><b>warden</b><span>${w.pass ? 'cleared' : (w.findings || []).map(f => esc(f.message)).join('; ') || 'not run'} · ${esc(w.changed ?? '—')} lines changed</span></div>
      <div class="kv"><b>verifier</b><span>${(v.commands || []).map(c => esc(c.cmd) + ' → ' + c.code).join(', ') || 'not run'}</span></div>
      ${v.output ? `<details><summary>test output</summary><pre>${esc(String(v.output).slice(-4000))}</pre></details>` : ''}
    </div>`;

  // tokens
  $('#tok').innerHTML = `
    <div class="card"><h3>By agent</h3>
      <table><tr><th>agent</th><th>action</th><th class="num">runs</th><th class="num">tokens in</th>
        <th class="num">tokens out</th><th class="num">reasoning</th><th class="num">time</th></tr>
      ${d.runs.map(r => `<tr><td>${esc(r.agent)}</td><td>${esc(r.action)}</td>
        <td class="num">${nf(r.n)}</td><td class="num">${nf(r.t_in)}</td><td class="num">${nf(r.t_out)}</td>
        <td class="num">${nf(r.t_reason)}</td><td class="num">${dur(Number(r.ms))}</td></tr>`).join('')}
      </table>
      <div class="kv" data-s="d2c171b18b"><b>total</b><span>${nf(t.tokens_in)} in · ${nf(t.tokens_out)} out · ${nf(t.reasoning)} reasoning · ${dur(t.agent_ms)}</span></div>
    </div>
    <div class="card"><h3>Model calls</h3>
      ${d.calls.length ? `<table><tr><th>model</th><th class="num">in</th><th class="num">out</th><th class="num">reasoning</th><th class="num">ms</th><th>ok</th></tr>
        ${d.calls.map(c => `<tr><td>${esc(c.model || '—')}</td><td class="num">${nf(c.tokens_in)}</td>
          <td class="num">${nf(c.tokens_out)}</td><td class="num">${nf(c.reasoning_tokens)}</td>
          <td class="num">${nf(c.ms)}</td><td>${c.ok ? 'yes' : 'no'}</td></tr>`).join('')}
        </table>` : '<div class="empty">No model calls.</div>'}
    </div>`;

  // deployments
  $('#dep').innerHTML = d.deployments.length ? d.deployments.map(x => {
    const c = x.canary || {};
    return `<div class="card">
      <h3><span class="pill ${x.status === 'deployed' ? 'ok' : x.status === 'rolled_back' ? 'high' : 'warn'}">${esc(x.status)}</span>
        <span class="pill mono">${esc(String(x.sha).slice(0, 8))}</span> ${esc(x.branch || '')}</h3>
      <div class="kv"><b>health</b><span>${dur(x.health_ms)}</span></div>
      ${(c.replay || []).length ? `<div class="kv"><b>canary</b><span>${c.replay.map(r => esc(r.path) + ' ' + r.status + ' (' + r.ms + 'ms)').join(' · ')}</span></div>` : ''}
      ${x.error ? `<div class="kv"><b>error</b><span>${esc(x.error)}</span></div>` : ''}
    </div>`; }).join('') : '<div class="card"><div class="empty">Nothing deployed for this incident.</div></div>';
}

document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('on', p.id === 'p-' + b.dataset.t));
});

load();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
