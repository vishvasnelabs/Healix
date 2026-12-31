# Hypercare Support Window (Phase 9.1)

**Window:** started 2026-12-30 (Day 1) for 14 days; planned end 2027-01-13; **early closure 2026-12-30 under owner waiver** (M9 Support Closed; Day 1 HEALTHY). State: `~/.local/share/healix-hypercare/window.json`. Daily reports and weekly drills continue post-handover.  
**Profile:** Mac-hosted production pilot (`docs/MACOS_PRODUCTION.md`); fail-closed HTTPS console `https://healix.localhost:8443`.

## Daily cadence (automated + operator review)

- Automated launchd agent: `com.nelabs.healix.hypercare` runs at **08:00** daily
  - runs `node scripts/hypercare-check.mjs` from the production app copy
  - writes JSON + markdown under `~/.local/share/healix-hypercare/daily/day-<n>-<date>.{json,md}`
  - log: `~/.local/share/healix-prod/logs/hypercare.log`
- Manual run now: `node scripts/hypercare-check.mjs` (add `--reports` to write a copy under project `Reports/`).
- Operator review (checklist included in each daily report):
  1. Dashboard `http://127.0.0.1:3301` and active alerts `http://127.0.0.1:9093`
  2. Ledger / console audit (`console_audit`, `llm_calls`, `incident_steps`)
  3. Open and needs-human incidents triaged; add new real faults/feedback to evaluation collection (`~/.local/share/healix-hypercare/feedback.jsonl`)
  4. Approvals and SLA countdown checked
  5. Backup < 30 h old + checksum; restore drill < 72 h and passing
  6. Log any operator question or runbook gap for Phase 9.5 handover

## Weekly stability report

At the end of each week run:

```bash
cd ~/Desktop/HEALIX_2026-12-26/Code/swarm
node scripts/hypercare-check.mjs --weekly --reports
```

Writes `Reports/HEALIX-Hypercare-Weekly-<date>.md` with verdict, warnings, incidents/repairs, approvals within SLA, rollbacks, LLM tokens/spend, backup/restore status, and follow-up checklist.

## Support priorities (Mac pilot)

| Priority | Meaning | Target first response |
|---|---|---|
| P0 | Console/API down, data loss risk, kill switch unavailable | Immediate / same hour; rollback or kill switch first |
| P1 | Failed repair/Pipeline outage, production auth/TLS broken, backup missed | Within 4 hours |
| P2 | Bad diagnosis/gates, non-critical alerts, degraded observability | Next business day |
| P3 | Cosmetic, documentation, backlog improvements | Weekly review |

## Escalation / contacts

- Pilot owner / first responder: Mac owner (this workstation; `~/.config/healix/console-dev-login.txt` has console login).
- External on-call channel is **not configured** (recorded deviation O6); alerts route to local sink `http://127.0.0.1:3900`.
- Escalate to the Linux production path (`docs/PRODUCTION.md`) if external/public traffic or off-host backup becomes required.

## Quick status commands

```bash
UIDN=$(id -u)
for l in api worker tls aux backup ledger hypercare; do launchctl print gui/$UIDN/com.nelabs.healix.$l >/dev/null 2>&1 && echo "$l loaded" || echo "$l MISSING"; done
curl -sk --cacert ~/.config/healix/tls/ca.pem --resolve healix.localhost:8443:127.0.0.1 https://healix.localhost:8443/api/health
node scripts/macos-cutover-check.mjs
```
