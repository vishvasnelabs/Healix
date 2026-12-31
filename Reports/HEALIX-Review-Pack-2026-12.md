# HEALIX Monthly Review Pack — 2026-12

Generated: 2026-12-31T05:55:52.181Z
Profile: Mac-hosted pilot · Maintenance owner: pilot owner (Mac user) · Window: 2026-12-30T09:01:25.337Z → 2027-01-13T09:01:24.337Z

## 1. Uptime and stability

- Latest hypercare verdict: **HEALTHY**
- Services OK: **11/11** · active alerts: **0** · Prometheus targets: **5/5**
- Backup age: **0 h** · restore current: **yes**

## 2. Incidents and repairs

- Incidents: **10** total · needs-human **0** · resolved/closed **5** · repairs with PR **5** · wontfix **1**
- Approvals: **2** total · approved **1** · rejected **1** · pending **0** · within SLA **1/2**
- Deployments: **10** total · failed **3** · rolled back **2**

## 3. Accuracy and quality

- Golden diagnosis: **21/21 (1)** · patch acceptance: **10/10 (1)**
- Surgeon refusals: **5/5** · Warden recall/precision/clean-allow: **1 / 1 / 1**
- Pilot seeds mapped: **5/5** · thresholds: **PASS** · confidence floor: **0.55**
- Fixture time-to-PR proxy: avg **5.2857 ms** · p95 **10 ms**

## 4. Model spend

- LLM calls: **1** · tokens in/out/reasoning: **36/14/11** · recorded cost: **$0** · cost per incident: **$0.000000**
- Budgets (defaults): incident patch 3 · task steps 8 · org daily 300 calls/$15 · monthly 6,000 calls/$300 · provider 5h/7d/30d 200/1,000/3,000
- Provider cost field: $0 / not returned by current provider; tokens are recorded

## 5. Performance and RTO/RPO

- `/ready`: **14543.6 req/s**, p99 **3 ms**, 0 non-2xx **true**
- `/api/subjects`: **5027.8 req/s**, p99 **10 ms**, non-2xx **0**
- Workflow (2 workers): **66.85 inc/s**, p95 **359 ms**, **24/24**
- Restore drill: **PASS** · RTO **239 ms** · RPO **3 s** · checksum OK · counts match YES
- Recurring drills: PASS at 2026-12-30T09:39:59Z

## 6. Open risks and actions

- [ ] External off-host backup (O5) not configured — local backups only on Mac pilot
- [ ] External on-call channel (O6) not configured — local sink/owner contact
- [ ] Secondary model provider credentials `NEEDS CONFIG` (fallback adapter tested with mock)
- [ ] 4 moderate OTel advisories accepted — revisit when Temporal supports OTel ≥2.8
- [ ] Mac pilot deviations: no public TLS/domain, workstation availability; Linux production cutover still deferred
- [ ] Hypercare window closing action: review two-week evidence and sponsor confirmation for M9

## 7. Decision / notes

Owner sign-off: ____________________   Date: __________

