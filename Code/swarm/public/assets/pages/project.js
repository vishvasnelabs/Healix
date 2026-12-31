(async () => {
  const __state = document.getElementById('page-state');
  try {

const slug = new URLSearchParams(location.search).get('slug') || 'orilee';
const talk = document.getElementById('talk');
if (talk) talk.href = '/p/' + encodeURIComponent(slug) + '/chat';
const d = await S.get('/api/project?slug=' + encodeURIComponent(slug));
const s = d.subject;
document.title = s.name + ' · HEALIX';
const open = d.incidents.filter(i => i.status !== 'resolved');
const spend = d.calls.reduce((n, c) => n + (c.tokens_in || 0) + (c.tokens_out || 0), 0);

const _hue = (() => { let x = 0; for (const ch of String(slug)) x = (x * 31 + ch.charCodeAt(0)) >>> 0; return x % 360; })();
const _st = document.documentElement.style;
_st.setProperty('--a1', `hsl(${_hue} 88% 64%)`);
_st.setProperty('--a2', `hsl(${_hue} 78% 46%)`);
_st.setProperty('--a3', `hsl(${_hue} 68% 32%)`);
_st.setProperty('--accent', `hsl(${_hue} 78% 46%)`);
_st.setProperty('--accent-deep', `hsl(${_hue} 68% 32%)`);

document.getElementById('head').innerHTML = `
  <div class="proj-hero" data-hue="${_hue}">
    <div class="proj-hero-id">
      <div class="proj-hero-mark">${S.esc(String(s.name || '?').trim().slice(0, 1).toUpperCase())}</div>
      <div data-s="3922d32600">
        <div class="proj-hero-k">Project home</div>
        <h1>${S.esc(s.name)}</h1>
        <div class="row" data-s="95bb383306">
          ${open.length ? `<span class="b bad"><i class="dot"></i>${open.length} open</span>` : '<span class="b ok"><i class="dot"></i>healthy</span>'}
          <span class="pill">${S.esc(s.slug)}</span>
          <span class="pill">${S.esc(s.tier || 'T2')}</span>
          <span class="small dim mono">${S.esc(s.health_url || '')}</span>
        </div>
        <p class="sub" data-s="824603272c">${S.esc(s.repo ? 'repository ' + s.repo : 'no repository attached')} ·
          ${(s.checks || []).length} checks · ${S.num(d.symbols?.n)} symbols across ${d.symbols?.files || 0} files</p>
      </div>
    </div>
    <div class="proj-hero-actions"><a class="act primary" href="/p/${encodeURIComponent(slug)}/chat">Project chat</a></div>
  </div>`;

document.getElementById('stats').innerHTML = [
  ['incidents', d.incidents.length, open.length + ' still open'],
  ['executions', d.runs.length, 'agent turns on this project'],
  ['conversations', d.calls.length, S.num(spend) + ' tokens'],
  ['deployments', d.deployments.length, d.deployments.filter(x => x.status === 'deployed').length + ' successful'],
].map(([k, v, dd]) => `<div class="card stat"><div class="k">${k}</div><div class="v">${v}</div><div class="d">${dd}</div></div>`).join('');

let gh = null;
const panels = {
  overview: () => {
    const names = { 1: 'Critical', 2: 'High', 3: 'Medium', 4: 'Low' };
    const byLevel = [1, 2, 3, 4].map(n => ({ n, open: open.filter(i => (i.level || 4) === n).length }));
    const pend = (d.approvals || []).filter(a => a.status === 'pending');
    const mine = (d.chats || []).filter(c => c.project === s.slug).slice(0, 3);
    return `
      <div class="grid g4" data-s="905d8b3da3">
        ${byLevel.map(l => `<div class="card stat lvc l${l.n}">
            <div class="lvc-top"><span class="lvl l${l.n}">L${l.n}</span><span class="small dim">${names[l.n]}</span></div>
            <div class="v">${l.open}</div><div class="d">open ${l.n === 1 ? '— service down' : l.n === 2 ? '— user-facing' : 'bugs'}</div></div>`).join('')}
      </div>
      <div class="cols">
        <div>
          <h2 data-s="d462248a40">Recent bugs on this project</h2>
          ${panels.incidents()}
          <h2>Recent runs</h2>
          ${panels.executions()}
        </div>
        <div>
          <h2 data-s="d462248a40">Approvals waiting</h2>
          ${pend.length ? pend.map(a => `<div class="card" data-s="761d3addb2">
              <div class="row" data-s="33fcd4c359"><span class="lvl l${a.level}">L${a.level}</span><b>${S.esc(a.title)}</b></div>
              <div class="small muted" data-s="fe7b4979fe">${S.esc(a.impact || '')}</div>
              <div class="row" data-s="d2c171b18b"><a class="act primary" href="/approvals">Review in Approvals</a></div>
            </div>`).join('') : `<div class="empty">No approvals waiting for this project. Critical and high fixes stop here.</div>`}
          <h2>Agent conversations</h2>
          ${mine.length ? mine.map(c => `<div class="card" data-s="fdf33f2304">
              <div class="small"><b>${S.esc(c.role === 'operator' ? 'You' : c.agent)}</b> <span class="dim">${S.ago(c.at)}</span></div>
              <div class="small muted" data-s="c00d39129e">${S.esc(String(c.content || '').replace(/\s+/g, ' ').slice(0, 150))}</div>
            </div>`).join('') : `<div class="empty">No conversation on this project yet. <a href="/p/${encodeURIComponent(s.slug)}/chat" data-s="91690bde34">Open its chat</a>.</div>`}
        </div>
      </div>`;
  },
  github: () => {
    if (!gh) return `<div class="empty">Reading the repository…</div>`;
    if (!gh.repo) return `<div class="empty">This project has no repository attached.</div>`;
    return `<div class="card" data-s="2b583d7389">
        <div class="spread"><div><b>${S.esc(gh.repo.full_name)}</b>
          <div class="small dim" data-s="c00d39129e">${S.esc(gh.repo.default_branch)} · ${gh.repo.open_issues} open issues · ${gh.repo.stars} stars</div></div>
          <span class="pill">${gh.repo.private ? 'private' : 'public'}</span></div></div>
      <div class="grid g2">
        <div class="card"><div class="k small dim">open issues</div>
          ${gh.issues.length ? gh.issues.map(i => `<div class="small" data-s="4868b74e6a">
            <a href="${S.esc(i.url)}" target="_blank">#${i.number} ${S.esc(S.clean(i.title, 60))}</a></div>`).join('')
            : '<div class="small dim">none open</div>'}</div>
        <div class="card"><div class="k small dim">pull requests</div>
          ${gh.pulls.length ? gh.pulls.map(x => `<div class="small" data-s="4868b74e6a">
            <a href="${S.esc(x.url)}" target="_blank">#${x.number} ${S.esc(S.clean(x.title, 54))}</a>
            <span class="b ${x.state === 'open' ? 'info' : 'ok'}">${x.state}</span></div>`).join('')
            : '<div class="small dim">none</div>'}</div>
      </div>
      <h2>Recent commits</h2><div class="card">${gh.commits.map(cm => `
        <div class="spread" data-s="cc9967f83d"><div class="small"><span class="mono dim">${S.esc(cm.sha)}</span> ${S.esc(S.clean(cm.message, 64))}</div>
        <span class="small dim">${S.ago(cm.at)}</span></div>`).join('')}</div>`;
  },
  incidents: () => d.incidents.length ? `<div class="card" data-s="59bdf7cb33">${d.incidents.map(i => `
      <div class="spread" data-s="fe6cff4876">
        <div><a href="/incident?id=${i.id}"><b>${S.esc(S.clean(i.title, 88))}</b></a>
          <div class="small dim">${S.esc(i.kind || '')} · ${S.ago(i.first_seen)} · ${i.steps} steps</div></div>
        <div class="row" data-s="33fcd4c359">${S.sevBadge(i.severity)}${S.statusBadge(i.status)}</div>
      </div>`).join('')}</div>` : `<div class="empty">No incident has ever been opened on this project.</div>`,
  executions: () => d.runs.length ? `<div class="card" data-s="59bdf7cb33">
      ${d.runs.slice(0, 30).map(r => `<div class="spread" data-s="11ddfe5fac">
        <div><b class="small">${S.esc(r.agent)}</b> <span class="pill">${S.esc(r.action)}</span>
          <div class="small dim">${r.incident_id ? `<a href="/incident?id=${r.incident_id}">${S.esc((r.incident_title || '').slice(0, 46))}</a>` : 'no incident'}</div></div>
        <div class="small dim mono">${S.clock(r.at)} · ${S.num((r.tokens_in||0)+(r.tokens_out||0))} tok</div>
      </div>`).join('')}</div>` : `<div class="empty">No executions yet.</div>`,
  conversations: () => {
    const talk = `<a class="act primary" id="talk" href="/chat" data-s="d51d2d5445">Open the conversation →</a>`;
    const agentChats = (d.chats || []).filter(c => c.role === 'agent').slice(0, 6);
    const parts = [];
    if (d.calls.length) parts.push(`<h2 data-s="d462248a40">Incident conversations</h2>` + S.chat(d.calls));
    if (agentChats.length) parts.push(`<h2>Agent conversations</h2>` + agentChats.map(c => `
      <div class="turn" data-s="da12f2858b"><div class="who">
        <span class="avatar">${S.esc(c.agent.slice(0,1))}</span><b>${S.esc(c.agent)}</b>
        <span class="dim">${S.ago(c.at)}</span>${c.model ? `<span class="pill">${S.esc(c.model)}</span>` : ''}</div>
        <div class="bubble answer">${S.esc((c.content || '').slice(0, 700))}</div></div>`).join(''));
    return talk + (parts.length ? parts.join('') : `<div class="empty">No conversation on this project yet. Start one.</div>`);
  },
  deployments: () => d.deployments.length ? `<div class="card" data-s="59bdf7cb33"><div class="table-scroll" tabindex="0" role="region" aria-label="Deployments table"><table><thead><tr><th>sha</th><th>status</th>
      <th class="num">health</th><th>when</th><th>note</th></tr></thead><tbody>
      ${d.deployments.map(x => `<tr><td class="mono">${S.esc((x.sha || '').slice(0, 8))}</td>
        <td>${S.statusBadge(x.status)}</td><td class="num">${x.health_ms ? x.health_ms + 'ms' : '—'}</td>
        <td class="small dim">${S.ago(x.started_at)}</td><td class="small muted">${S.esc((x.error || '').slice(0, 54))}</td></tr>`).join('')}
      </tbody></table></div></div>` : `<div class="empty">This project has never been deployed to staging.</div>`,
  index: () => `<div class="card">
      <div class="spread"><div><div class="k small dim">symbols</div><b data-s="b9199e22b2">${S.num(d.symbols?.n)}</b></div>
        <div><div class="k small dim">files</div><b data-s="b9199e22b2">${d.symbols?.files || 0}</b></div>
        <div><div class="k small dim">index runs</div><b data-s="b9199e22b2">${d.index_runs.length}</b></div></div>
      <p class="small muted" data-s="2d724d0f24">Diagnosis reads this index: a stack frame becomes a file, then a
        symbol, then a commit. ${d.index_runs[0] ? `Last indexed ${S.ago(d.index_runs[0].at)}.` : 'Never indexed.'}</p>
    </div>`,
};
const show = () => {
  const t = (location.hash || '#overview').slice(1);
  const key = panels[t] ? t : 'overview';
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.t === key));
  document.getElementById('panel').innerHTML = panels[key]();
};
S.get('/api/github/project?slug=' + encodeURIComponent(slug)).then(g => { gh = g; if (location.hash === '#github') show(); }).catch(() => {});
window.addEventListener('hashchange', show);
show();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
