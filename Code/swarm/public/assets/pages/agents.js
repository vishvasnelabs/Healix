(async () => {
  const __state = document.getElementById('page-state');
  try {

const sw = await S.get('/api/swarm');
const agents = (sw.agents || []).filter(a => !a.retired_at);
const state = (a) => a.promoted_at ? 'Trusted' : (a.runs_count >= 10 ? 'Learning' : 'New');
const tone = (a) => a.promoted_at ? 'ok' : (a.runs_count >= 10 ? 'warn' : 'info');
document.getElementById('list').innerHTML = agents.map(a => `
  <a class="card" href="/chat" data-s="668a9d3d32">
    <div class="spread">
      <div class="row" data-s="81f4345849">
        <span class="avatar" data-s="0658d2cf64">${S.esc(a.name.slice(0,1))}</span>
        <div>
          <div data-s="582cf27cc8">${S.esc(a.name)}</div>
          <div class="small muted" data-s="c00d39129e">${S.esc(a.purpose || 'No description yet')}</div>
        </div>
      </div>
      <div data-s="54c2afb7ba">
        <span class="b ${tone(a)}">${state(a)}</span>
        <div class="small dim" data-s="fe7b4979fe">${S.num(a.runs_count)} jobs done</div>
      </div>
    </div>
  </a>`).join('') || `<div class="empty">No agents yet.</div>`;

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
