// Budget gates · checked before a model call. Denials are recorded in llm_calls
// by the caller, so the ledger always explains why a call was refused.

import { q } from '../db.mjs';
import { limits } from './policies.mjs';

export async function checkBudgets({ purpose, orgId = null, incidentId = null, taskId = null, provider }) {
  const lim = limits();
  try {
    if (purpose === 'diagnosis.patch' && incidentId) {
      const n = Number((await q(`select count(*)::int n from llm_calls
        where incident_id=$1 and purpose='diagnosis.patch' and outcome <> 'denied'`, [incidentId])).rows[0].n);
      if (n >= lim.incidentPatchCalls) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'incident', message: `incident patch call cap reached (${n}/${lim.incidentPatchCalls})` };
      }
    }
    if (purpose === 'worker.think' && taskId) {
      const n = Number((await q(`select count(*)::int n from llm_calls
        where task_id=$1 and purpose='worker.think' and outcome <> 'denied'`, [taskId])).rows[0].n);
      if (n >= lim.taskModelSteps) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'task', message: `task model step cap reached (${n}/${lim.taskModelSteps})` };
      }
    }
    if (orgId) {
      const row = (await q(`select count(*)::int n, coalesce(sum(cost_usd),0)::float8 cost from llm_calls
        where org_id=$1 and at >= date_trunc('day', now()) and outcome <> 'denied'`, [orgId])).rows[0];
      if (Number(row.n) >= lim.orgDailyCalls) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'organisation', message: `organisation daily call cap reached (${row.n}/${lim.orgDailyCalls})` };
      }
      if (Number(row.cost) >= lim.orgDailyUsd) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'organisation', message: `organisation daily cost cap reached ($${Number(row.cost).toFixed(2)}/${lim.orgDailyUsd})` };
      }
      const month = (await q(`select count(*)::int n, coalesce(sum(cost_usd),0)::float8 cost from llm_calls
        where org_id=$1 and at >= date_trunc('month', now()) and outcome <> 'denied'`, [orgId])).rows[0];
      if (lim.orgMonthlyCalls && Number(month.n) >= lim.orgMonthlyCalls) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'organisation', message: `organisation monthly call cap reached (${month.n}/${lim.orgMonthlyCalls})` };
      }
      if (Number(month.cost) >= lim.orgMonthlyUsd) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'organisation', message: `organisation monthly cost cap reached ($${Number(month.cost).toFixed(2)}/${lim.orgMonthlyUsd})` };
      }
    }
    const providerWindows = [
      ['5 hours', lim.provider5hCalls],
      ['7 days', lim.providerWeekCalls],
      ['30 days', lim.providerMonthCalls],
    ];
    for (const [span, max] of providerWindows) {
      if (!max) continue;
      const n = Number((await q(`select count(*)::int n from llm_calls
        where provider=$1 and at > now() - ($2)::interval and outcome <> 'denied'`, [provider, span])).rows[0].n);
      if (n >= max) {
        return { ok: false, code: 'BUDGET_EXCEEDED', scope: 'provider_window', message: `provider ${span} cap reached (${n}/${max})` };
      }
    }
  } catch (e) {
    // a broken budget query must not stall an incident: the call is allowed,
    // the ledger row may be lost if the database itself is down
    return { ok: true, warning: `budget check skipped: ${String(e?.message || e).slice(0, 120)}` };
  }
  return { ok: true };
}
