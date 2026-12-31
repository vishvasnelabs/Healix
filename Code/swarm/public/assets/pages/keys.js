(async () => {
  const __state = document.getElementById('page-state');
  try {

const $ = (id) => document.getElementById(id);
const state = { keys: [], revokeId: null };
const scopeText = (s) => (Array.isArray(s) ? s.join(', ') : String(s || ''));

async function load() {
  const data = await S.get('/api/keys');
  state.keys = data.keys || [];
  $('keys-list').innerHTML = state.keys.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Existing API keys"><table class="keys-table">
    <thead><tr><th>Label</th><th>Prefix</th><th>Scopes</th><th>Created</th><th>Last used</th><th>State</th><th>Action</th></tr></thead>
    <tbody>${state.keys.map(k => `<tr>
      <td><b>${S.esc(k.name || '(unnamed)')}</b></td>
      <td class="mono">${S.esc(k.prefix)}…</td>
      <td class="mono">${S.esc(scopeText(k.scopes))}</td>
      <td>${S.stamp(k.created_at)}</td>
      <td>${k.last_used_at ? S.ago(k.last_used_at) : 'never'}</td>
      <td>${k.revoked_at ? '<span class="b bad badge-revoked">revoked</span>' : '<span class="b ok">active</span>'}</td>
      <td>${k.revoked_at ? '<span class="dim">—</span>' : `<button type="button" class="act danger" data-revoke="${S.esc(k.id)}" data-name="${S.esc(k.name || k.prefix)}">Revoke</button>`}</td>
    </tr>`).join('')}</tbody></table></div>` : '<div class="empty">No API keys yet. Create one for scripts or CI above.</div>';
  document.querySelectorAll('[data-revoke]').forEach(btn => btn.onclick = () => {
    state.revokeId = btn.dataset.revoke;
    $('revoke-text').textContent = `Revoke “${btn.dataset.name}”? The key stops working immediately; this cannot be undone.`;
    $('revoke-dialog').showModal();
  });
  loadAudit();
}
async function loadAudit() {
  try {
    const out = await S.get('/api/console/audit');
    const rows = out.audit || [];
    $('audit-list').innerHTML = rows.length ? rows.map(a => `<div class="spread" data-s="6fb69093d0">
      <div><b class="small">${S.esc(a.actor)}</b> <span class="mono small dim">${S.esc(a.action)}</span></div>
      <span class="small dim">${S.stamp(a.at)}</span></div>`).join('') : '<div class="empty">No operator actions recorded yet.</div>';
  } catch { $('audit-list').innerHTML = '<div class="empty">Audit ledger is unavailable for this account.</div>'; }
}

$('create-form').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('create-error').textContent = '';
  const name = $('key-name').value.trim();
  const scopes = [...document.querySelectorAll('input[name="scope"]:checked')].map(x => x.value);
  if (!name) { $('create-error').textContent = 'Give the key a label first.'; $('key-name').focus(); return; }
  if (!scopes.length) { $('create-error').textContent = 'Choose at least one scope.'; return; }
  $('create-btn').disabled = true;
  try {
    const out = await S.post('/api/keys', { name, scopes });
    $('key-value').textContent = out.key;
    $('reveal').hidden = false;
    $('copy-status').textContent = '';
    $('key-name').value = '';
    $('reveal').scrollIntoView({ block: 'nearest' });
    await load();
  } catch (e) { $('create-error').textContent = String(e.message || e); }
  finally { $('create-btn').disabled = false; }
});

$('key-copy').onclick = async () => {
  const val = $('key-value').textContent;
  try {
    await navigator.clipboard.writeText(val);
    $('copy-status').textContent = 'Copied to clipboard.';
  } catch {
    const r = document.createRange(); r.selectNodeContents($('key-value'));
    const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
    $('copy-status').textContent = 'Selected — press Ctrl/Cmd+C to copy.';
  }
};
$('revoke-cancel').onclick = () => $('revoke-dialog').close();
$('revoke-confirm').onclick = async () => {
  if (!state.revokeId) return;
  try {
    await S.del('/api/keys/' + encodeURIComponent(state.revokeId));
    $('revoke-dialog').close();
    state.revokeId = null;
    await load();
  } catch (e) { $('revoke-text').textContent = 'Could not revoke: ' + String(e.message || e); }
};

await load();

    if (__state) __state.hidden = true;
  } catch (__err) {
    window.showPageError?.(__err);
  }
})();
