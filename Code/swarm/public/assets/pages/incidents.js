(async () => {
  const __state = document.getElementById('page-state');
  try {

const [inc, subs] = await Promise.all([S.get('/api/incidents'), S.get('/api/subjects')]);
const sel = document.getElementById('f-subject');
subs.subjects.forEach(s => sel.insertAdjacentHTML('beforeend', `<option value="${s.slug}">${S.esc(s.name)}</option>`));

const draw = () => {
  const st = document.getElementById('f-status').value;
  const su = document.getElementById('f-subject').value;
  const q = document.getElementById('f-q').value.toLowerCase();
  const rows = inc.incidents.filter(i =>
    (!st || i.status === st) && (!su || i.slug === su) && (!q || (i.title||'').toLowerCase().includes(q)));
  document.getElementById('list').innerHTML = `<div class="table-scroll" tabindex="0" role="region" aria-label="Incidents table"><table class="incidents-table"><thead><tr><th>incident</th><th>subject</th>
    <th>severity</th><th>status</th><th class="num">steps</th><th>age</th><th>pull request</th></tr></thead><tbody>${
    rows.map(i => `<tr data-href="/incident?id=${i.id}" class="row-link">
      <td><b>${S.esc(S.clean(i.title, 72))}</b><div class="small dim mono">${S.esc(i.kind||'')} · ${S.esc(i.fingerprint||'').slice(0,24)}</div></td>
      <td>${S.esc(i.subject || i.slug || '')}</td>
      <td>${S.sevBadge(i.severity)}</td>
      <td>${S.statusBadge(i.status)}</td>
      <td class="num">${i.steps||0}</td>
      <td class="dim small">${S.ago(i.first_seen)}</td>
      <td>${i.pr_number ? `<a href="${S.esc(i.pr_url||'#')}" target="_blank" data-stop="1">#${i.pr_number}</a>` : '<span class="dim">—</span>'}</td>
    </tr>`).join('') || '<tr><td colspan="7"><div class="empty">No incidents match.</div></td></tr>'}</tbody></table></div>`;
};
['f-status','f-subject','f-q'].forEach(id => document.getElementById(id).addEventListener('input', draw));
draw();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
