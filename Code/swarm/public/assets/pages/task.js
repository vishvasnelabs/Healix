(async () => {
  const __state = document.getElementById('page-state');
  try {

const id = new URLSearchParams(location.search).get('id');
const d = id ? await S.get('/api/tasks/' + id) : null;
if (!d) { document.getElementById('head').innerHTML = '<h1>Task</h1><div class="empty">Pick a task from the list.</div>'; }
else {
  const t = d.task;
  const state = { open: 'Waiting', doing: 'In progress', done: 'Done', dropped: 'Dropped' }[t.status] || t.status;
  const phase = { open: 'queued', doing: 'running', done: 'done', dropped: 'dropped' }[t.status] || t.status;
  const phaseDetail = { open: 'waiting for a Temporal worker', doing: 'TaskWorkflow executing steps', done: 'TaskWorkflow complete', dropped: 'attempt cap reached' }[t.status] || 'Temporal TaskWorkflow';
  document.title = t.title + ' · HEALIX';
  document.getElementById('head').innerHTML = `
    <h1 data-s="81351bd1ac">${S.esc(t.title)}</h1>
    <div class="row" data-s="8a77e5a311"><span class="pill">${S.esc(t.agent)}</span>
      <span class="b ${t.status === 'done' ? 'ok' : t.status === 'doing' ? 'info' : 'mute'}">${state}</span>
      <span class="pill">Workflow: ${phase}</span>
      <span class="small dim">${S.ago(t.created_at)}</span></div>
    ${t.detail ? `<p class="sub" data-s="d2c171b18b">${S.esc(t.detail)}</p>` : ''}`;
  document.getElementById('stats').innerHTML = [
    ['steps taken', d.steps.length, 'one at a time'],
    ['handed on', d.children.length, d.children.length ? 'other agents picked it up' : 'kept by one agent'],
    ['progress', (t.progress || 0) + '%', t.status === 'done' ? 'finished' : 'still going'],
    ['workflow phase', phase, phaseDetail],
  ].map(([k, v, dd]) => `<div class="card stat"><div class="k">${k}</div><div class="v${String(v).length > 9 ? ' v-sm' : ''}">${v}</div><div class="d">${dd}</div></div>`).join('');

  document.getElementById('steps').innerHTML = d.steps.length ? `<div class="card">
    ${d.steps.map(s => `<div class="spread" data-s="31dff951c9">
      <div data-s="abc9d35c1d"><span class="pill">${s.n}</span>
        <div class="small" data-s="f08e50961a">${S.esc(s.thought || '(no note)')}</div></div>
      <span class="small dim">${S.clock(s.at)}</span></div>`).join('')}</div>`
    : `<div class="empty">No steps yet. A worker will pick this up.</div>`;

  document.getElementById('children').innerHTML = d.children.length ? d.children.map(c => `
    <a class="card" href="/task?id=${c.id}" data-s="fafb8d2e89">
      <div class="spread"><div><b>${S.esc(c.title)}</b>
        <div class="small dim" data-s="c00d39129e">${S.esc(c.agent)}</div></div>
        <span class="b ${c.status === 'done' ? 'ok' : 'info'}">${c.status}</span></div></a>`).join('')
    : `<div class="empty">Nothing was handed on. One agent did the whole job.</div>`;

  document.getElementById('messages').innerHTML = d.messages.length ? d.messages.map(m => `
    <div class="card" data-s="761d3addb2">
      <div class="spread"><div class="row" data-s="33fcd4c359">
        <span class="avatar" data-s="8dd186deda">${S.esc(m.from_agent.slice(0,1))}</span>
        <b class="small">${S.esc(m.from_agent)}</b><span class="dim small">→</span>
        <b class="small">${S.esc(m.to_agent || 'everyone')}</b>
        ${m.kind !== 'note' ? `<span class="pill">${S.esc(m.kind)}</span>` : ''}</div>
        <span class="small dim">${S.ago(m.at)}</span></div>
      <div class="small muted" data-s="8a77e5a311">${S.esc(m.content)}</div></div>`).join('')
    : `<div class="empty">No messages on this task.</div>`;
}

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
