# HEALIX Hypercare — Day 2 Stability Report

Generated: 2026-12-31T05:55:45.578Z

**Window:** 2026-12-30T09:01:25.337Z → 2027-01-13T09:01:24.337Z (day 2/14)

**Verdict:** **HEALTHY** — no warnings

## Services and agents

| Check | Status |
|---|---|
| api_health | OK (200) |
| api_ready | OK (200) |
| https_health | OK (200) |
| staging_health | OK (200) |
| prodsim_health | OK (200) |
| temporal_ui | OK (200) |
| prometheus | OK (200) |
| alertmanager | OK (200) |
| tempo | OK (200) |
| grafana | OK (200) |
| otel | OK (200) |
| launchd agents | api:yes · worker:yes · tls:yes · aux:yes · backup:yes · ledger:yes · hypercare:yes |
| TLS cert days left | 824 |

## Incidents / repairs (since window start)

| Metric | Value |
|---|---:|
| total incidents | 0 |
| needs_human | 0 |
| open | 0 |
| resolved | 0 |
| closed | 0 |
| promoted | 0 |
| wontfix | 0 |
| repairs opened (PR) | 0 |
| avg resolve s | 0 |

Open / needs-human incidents (all current — including backlog before window):
- 77842088-eec7-42a0-9146-67257d619426 · high · open · Nemeet Mobile · health is unreachable
- e7e89e32-4a1a-4891-ade1-2d830f1c38d7 · high · open · OpenConnector gateway · health returned HTTP 502
- a33109ec-8f35-4a91-94dc-44e82586dc4f · high · open · OpenConnector gateway · health is unreachable

## Approvals, deploys, spend, queues

| Metric | Value |
|---|---:|
| Approvals total / pending / approved / rejected | 0 / 0 / 0 / 0 |
| Decisions within SLA | 0/0 (—%) · overdue pending: 0 |
| Deployments total / deployed / failed / rolled back | 0 / 0 / 0 / 0 |
| LLM calls / errors / models | 0 / 0 / 0 |
| LLM tokens in / out / reasoning | 0 / 0 / 0 |
| LLM cost (USD) | 0 |
| Outbox pending / retrying | 0 / 0 |
| Console audit rows / login-failed / writes paused | 59 / 7 / 4 |
| Active alerts | 0 |
| Prometheus targets up/total | 5/5 |

## Backups and restoration

| Check | Result |
|---|---|
| Latest swarm backup | swarm_local-20261231-112541.dump · age 0 h · sha256 yes |
| Latest ledger export | ledger-20261231-112543.sql.gz · age 0 h |
| Restore drill | PASS · RTO 239 ms · RPO 3 s · 2026-12-30T09:39:58.896Z · current YES |
| Schedules present | 7/7 |

## Daily operator review checklist

- [ ] Dashboards reviewed (Grafana `:3301`), alerts reviewed (`:9093`)
- [ ] Ledger / console audit reviewed
- [ ] Open and needs-human incidents triaged
- [ ] Approvals and SLA countdown checked
- [ ] Backup and restore drill current
- [ ] Operator feedback / new faults logged for the evaluation set

