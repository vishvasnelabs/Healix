(async () => {
  const __state = document.getElementById('page-state');
  try {

const [sw, data] = await Promise.all([S.get('/api/swarm'), S.get('/api/tasks')]);
const sel = document.getElementById('agent');
(sw.agents || []).forEach(a => sel.insertAdjacentHTML('beforeend', `<option>${S.esc(a.name)}</option>`));

const LABEL = { open: 'Waiting', doing: 'In progress', done: 'Done', dropped: 'Dropped' };
const draw = async () => {
  const { tasks } = await S.get('/api/tasks');
  const groups = ['doing', 'open', 'done', 'dropped'];
  document.getElementById('list').innerHTML = groups.map(g => {
    const rows = tasks.filter(t => t.status === g);
    if (!rows.length) return '';
    return `<h2>${LABEL[g]} <span class="dim">${rows.length}</span></h2>` + rows.map(t => `
      <div class="card" data-s="761d3addb2">
        <div class="spread" data-s="0486f781ae">
          <div>
            <a href="/task?id=${t.id}" data-s="9b6e37851d">${S.esc(t.title)}</a>
            ${t.detail ? `<div class="small muted" data-s="96ad6099e2">${S.esc(t.detail.slice(0, 220))}</div>` : ''}
            <div class="small dim" data-s="fe7b4979fe">for ${S.esc(t.agent)} · ${S.ago(t.created_at)}</div>
          </div>
          <div class="row" data-s="33fcd4c359">
            ${t.status === 'open' ? `<button class="act" data-set="${t.id}" data-to="doing">Start</button>` : ''}
            ${t.status !== 'done' ? `<button class="act" data-set="${t.id}" data-to="done">Done</button>` : ''}
            ${t.status === 'done' ? `<button class="act danger" data-set="${t.id}" data-to="open">Reopen</button>` : ''}
          </div>
        </div>
      </div>`).join('');
  }).join('') || `<div class="empty">No tasks yet. Type one above, or assign straight from the chat.</div>`;

  document.querySelectorAll('[data-set]').forEach(b => b.onclick = async () => {
    await S.post(`/api/tasks/${b.dataset.set}/status`, { status: b.dataset.to });
    draw();
  });
};

document.getElementById('add').onclick = async (e) => {
  const note = document.getElementById('note');
  const title = document.getElementById('title').value.trim();
  if (!title) { note.textContent = 'Give the task a title first.'; note.style.color = '#d2556b'; return; }
  e.target.disabled = true;
  try {
    await S.post('/api/tasks', { agent: sel.value, title, detail: document.getElementById('detail').value.trim() });
    document.getElementById('title').value = ''; document.getElementById('detail').value = '';
    note.textContent = `Assigned to ${sel.value}.`; note.style.color = '#1f8d6d';
    draw();
  } catch (err) { note.textContent = String(err.message || err); note.style.color = '#d2556b'; }
  finally { e.target.disabled = false; }
};
draw();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
