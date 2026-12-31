# Monthly Review Pack Template (Stage 9.5)

Generate a filled pack from current local evidence:

```bash
cd ~/Desktop/HEALIX_2026-12-26/Code/swarm
node scripts/review-pack.mjs                  # current month
node scripts/review-pack.mjs --month 2027-01  # named month
```

Output: `Reports/HEALIX-Review-Pack-<YYYY-MM>.md` (automatically includes uptime/services/alerts, incidents/repairs, approvals/SLA, accuracy/eval thresholds, model spend, HTTP/workflow performance, restore RTO/RPO and drill history).

## Manual sections to complete with the owner each month

| Section | Data source | Owner question |
|---|---|---|
| Uptime | Hypercare daily JSON / Grafana | Any unhandled incident or alert? |
| Repairs | `incidents`, `deployments`, approvals | Repairs verified? Rollbacks? SLA misses? |
| Accuracy | `eval:report` / `baseline-scores.json` | Any regression? New real faults to add to golden set? |
| Spend | `llm_calls`, budget table | Within daily/monthly/provider caps? Adjust caps only with data. |
| RTO/RPO | `restore-drill-last.json`, drill history | Restore drill current and passing? Off-host backup enabled? |
| Performance | `performance-last.json`, thresholds | Thresholds pass? Any new slow query/index work? |
| Risks/actions | Open risks block | Owners/dates assigned? Any production cutover trigger? |
| Sign-off | Owner + sponsor | Accept month / carry actions? |

## Review cadence

- Daily (during hypercare): `com.nelabs.healix.hypercare` 08:00 → weekly report command.
- Weekly (after hypercare): Sunday 02:30 `com.nelabs.healix.drills` runs soak/chaos/restore/failover/provider drills; CI `recurring-drills` weekly runs offline drill gates.
- Monthly: generate this pack, review accuracy/spend/RTO/RPO/open risks with the maintenance owner, record decision in `docs/DECISIONS.md`.
- Quarterly / when server exists: re-run security review and Linux production cutover checklist `docs/PRODUCTION.md`.
