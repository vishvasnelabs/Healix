(async () => {
  const __state = document.getElementById('page-state');
  try {

const [sw, subs] = await Promise.all([S.get('/api/swarm'), S.get('/api/subjects')]);
const llm = await S.get('/api/settings/llm').catch(() => ({ models: [] }));
const agents = sw.agents || [];
const projects = subs.subjects || [];
const projSel = document.getElementById('project');
const mode = document.getElementById('mode');
const msgs = document.getElementById('msgs');
const scroll = document.getElementById('scroll');
const chips = document.getElementById('chips');

/* a project's chat has its own address: /p/<slug>/chat */
const pathSlug = (location.pathname.match(/^\/p\/([\w.-]+)\/chat\/?$/) || [])[1] || '';
const fixed = pathSlug || new URLSearchParams(location.search).get('project') || '';
let scope = fixed || (projects[0]?.slug || '');

projects.forEach(s => projSel.insertAdjacentHTML('beforeend',
  `<option value="${S.esc(s.slug)}">${S.esc(s.name)}</option>`));
projSel.value = scope;

const project = () => projects.find(p => p.slug === scope) || null;

const paint = () => {
  const p = project();
  const initial = (p?.name || 'S').trim().slice(0, 1).toUpperCase();
  document.getElementById('pavat').textContent = initial;
  document.getElementById('pavat2').textContent = initial;
  document.getElementById('title').textContent = p ? (p.name + (fixed ? ' · Chat' : '')) : (fixed ? fixed : 'Chats');
  document.title = (p ? p.name : 'Chat') + ' · Chat · HEALIX';

  const meta = document.getElementById('meta');
  if (p) {
    const open = Number(p.open_incidents || 0);
    const checks = (p.checks || []).length;
    meta.innerHTML = [
      `<span class="b ${open ? 'bad' : 'ok'}">${open ? open + ' open incident' + (open === 1 ? '' : 's') : 'healthy'}</span>`,
      `<span class="b mute">${checks} check${checks === 1 ? '' : 's'}</span>`,
      p.repo ? `<span>${S.esc(p.repo)}</span>` : '',
      p.health_url ? `<span class="dotsep">·</span><span data-s="ef66992140">${S.esc(String(p.health_url).replace(/^https?:\/\//, ''))}</span>` : '',
    ].filter(Boolean).join(' ');
    document.getElementById('ptitle').textContent = p.name;
    document.getElementById('psub').textContent = (p.repo || 'project') + ' · conversation';
  } else {
    meta.innerHTML = `<span>Pick a project to open its conversation.</span>`;
  }

  const openBtn = document.getElementById('openProject');
  if (p) { openBtn.style.display = ''; openBtn.href = '/project?slug=' + encodeURIComponent(scope); }

  if (fixed) {
    projSel.style.display = 'none';
    document.getElementById('crumbName').style.display = '';
    const crumb = document.getElementById('crumbLink');
    crumb.textContent = p?.name || fixed;
    crumb.href = '/project?slug=' + encodeURIComponent(scope);
  }
};

let current = agents.find(a => a.name === 'Orchestrator')?.name || agents[0]?.name || 'Swarm';

/* a choice of models when the provider offers more than one */
const modelSel = document.getElementById('modelSel');
const models = Array.isArray(llm.models) ? llm.models : [];
if (models.length > 1) {
  modelSel.innerHTML = models.map(m => `<option value="${S.esc(m)}">${S.esc(m)}</option>`).join('');
  modelSel.value = models.includes(llm.model) ? llm.model : models[0];
  modelSel.style.display = '';
}

const drawChips = () => {
  chips.innerHTML = agents.map(a => `
    <span class="chip ${a.name === current ? 'on' : ''}" data-a="${S.esc(a.name)}">${S.esc(a.name)}</span>`).join('') +
    `<span class="chip ghost" id="newagent">+ New agent</span>`;
  chips.querySelectorAll('[data-a]').forEach(el => el.onclick = () => { current = el.dataset.a; drawChips(); });
  const na = document.getElementById('newagent');
  if (na) na.onclick = () => {
    const box = document.getElementById('msg');
    box.value = 'Create an agent called ';
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
  };
};

const bubble = (c) => {
  const me = c.role === 'operator';
  if (c.kind === 'result') {
    return `<div class="msg"><span class="av">${S.esc((c.agent || current).slice(0, 1))}</span>
      <div class="body"><div class="txt" data-s="cfa1ecf568">
        <div class="did ${c.ok === false ? 'bad' : ''}"><div class="h">${S.esc((c.action || 'action').replace(/_/g, ' '))}</div>${S.esc(c.content)}</div>
      </div><div class="meta">${S.clock(c.at)}</div></div></div>`;
  }
  return `<div class="msg ${me ? 'me' : ''}">
    <span class="av">${me ? 'You' : S.esc((c.agent || '?').slice(0, 1))}</span>
    <div class="body"><div class="txt">${S.esc(c.content)}</div>
      <div class="meta">${me ? 'you' : S.esc(c.agent)} · ${S.clock(c.at)}</div>
    </div></div>`;
};

const SUGGESTIONS = ['Check everything', 'What is broken right now?', 'Summarise the open incidents', 'Show the last deployments'];
const welcome = (p) => `
  <div class="cx-welcome">
    <div class="wav">${S.esc((p?.name || 'S').trim().slice(0, 1).toUpperCase())}</div>
    <h3>Chat about ${S.esc(p?.name || 'this project')}</h3>
    <p>Ask about its health, incidents and deployments, or tell an agent what to do.</p>
    <div class="cx-sugs">${SUGGESTIONS.map(s => `<button class="cx-sug" type="button" data-sug="${S.esc(s)}">${S.esc(s)}</button>`).join('')}</div>
  </div>`;

const wireSugs = () => {
  msgs.querySelectorAll('[data-sug]').forEach(b => b.onclick = () => {
    const box = document.getElementById('msg');
    box.value = b.dataset.sug;
    box.focus();
    box.style.height = 'auto';
    box.style.height = Math.min(box.scrollHeight, 150) + 'px';
  });
};

const load = async () => {
  if (!scope) {
    msgs.innerHTML = `<div class="empty">No project yet. <a href="/connect" data-s="ca4174a065">Connect a project</a> and its conversation opens here.</div>`;
    return;
  }
  const { chats } = await S.get('/api/chats?project=' + encodeURIComponent(scope));
  if (chats.length) msgs.innerHTML = chats.map(bubble).join('');
  else { msgs.innerHTML = welcome(project()); wireSugs(); }
  scroll.scrollTop = scroll.scrollHeight;
};

const typing = (on) => {
  document.getElementById('typing')?.remove();
  if (!on) return;
  const el = document.createElement('div');
  el.id = 'typing';
  el.className = 'msg';
  el.innerHTML = `<span class="av">${S.esc((current || 'S').slice(0, 1))}</span><div class="body">
    <div class="txt" data-s="f261655b5c"><div class="typing"><i></i><i></i><i></i></div></div></div>`;
  msgs.appendChild(el);
  scroll.scrollTop = scroll.scrollHeight;
};

const send = async () => {
  const box = document.getElementById('msg');
  const text = box.value.trim();
  if (!text || !scope) return;
  const esc = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const tagged = agents.find(a => new RegExp('@' + esc(a.name) + '\\b', 'i').test(text));
  if (tagged) { current = tagged.name; drawChips(); }
  box.value = ''; box.style.height = 'auto';
  document.getElementById('mention').style.display = 'none';
  if (msgs.querySelector('.cx-welcome')) msgs.innerHTML = '';
  msgs.insertAdjacentHTML('beforeend', bubble({ role: 'operator', agent: current, content: text, at: new Date().toISOString() }));
  scroll.scrollTop = scroll.scrollHeight;
  typing(true);
  document.getElementById('send').disabled = true;
  try {
    const out = await S.post('/api/chat', { agent: current, message: text, project: scope, model: modelSel.style.display === 'none' ? undefined : modelSel.value });
    typing(false);
    msgs.insertAdjacentHTML('beforeend', (out.messages || []).filter(m => m.role !== 'operator').map(bubble).join(''));
    const md = document.getElementById('mode');
    if (md) { if (out.offline) { md.textContent = 'Basic mode'; md.style.display = ''; } else md.style.display = 'none'; }
    scroll.scrollTop = scroll.scrollHeight;
    const fresh = await S.get('/api/swarm');
    if ((fresh.agents || []).length !== agents.length) { agents.length = 0; agents.push(...fresh.agents); drawChips(); }
  } catch (err) {
    typing(false);
    msgs.insertAdjacentHTML('beforeend', bubble({ role: 'agent', agent: current, kind: 'result', ok: false,
      action: 'error', content: String(err.message || err), at: new Date().toISOString() }));
    scroll.scrollTop = scroll.scrollHeight;
  } finally { document.getElementById('send').disabled = false; }
};

projSel.addEventListener('change', () => {
  if (fixed) return;
  scope = projSel.value;
  paint();
  load();
});
document.getElementById('send').onclick = send;
document.getElementById('msg').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
});
/* @ in the composer offers the agents to tag */
const mentionBox = document.getElementById('mention');
const box = document.getElementById('msg');
const putMention = (name) => {
  const pos = box.selectionStart;
  const before = box.value.slice(0, pos).replace(/@[\w-]*$/, '@' + name + ' ');
  box.value = before + box.value.slice(pos);
  box.focus();
  box.selectionStart = box.selectionEnd = before.length;
  mentionBox.style.display = 'none';
};
const paintMentions = () => {
  const pos = box.selectionStart;
  const m = box.value.slice(0, pos).match(/@([\w-]*)$/);
  if (!m) { mentionBox.style.display = 'none'; return; }
  const q = m[1].toLowerCase();
  const hits = agents.filter(a => a.name.toLowerCase().startsWith(q)).slice(0, 6);
  if (!hits.length) { mentionBox.style.display = 'none'; return; }
  mentionBox.innerHTML = `<div class="mh">Tag an agent</div>` + hits.map(a =>
    `<div class="mi" data-mention="${S.esc(a.name)}"><span class="avatar" data-s="6b205974d2">${S.esc(a.name.slice(0,1))}</span>${S.esc(a.name)}</div>`).join('');
  mentionBox.style.display = '';
  mentionBox.querySelectorAll('[data-mention]').forEach(el => el.onmousedown = (ev) => { ev.preventDefault(); putMention(el.dataset.mention); });
};
box.addEventListener('input', (e) => {
  e.target.style.height = 'auto';
  e.target.style.height = Math.min(e.target.scrollHeight, 150) + 'px';
  paintMentions();
});
box.addEventListener('keyup', (e) => { if (['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) paintMentions(); });
box.addEventListener('blur', () => setTimeout(() => { mentionBox.style.display = 'none'; }, 120));
paint();
drawChips();
load();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
