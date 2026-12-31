(async () => {
  const $ = (id) => document.getElementById(id);
  const stateEl = $('page-state');
  let pendingDecision = null;

  const slaBadge = (a) => {
    if (a.escalated_at) return `<span class="sla-badge bad" data-sla="${S.esc(a.sla_due_at || '')}">SLA breached · escalated ${S.stamp(a.escalated_at)}</span>`;
    if (!a.sla_due_at) return '<span class="sla-badge">SLA deadline not set</span>';
    const left = new Date(a.sla_due_at).getTime() - Date.now();
    const cls = left < 0 ? 'bad' : left < 60 * 60 * 1000 ? 'warn' : 'ok';
    return `<span class="sla-badge ${cls}" data-sla="${S.esc(a.sla_due_at)}">SLA ${S.esc(S.countdown(a.sla_due_at))}</span>`;
  };
  const expiryBadge = (a) => a.expires_at
    ? `<span class="sla-badge ${new Date(a.expires_at).getTime() < Date.now() ? 'bad' : ''}" data-expiry="${S.esc(a.expires_at)}">Expires ${S.esc(S.countdown(a.expires_at))}</span>`
    : '<span class="sla-badge">No expiry set</span>';

  const renderPending = (pending) => {
    $('pending').innerHTML = pending.length ? pending.map(a => {
      const stg = a.payload && a.payload.staging;
      const stagingLine = stg
        ? `Staging ${S.esc(stg.status || 'unknown')} · ${Number(stg.canary_paths || 0)} canary path(s)${stg.health_ms ? ' · health ' + S.num(stg.health_ms) + ' ms' : ''}`
        : 'Staging result not recorded on this request';
      return `<div class="card approval-card">
        <div class="spread approval-spread">
          <div class="approval-main">
            <div class="row approval-title-row">
              <span class="lvl l${S.esc(a.level || 4)}">L${S.esc(a.level || 4)}</span>
              <b class="approval-headline">${S.esc(a.title || 'Approval request')}</b>
            </div>
            <div class="small muted approval-meta">${S.esc(a.subject_name || '')}${a.incident_title ? ' · <a href="/incident?id=' + encodeURIComponent(a.incident_id) + '">' + S.esc(String(a.incident_title).slice(0, 90)) + '</a>' : ''}</div>
            <div class="small dim approval-detail">${S.esc(a.detail || '')}</div>
            <div class="small approval-meta"><b>Impact:</b> <span class="muted">${S.esc(a.impact || '')}</span></div>
            <div class="small dim approval-detail">Requested by ${S.esc(a.requested_by || 'Swarm')} · waiting ${S.ago(a.created_at)}</div>
            <div class="small dim approval-detail">${stagingLine}</div>
            <div class="approval-sla-row">${slaBadge(a)} ${expiryBadge(a)}${a.workflow_id ? `<span class="pill">workflow ${S.esc(String(a.workflow_id).slice(0, 24))}…</span>` : ''}</div>
          </div>
          <div class="approval-actions">
            <button type="button" class="act" data-decide="approve" data-id="${S.esc(a.id)}">Approve</button>
            <button type="button" class="act danger" data-decide="reject" data-id="${S.esc(a.id)}">Reject</button>
          </div>
        </div>
      </div>`;
    }).join('') : '<div class="card approval-empty"><span class="small muted">Nothing waiting. Approvals appear here when a critical or high-level bug has a rehearsed fix ready for production.</span></div>';

    document.querySelectorAll('[data-decide]').forEach(btn => btn.onclick = () => {
      const id = btn.dataset.id;
      const approval = pending.find(x => String(x.id) === String(id));
      pendingDecision = { id, kind: btn.dataset.decide, title: approval?.title || 'this request' };
      const kind = pendingDecision.kind;
      $('decide-title').textContent = kind === 'approve' ? 'Approve this promotion?' : 'Reject this promotion?';
      $('decide-text').textContent = `${kind === 'approve' ? 'Approve' : 'Reject'} “${pendingDecision.title}”. ` +
        (kind === 'approve' ? 'The workflow will continue to production promotion on your confirmation.' : 'The incident will close as wontfix; nothing will be promoted.');
      $('decide-confirm').textContent = kind === 'approve' ? 'Approve and continue' : 'Reject request';
      $('decide-confirm').className = 'act ' + (kind === 'approve' ? 'primary' : 'danger');
      $('decide-comment').value = '';
      $('decide-dialog').showModal();
      $('decide-comment').focus();
    });
  };

  const renderHistory = (history) => {
    $('history').innerHTML = history.length ? history.map(a => `
      <div class="approval-history-row">
        <div class="approval-history-col">
          <div class="row approval-title-row"><span class="lvl l${S.esc(a.level || 4)}">L${S.esc(a.level || 4)}</span>
            <b class="small">${S.esc(a.title || 'Approval')}</b></div>
          <div class="small dim approval-detail">${S.esc(a.subject_name || '')}${a.decided_by ? ' · decided by ' + S.esc(a.decided_by) : ''}${a.note ? ' · ' + S.esc(a.note) : ''}${a.escalated_at ? ' · escalated ' + S.stamp(a.escalated_at) : ''}</div>
        </div>
        <div class="row approval-history-side">
          <span class="b ${a.status === 'approved' ? 'ok' : 'bad'}">${S.esc(a.status)}</span>
          <span class="small dim">${S.esc(S.ago(a.decided_at || a.created_at))}</span>
        </div>
      </div>`).join('') : '<div class="small muted history-empty">No decisions yet.</div>';
  };

  const tick = () => {
    document.querySelectorAll('[data-sla]').forEach(el => {
      const iso = el.dataset.sla;
      if (!iso || el.textContent.startsWith('SLA breached')) return;
      el.textContent = 'SLA ' + S.countdown(iso);
    });
    document.querySelectorAll('[data-expiry]').forEach(el => {
      el.textContent = 'Expires ' + S.countdown(el.dataset.expiry);
    });
  };

  async function load() {
    const data = await S.get('/api/approvals');
    const approvals = data.approvals || [];
    renderPending(approvals.filter(a => a.status === 'pending'));
    renderHistory(approvals.filter(a => a.status !== 'pending'));
  }

  $('decide-cancel').onclick = () => { $('decide-dialog').close(); pendingDecision = null; };
  $('decide-confirm').onclick = async () => {
    if (!pendingDecision) return;
    const btn = $('decide-confirm');
    btn.disabled = true;
    try {
      await S.post(`/api/approvals/${encodeURIComponent(pendingDecision.id)}/${pendingDecision.kind}`, { note: $('decide-comment').value.trim() });
      $('decide-dialog').close();
      pendingDecision = null;
      $('action-note').textContent = 'Decision recorded and the workflow was notified.';
      await load();
      tick();
    } catch (e) {
      $('decide-text').textContent = 'Could not record the decision: ' + String(e.message || e);
    } finally { btn.disabled = false; }
  };
  setInterval(tick, 30000);

  try {
    await load();
    if (stateEl) stateEl.hidden = true;
  } catch (e) {
    window.showPageError?.(e);
  }
})();
