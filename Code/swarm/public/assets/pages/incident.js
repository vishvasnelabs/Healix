(async () => {
  const stateEl = document.getElementById('page-state');
  try {
    const id = new URLSearchParams(location.search).get('id');
    const $ = (x) => document.getElementById(x);
    if (!id) {
      $('panel').innerHTML = '<div class="empty">Pick an incident from <a href="/problems">the list</a>.</div>';
      $('tabs').hidden = true;
      if (stateEl) stateEl.hidden = true;
      return;
    }
    const d = await S.get('/api/thread/' + encodeURIComponent(id));
    const i = d.incident;
    document.title = i.title + ' · HEALIX';

    let wf = null, wfError = null;
    try { wf = await S.get('/api/incidents/' + encodeURIComponent(id) + '/workflow'); }
    catch (e) { wfError = /no workflow/i.test(String(e.message || '')) ? null : String(e.message || e); }

    const approvals = d.approvals || [];
    const latestApproval = approvals[0] || null;
    const pendingWf = wf && wf.pendingApproval && wf.pendingApproval.waiting;
    const waiting = Boolean(pendingWf || wf?.waitingFor === 'approval' || wf?.waitingFor === 'approval-escalated' || i.status === 'staged' && latestApproval?.status === 'pending');
    const slaDue = wf?.pendingApproval?.slaDueAt || wf?.slaDueAt || (latestApproval?.status === 'pending' ? latestApproval.sla_due_at : null);

    const workflowChip = wf
      ? `<span class="workflow-chip ${waiting ? 'waiting' : ''}">Workflow: ${S.esc(wf.state || 'unknown')}${wf.step ? ' · ' + S.esc(wf.step) : ''}${waiting ? ' · waiting for approval' : ''}${slaDue ? ' · SLA ' + S.esc(S.countdown(slaDue)) : ''}</span>`
      : wfError ? `<span class="workflow-chip">Workflow state unavailable: ${S.esc(wfError.slice(0, 90))}</span>`
      : `<span class="workflow-chip">Workflow: not started</span>`;

    const h = i.hypothesis;
    const p = i.patch || {};
    const warden = p.warden;
    const verifier = p.verifier;
    const staging = (d.deployments || []).filter(x => x.env === 'staging').at(-1) || (d.deployments || []).at(-1);

    const evidence = Array.isArray(h?.evidence) ? h.evidence.map(e => `<li>${S.esc(e.text || e.kind || '')}</li>`).join('') : '';
    const diagCard = h ? `<div class="room-card">
        <h3>Diagnosis</h3>
        <div class="big">${S.esc(h.verdict || 'unknown')} · confidence ${Number(h.confidence ?? 0).toFixed(2)}${h.floor != null ? ' <span class="small muted">(floor ' + Number(h.floor).toFixed(2) + ')</span>' : ''}</div>
        <div class="meta">${S.esc(h.cause || 'No cause recorded')}${h.suspect ? ' · suspect ' + S.esc(h.suspect.name || h.suspect.file || '') : ''}</div>
        ${evidence ? `<ul class="small muted evidence-list">${evidence}</ul>` : ''}
      </div>` : `<div class="room-card"><h3>Diagnosis</h3><div class="empty">No diagnosis recorded yet.</div></div>`;

    const patchCard = `<div class="room-card">
        <h3>Patch &amp; gates</h3>
        ${p.path || p.find || p.replace ? `<div class="big mono">${S.esc(p.path || '')}${p.strategy ? ' · ' + S.esc(p.strategy) : ''}</div>` : '<div class="meta">No patch proposed yet.</div>'}
        ${p.explanation ? `<div class="meta">${S.esc(p.explanation)}</div>` : ''}
        ${p.find ? `<div class="lbl">find</div><div class="bubble prompt">${S.esc(p.find)}</div><div class="lbl">replace</div><div class="bubble answer">${S.esc(p.replace || '')}</div>` : ''}
        ${warden ? `<div class="lbl">Warden gate</div><div class="meta"><span class="b ${warden.pass ? 'ok' : 'bad'}">${warden.pass ? 'passed' : 'blocked'}</span> ${S.esc(warden.changed != null ? warden.changed + ' changed line(s)' : '')}${Array.isArray(warden.findings) && warden.findings.length ? ' · ' + warden.findings.map(f => S.esc(f.message || f.gate || '')).join('; ') : ''}</div>` : ''}
        ${verifier ? `<div class="lbl">Verifier</div><div class="meta"><span class="b ${verifier.ok ? 'ok' : 'bad'}">${verifier.ok ? (verifier.ran ? 'tests passed' : 'tests not required') : 'failed'}</span>${verifier.output ? ' · ' + S.esc(String(verifier.output).slice(0, 220)) : ''}</div>` : ''}
      </div>`;

    const rehearsalCard = `<div class="room-card">
        <h3>Rehearsal / releases</h3>
        ${staging ? `<div class="big">${S.esc(staging.env || 'deploy')} · ${S.esc(staging.status || 'unknown')}</div>
          <div class="meta">${staging.health_ms ? 'health ' + S.num(staging.health_ms) + ' ms · ' : ''}${S.ago(staging.started_at)}${staging.error ? ' · ' + S.esc(String(staging.error).slice(0, 160)) : ''}</div>
          ${Array.isArray(staging.canary) && staging.canary.length ? `<div class="meta">canary: ${staging.canary.map(c => S.esc(c.path || '') + ' ' + (c.status ?? '') + (c.bad ? ' ✗' : ' ✓')).join(', ')}</div>` : ''}` : '<div class="empty">Not rehearsed yet.</div>'}
      </div>`;

    const approvalCard = latestApproval
      ? `<div class="room-card">
          <h3>Approval</h3>
          <div class="big"><span class="b ${latestApproval.status === 'approved' ? 'ok' : latestApproval.status === 'pending' ? 'warn' : 'bad'}">${S.esc(latestApproval.status)}</span> ${latestApproval.level ? 'L' + S.esc(latestApproval.level) : ''}</div>
          <div class="meta">${S.esc(latestApproval.title || '')}${latestApproval.requested_by ? ' · requested by ' + S.esc(latestApproval.requested_by) : ''}</div>
          ${latestApproval.status === 'pending'
            ? `<div class="meta">${latestApproval.escalated_at ? 'SLA breached · escalated ' + S.esc(S.stamp(latestApproval.escalated_at)) : latestApproval.sla_due_at ? 'SLA ' + S.esc(S.countdown(latestApproval.sla_due_at)) : 'SLA deadline not set'}${latestApproval.expires_at ? ' · expires ' + S.esc(S.countdown(latestApproval.expires_at)) : ''}</div><div class="meta"><a href="/approvals">Review in Approvals →</a></div>`
            : `<div class="meta">${latestApproval.decided_by ? 'decided by ' + S.esc(latestApproval.decided_by) : ''}${latestApproval.note ? ' · ' + S.esc(latestApproval.note) : ''}</div>`}
          ${i.needs_human ? `<div class="meta note-bad">Needs a person: ${S.esc(i.needs_human)}</div>` : ''}
        </div>`
      : `<div class="room-card"><h3>Approval</h3><div class="empty">No approval requested for this incident.</div></div>`;

    $('head').innerHTML = `
      <div class="row incident-head-row">${S.statusBadge(i.status)} ${S.sevBadge(i.severity)}
        <span class="pill">${S.esc(i.kind || 'signal')}</span>
        <span class="pill">${S.esc(i.subject || i.slug || '')}</span>
        ${i.pr_number ? `<a class="pill" href="${S.esc(i.pr_url)}" target="_blank" rel="noopener">PR #${i.pr_number} ↗</a>` : ''}
        ${workflowChip}</div>
      <p class="sub incident-sub">Opened ${S.ago(i.first_seen)} · last checked ${S.ago(i.last_seen)}</p>
      <p class="sub">The swarm took ${d.steps.length} step${d.steps.length === 1 ? '' : 's'} on this${d.calls.length ? ` and spoke to the model ${d.calls.length} time${d.calls.length === 1 ? '' : 's'}` : ''}.</p>
      ${waiting ? '<div class="kill-banner approval-banner"><strong>Waiting for approval</strong> — promotion is paused until a person decides. <a href="/approvals">Open Approvals →</a></div>' : ''}
      <div class="room-grid">${diagCard}${patchCard}${rehearsalCard}${approvalCard}</div>`;

    $('n-calls').textContent = d.calls.length;
    $('n-steps').textContent = d.steps.length;

    const timeline = [...d.steps.map(s => ({ ...s, _t: s.created_at })), ...d.runs.map(r => ({ ...r, _t: r.at }))]
      .sort((a, b) => new Date(a._t) - new Date(b._t));
    const codeSteps = d.steps.filter(s => s.payload && (s.payload.find || s.payload.patch || s.payload.diff || s.payload.branch || s.payload.gate || s.payload.replace));

    const panels = {
      conversation: () => S.chat(d.calls, { incident: true }),
      timeline: () => timeline.length ? `<div class="card">${timeline.map(t => `
          <div class="spread timeline-row">
            <div><b class="small">${S.esc(t.agent)}</b> <span class="mono dim small">${S.esc(t.action)}</span>
              <div class="small muted">${S.esc(t.summary || '')}</div></div>
            <div class="small dim mono timeline-time">${S.stamp(t._t)}</div></div>`).join('')}</div>`
        : '<div class="empty">No steps recorded.</div>',
      code: () => codeSteps.length ? codeSteps.map(s => `<div class="card code-card">
          <div class="spread"><div><b>${S.esc(s.agent)}</b> <span class="pill">${S.esc(s.action)}</span></div>
            <span class="small dim">${S.stamp(s.created_at)}</span></div>
          <p class="small muted code-summary">${S.esc(s.summary || '')}</p>
          ${s.payload.find ? `<div class="lbl">find</div><div class="bubble prompt">${S.esc(s.payload.find)}</div>
             <div class="lbl">replace</div><div class="bubble answer">${S.esc(s.payload.replace || '')}</div>` : ''}
          ${s.payload.branch ? `<div class="lbl">branch</div><div class="pill">${S.esc(s.payload.branch)}</div>` : ''}
          <div class="lbl">payload</div>
          <div class="bubble prompt code-payload">${S.esc(JSON.stringify(s.payload, null, 2))}</div>
        </div>`).join('') : '<div class="empty">No patch or gate step on this incident.</div>',
      deployments: () => d.deployments.length ? `<div class="card table-card"><div class="table-scroll"><table>
          <thead><tr><th>sha</th><th>env</th><th>status</th><th class="num">health</th><th>when</th><th>note</th></tr></thead><tbody>
          ${d.deployments.map(x => `<tr><td class="mono">${S.esc((x.sha || '').slice(0, 8))}</td><td>${S.esc(x.env || '')}</td>
            <td>${S.statusBadge(x.status)}</td><td class="num">${x.health_ms ? S.num(x.health_ms) + ' ms' : '—'}</td>
            <td class="dim small">${S.ago(x.started_at)}</td><td class="small muted">${S.esc((x.error || '').slice(0, 90))}</td></tr>`).join('')}
          </tbody></table></div></div>` : '<div class="empty">This incident never reached a deployment.</div>',
    };

    const note = $('actnote');
    const say = (msg, bad) => { note.textContent = msg; note.className = 'small ' + (bad ? 'note-bad' : 'note-ok'); };
    document.querySelectorAll('#actions .act').forEach(btn => btn.onclick = async () => {
      const kind = btn.dataset.act;
      btn.disabled = true; say(`${kind}…`);
      try {
        const out = await S.post('/api/incidents/' + encodeURIComponent(id) + '/' + kind, {});
        const bits = [];
        const hh = out.hypothesis || out.diagnosis;
        if (hh) bits.push(`verdict ${hh.verdict} · confidence ${Number(hh.confidence ?? 0).toFixed(2)} · ${hh.suspect?.name || hh.file || 'no suspect'}`);
        if (out.plan) bits.push(`${(out.plan.steps || []).length} steps planned`);
        if (out.patch) bits.push(out.patch.ok ? `patch ready on ${out.patch.branch}` : `refused: ${out.patch.reason || 'gate'}`);
        if (out.pr_url) bits.push(`PR ${out.pr_url}`);
        say(bits.join(' · ') || `${kind} finished`, Boolean(hh && hh.verdict === 'insufficient'));
        setTimeout(() => location.reload(), 900);
      } catch (e) {
        say(String(e.message || e), true);
      } finally { btn.disabled = false; }
    });

    const show = () => {
      const t = (location.hash || '#conversation').slice(1);
      const key = panels[t] ? t : 'conversation';
      document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.dataset.t === key));
      $('panel').innerHTML = panels[key]();
    };
    window.addEventListener('hashchange', show);
    show();
    setInterval(() => {
      document.querySelectorAll('[data-sla]').forEach(el => { if (el.dataset.sla) el.textContent = 'SLA ' + S.countdown(el.dataset.sla); });
      const chip = document.querySelector('.workflow-chip.waiting');
      if (chip && slaDue) chip.textContent = `Workflow: ${wf.state || 'running'}${wf.step ? ' · ' + wf.step : ''} · waiting for approval · SLA ${S.countdown(slaDue)}`;
    }, 30000);
    if (stateEl) stateEl.hidden = true;
  } catch (e) {
    window.showPageError?.(e);
  }
})();
