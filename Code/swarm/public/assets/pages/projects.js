(async () => {
  const __state = document.getElementById('page-state');
  try {

const { subjects } = await S.get('/api/subjects');
const list = document.getElementById('list');

/* each project gets its own colour and finish, derived from its name */
const hueOf = (s) => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) >>> 0; return h % 360; };

list.innerHTML = subjects.map(s => {
  const open = Number(s.open_incidents || 0);
  const checks = (s.checks || []).length;
  const h = hueOf(s.slug);
  const initials = S.esc(String(s.name || '?').trim().slice(0, 1).toUpperCase());
  const kind = s.deploy ? 'watched + deploys' : 'watched';
  return `
  <div class="card proj-row proj-row-tall" data-hue="${h}">
    <div class="spread" data-s="6857c69c2d">
      <div data-s="3cdf4c1f8e">
        <div class="proj-mark">${initials}</div>
        <div data-s="3922d32600">
          <div class="proj-tag">${kind}${s.tier ? ' · ' + S.esc(s.tier) : ''}</div>
          <a href="/project?slug=${encodeURIComponent(s.slug)}" class="proj-name">${S.esc(s.name)}</a>
          <div class="small dim" data-s="be48158fdb">
            ${S.esc(s.repo || 'No repository attached')}${s.health_url ? ' · ' + S.esc(String(s.health_url).replace(/^https?:\/\//, '').slice(0, 46)) : ''}
          </div>
        </div>
      </div>
      <div data-s="91e9878015">
        <span class="b ${open ? 'bad' : 'ok'}">${open ? open + ' open' : 'healthy'}</span>
        <span class="b mute">${checks} check${checks === 1 ? '' : 's'}</span>
        <a class="act" href="/p/${encodeURIComponent(s.slug)}/chat">Chat</a>
        <a class="act primary" href="/project?slug=${encodeURIComponent(s.slug)}">Open</a>
      </div>
    </div>
  </div>`;
}).join('') || `<div class="empty">Nothing connected yet. <a href="/connect" data-s="ca4174a065">Connect the first project</a>.</div>`;

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
