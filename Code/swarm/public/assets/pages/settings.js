(async () => {
  const $ = (id) => document.getElementById(id);
  const stateEl = $('page-state');
  try {
    const [sw, subs, cfg] = await Promise.all([S.get('/api/swarm'), S.get('/api/subjects'), S.get('/api/settings/llm')]);
    let overview = null, overviewError = null;
    try { overview = await S.get('/api/llm/overview'); }
    catch (e) { overviewError = String(e.message || e); }

    // ── kill switch (guarded confirmation; backend writes console_audit) ──
    let writes = Boolean(sw.writes);
    const label = $('state'), btn = $('toggle');
    const paintSwitch = () => {
      label.textContent = writes ? 'It is watching and can prepare fixes.' : 'It is watching, but will not change anything.';
      btn.textContent = writes ? 'Pause fixing' : 'Allow fixing';
      btn.classList.toggle('danger', writes);
    };
    paintSwitch();
    btn.onclick = () => {
      const next = !writes;
      $('kill-title').textContent = next ? 'Allow writes again?' : 'Pause all writes?';
      $('kill-text').textContent = next
        ? 'The swarm will be able to write branches, open pull requests, rehearse and promote again. Only continue if you have reviewed why it was paused.'
        : 'The swarm will stop writing branches, opening pull requests, rehearsing and promoting. It will keep watching and reporting; existing pending approvals remain queued. You can undo this here at any time.';
      $('kill-confirm').textContent = next ? 'Allow writes' : 'Pause writes';
      $('kill-confirm').className = 'act ' + (next ? 'primary' : 'danger');
      $('kill-dialog').showModal();
    };
    $('kill-cancel').onclick = () => $('kill-dialog').close();
    $('kill-confirm').onclick = async () => {
      const c = $('kill-confirm');
      c.disabled = true;
      try {
        const out = await S.post('/api/swarm/writes', { on: !writes, confirm: true });
        writes = Boolean(out.writes);
        paintSwitch();
        $('kill-dialog').close();
        setTimeout(() => location.reload(), 350);
      } catch (e) {
        $('kill-text').textContent = 'Could not change the kill switch: ' + String(e.message || e);
      } finally { c.disabled = false; }
    };

    // ── projects watched ──
    $('subjects').innerHTML = (subs.subjects || []).length
      ? subs.subjects.map(s => `<div class="spread subject-row"><span>${S.esc(s.name)}</span><span class="b ${s.open_incidents ? 'bad' : 'ok'}">${s.open_incidents ? s.open_incidents + ' open' : 'fine'}</span></div>`).join('')
      : '<div class="empty">No projects yet.</div>';

    // ── LLM Brain overview + provider form (no key echo) ──
    const note = (m, bad) => { const n = $('llmNote'); n.textContent = m; n.className = 'small ' + (bad ? 'note-bad' : 'note-ok'); };
    const box = (k, v, d = '') => `<div class="summary-box"><div class="k">${S.esc(k)}</div><div class="v">${S.esc(v)}</div>${d ? `<div class="d">${S.esc(d)}</div>` : ''}</div>`;

    const paint = (c, ov, err) => {
      $('llmName').value = c.name || '';
      $('llmUrl').value = c.url || '';
      $('llmModel').value = c.model || '';
      $('llmModels').value = (c.models || []).join(', ');
      const badge = $('llmBadge');
      badge.textContent = c.hasKey || c.hasUrl ? (c.name || c.model || 'configured') : 'not configured';
      badge.className = 'b ' + (c.hasKey ? 'ok' : 'mute');

      const oc = ov?.config || {};
      const keyText = oc.hasKey || c.hasKey
        ? `configured${oc.keyHint || c.keyHint ? ' (' + S.esc(oc.keyHint || c.keyHint) + ')' : ''}`
        : 'not configured — add OPENCODE_GO_API_KEY / SWARM_LLM_KEY to the secret file';
      $('llm-summary').innerHTML = [
        box('Provider', oc.provider || c.name || 'not configured'),
        box('Base URL', oc.url || c.url || 'not configured'),
        box('API key', keyText, 'Secret values are never sent back to the page.'),
        box('Allow-list', (oc.models || c.models || []).join(', ') || 'not restricted (local/loopback only)', 'Outside allow-list = refused and audited.'),
      ].join('');

      if (err || !ov) {
        $('llm-error').textContent = 'LLM overview unavailable: ' + (err || 'no data');
        $('llm-purposes').innerHTML = '<div class="empty">Purpose/model contracts are unavailable while the overview endpoint fails.</div>';
        $('llm-budget').innerHTML = '<div class="empty">Budget usage is unavailable.</div>';
        $('llm-metrics').textContent = '';
        return;
      }
      $('llm-error').textContent = '';
      const rows = Object.entries(ov.purposes || {});
      $('llm-purposes').innerHTML = rows.length ? `<div class="table-scroll" tabindex="0" role="region" aria-label="Purpose contracts"><table class="data-table">
        <thead><tr><th>Purpose</th><th>Tier</th><th>Model</th><th>Timeout</th><th>Max tokens</th></tr></thead>
        <tbody>${rows.map(([p, x]) => `<tr><td class="mono">${S.esc(p)}</td><td>${S.esc(x.tier)}</td><td>${x.model ? S.esc(x.model) : '<span class="note-bad">not configured</span>'}</td><td>${S.num(x.timeoutMs)} ms</td><td class="num">${S.num(x.maxTokens)}</td></tr>`).join('')}</tbody></table></div>`
        : '<div class="empty">No purpose contracts found.</div>';
      const u = ov.usage || {}, lim = ov.limits || {};
      $('llm-budget').innerHTML = [
        box('Organisation today', `${S.num(u.todayCalls)} / ${S.num(lim.orgDailyCalls)} calls`, `Cost today $${Number(u.todayCostUsd || 0).toFixed(4)} / $${lim.orgDailyUsd}`),
        box('Provider 5-hour window', `${S.num(u.provider5h)} / ${S.num(lim.provider5hCalls)}`, 'Rolling window; Go resets its own cap as well.'),
        box('Provider 7-day window', `${S.num(u.providerWeek)} / ${S.num(lim.providerWeekCalls)}`),
        box('Provider 30-day window', `${S.num(u.providerMonth)} / ${S.num(lim.providerMonthCalls)}`),
      ].join('');
      const m = ov.metrics || {};
      $('llm-metrics').textContent = `Gateway process metrics: ${S.num(m.calls)} attempt(s) · ok ${S.num(m.ok)} · errors ${S.num(m.errors)} · denied ${S.num(m.denied)} · cost $${Number(m.costUsd || 0).toFixed(4)}.`;
    };
    paint(cfg, overview, overviewError);

    $('llmSave').onclick = async () => {
      $('llmSave').disabled = true; note('saving…');
      try {
        const saved = await S.post('/api/settings/llm', {
          name: $('llmName').value.trim(), url: $('llmUrl').value.trim(),
          model: $('llmModel').value.trim(), models: $('llmModels').value.trim(),
        });
        try { overview = await S.get('/api/llm/overview'); overviewError = null; } catch (e) { overviewError = String(e.message || e); }
        paint(saved, overview, overviewError);
        note('Saved. The swarm will use this provider from the next call.');
      } catch (e) { note(String(e.message || e), true); }
      finally { $('llmSave').disabled = false; }
    };
    $('llmFetch').onclick = async () => {
      $('llmFetch').disabled = true; note('asking the provider for its models…');
      try {
        const out = await S.post('/api/settings/llm/models', {});
        if (out.ok && (out.models || []).length) {
          $('llmModels').value = out.models.join(', ');
          note(`Found ${out.models.length} models. Press Save provider to keep them.`);
        } else note('Could not list models: ' + (out.error || 'no models returned'), true);
      } catch (e) { note(String(e.message || e), true); }
      finally { $('llmFetch').disabled = false; }
    };
    $('llmTest').onclick = async () => {
      $('llmTest').disabled = true; note('testing…');
      try {
        const out = await S.post('/api/settings/llm/test', {});
        if (out.ok) note(`Connection works — ${out.model || 'model'} answered in ${out.ms} ms.`);
        else note(`Did not answer: ${out.error || ('HTTP ' + out.status)}`, true);
      } catch (e) { note(String(e.message || e), true); }
      finally { $('llmTest').disabled = false; }
    };

    if (stateEl) stateEl.hidden = true;
  } catch (e) {
    window.showPageError?.(e);
  }
})();
